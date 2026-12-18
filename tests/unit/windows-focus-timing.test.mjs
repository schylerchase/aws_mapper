import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

const read=file=>readFileSync('tests/rc/'+file,'utf8').replaceAll('\r\n','\n');
const dialog=read('dialog.ps1');
const guard=read('window-focus.cs');

function section(source,start,end){
  const first=source.indexOf(start),last=source.indexOf(end,first);
  assert.ok(first>=0&&last>first,'Missing focus code at '+start);
  return source.slice(first,last);
}

// Keep both real guard decisions. Replace Win32 and the two clocks, never the idle rule.
const fixture=String.raw`
using System;
using System.Runtime.InteropServices;
public class MapperWindows {
  struct LastInput { public uint size,time; }
  static class Environment { public const int TickCount=500; }
  public static DateTime Now=DateTime.UtcNow;
  public static int Idle,RequestedAt,ActivatedAt,Requests,Activations;
  public static IntPtr Front=new IntPtr(33);
  public static string Change="";
  static uint GetWindowThreadProcessId(IntPtr window,out uint pid){
    pid=Change=="owner mismatch"?55u:44u;
    return window==new IntPtr(22)?1u:0u;
  }
  static bool IsWindowEnabled(IntPtr window){return true;}
  static bool IsWindowVisible(IntPtr window){return true;}
  static bool GetLastInputInfo(ref LastInput info){
    info.time=unchecked((uint)(Environment.TickCount-Idle));
    return Change!="input status unavailable";
  }
  static void CheckDesktop(IntPtr front){if(front!=Front)throw new Exception("Desktop changed");}
  public static IntPtr GetForegroundWindow(){return Front;}
  public static bool SetForegroundWindow(IntPtr window){
    Requests++;
    RequestedAt=Idle;
    return false;
  }
  public static void Activate(int expected){
    if(expected!=44)throw new Exception("Wrong process");
    ActivatedAt=Idle;
    Activations++;
    Front=new IntPtr(22);
  }
`;

const desktop=String.raw`
$kind='focus'
$child=[pscustomobject]@{ProcessId=44}
$owner=[pscustomobject]@{MainWindowHandle=[IntPtr]22;HasExited=$false}
$owner | Add-Member ScriptMethod Refresh {}
function Request-MapperActivation([int]$processId){[MapperWindows]::Activate($processId)}
function OwnedWindows {
  [pscustomobject]@{Current=@{ProcessId=44;ClassName='Chrome_WidgetWin_1';NativeWindowHandle=22;IsOffscreen=$false}}
}
function Start-Sleep([int]$Milliseconds){
  [MapperWindows]::Now=[MapperWindows]::Now.AddMilliseconds($Milliseconds)
  if(!$script:busy){[MapperWindows]::Idle+=$Milliseconds}
  if([MapperWindows]::Now -gt $script:limit){throw 'Unbounded focus wait'}
}
$script:limit=[MapperWindows]::Now.AddSeconds(15)
Open-AfterFocus
'{0} {1} {2} {3}' -f [MapperWindows]::RequestedAt,[MapperWindows]::ActivatedAt,[MapperWindows]::Requests,[MapperWindows]::Activations
[MapperWindows]::Idle=0
$start=[MapperWindows]::Now
Open-AfterFocus
if([MapperWindows]::Now -ne $start){throw 'Unnecessary wait'}
'already focused'
foreach($ms in 0,2000,9999,10000,10001){
  [MapperWindows]::Idle=$ms
  if([MapperWindows]::CanRequestFocus([IntPtr]22,44) -ne ($ms -ge 10000)){throw "Wrong focus decision at $ms ms"}
}
foreach($reason in 'recent input','owner mismatch','input status unavailable'){
  [MapperWindows]::Idle=10000
  [MapperWindows]::Change=$reason
  if($reason -eq 'recent input'){[MapperWindows]::Idle=1}
  try{[MapperWindows]::VerifyIdle([IntPtr]22,44,[MapperWindows]::Front);throw 'Unsafe activation'}
  catch{if($_.Exception.Message -notmatch $reason){throw}}
  $reason
}
[MapperWindows]::Front=[IntPtr]33
[MapperWindows]::Change=''
[MapperWindows]::Idle=0
$script:busy=$true
$script:limit=[MapperWindows]::Now.AddSeconds(15)
try{Open-AfterFocus;throw 'Activated on busy desktop'}
catch{if($_.Exception.Message -notmatch 'recent input'){throw}}
if([MapperWindows]::Requests -ne 1 -or [MapperWindows]::Activations -ne 1){throw 'Repeated input'}
'timeout without input'
`;

function probe(){
  const code=[fixture,section(guard,' public static string FocusBlock',' [StructLayout(LayoutKind.Sequential)] struct Rect'),
    guard.slice(guard.indexOf(' public static void VerifyIdle'))].join('\n');
  assert.doesNotMatch(code,/DllImport|SendInput|SetCursorPos/);
  const wait=section(dialog,'function Select-MapperWindow','function FindDialog')
    .replaceAll('[DateTime]::UtcNow','[MapperWindows]::Now');
  const focus=section(dialog,"if($kind -eq 'focus'){",'  exit 0');
  return ["$ErrorActionPreference='Stop'","Add-Type -TypeDefinition @'",code,"'@",wait,
    section(dialog,'function ConfirmFocus','function InvokeButton'),
    'function Open-AfterFocus {',focus,'}}',desktop].join('\n');
}

// Covers: tests/rc/dialog.ps1 tests/rc/window-focus.cs
test('second launch waits for the whole idle interval before a single denied request and process activation',()=>{
  const script=probe();
  if(process.platform!=='win32'){
    assert.match(script,/ConfirmFocus \(Wait-MapperWindow -timeoutMs 12000\)/);
    assert.match(script,/FocusIdleMs=10000/);
    return;
  }
  const run=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {env:{...process.env,MAPPER_EVIDENCE:''},windowsHide:true,timeout:15000,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr||run.error?.message);
  const lines=run.stdout.trim().split(/\r?\n/);
  assert.deepEqual(lines,[
    '10000 10000 1 1',
    'already focused',
    'recent input',
    'owner mismatch',
    'input status unavailable',
    'timeout without input'
  ]);
});
