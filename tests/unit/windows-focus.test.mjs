import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import vm from 'node:vm';

const require=createRequire(import.meta.url);
const source=file=>readFileSync('tests/rc/'+file,'utf8').replaceAll('\r\n','\n');

// Covers: tests/rc/idle.ps1 tests/rc/qualify.cjs
test('after noninteractive work, NASA waits for an active desktop and ten quiet seconds before both UI stages',()=>{
  const runner=source('qualify.cjs'),idle=source('idle.ps1');
  assert.match(runner,/run\('wait-native'.*idle\.ps1.*\n\s*const native=.*run\('native'/);
  assert.match(runner,/run\('wait-exe-ui'.*idle\.ps1.*\n\s*const result=run\('exe-ui'/);
  assert.match(idle,/GetUserObjectInformationW\(desktop,6/);
  assert.match(idle,/GetLastInputInfo\(ref info\)/);
  if(process.platform!=='win32')return;
  const script=[
    "$ErrorActionPreference='Stop'",
    'class MapperIdle {',
    '  static [int] $sample',
    '  static [bool] Active(){return [MapperIdle]::sample -gt 0}',
    '  static [int] Milliseconds(){return @(30000,0,9999,10000)[[MapperIdle]::sample]}',
    '}',
    'function Start-Sleep([int]$Seconds){',
    '  [MapperIdle]::sample++',
    '  if($Seconds -ne 1 -or [MapperIdle]::sample -gt 3){throw "Did not resume when idle"}',
    '}',
    idle.slice(idle.indexOf('function Wait-IdleDesktop')),
    'if([MapperIdle]::sample -ne 3){throw "Launched while locked or busy"}'
  ].join('\n');
  const run=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {timeout:15000,windowsHide:true,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
});

// Covers: tests/rc/windows.cjs tests/rc/dialog.ps1
test('the update helper waits out renewed activity before identifying Mapper and keeps the focus deadline',()=>{
  const ps=source('dialog.ps1');
  assert.match(ps,/if\(\$kind -eq 'update'\)\{\s*& .*idle\.ps1'\)\s*\}\s*\$child=Get-CimInstance/);
  assert.match(ps,/function Wait-MapperWindow\(\[int\]\$timeoutMs=4000\)/);
  assert.match(source('window-focus.cs'),/elapsed<FocusIdleMs\)return Blocked\("recent input/);
  assert.match(source('windows.cjs'),/timeout=kind==='update'\?1800000:25000/);
});

// Covers: tests/rc/confirm-firewall.ps1
test('firewall responses require an owned dialog, the exact reset text and one matching button',()=>{
  const ps=source('confirm-firewall.ps1');
  assert.match(ps,/Matches\(parent,process\).*Matches\(dialog,process\).*GetWindow\(dialog,4\)==parent/);
  assert.match(ps,/ParentProcessId -ne .*MAPPER_LAUNCHER[\s\S]*ExecutablePath -ne .*MAPPER_BINARY/);
  assert.match(ps,/handles\.Count -ne 1[\s\S]*::FromHandle\(\$handles\[0\]\)[\s\S]*labels -notcontains 'Reset all 1 firewall edits\?'[\s\S]*::Answer/);
  assert.match(ps,/EnumThreadWindows\(\(uint\)thread\.Id[\s\S]*Owns\(main,h,pid\).*#32770/);
  assert.match(ps,/buttons\.Count!=1[\s\S]*!IsChild\(dialog,button\)[\s\S]*PostMessage\(button,245/);
  assert.doesNotMatch(ps,/SendKeys|SetForegroundWindow|\bEnableWindow\(/);
  if(process.platform!=='win32')return;
  const check=ps.slice(0,ps.indexOf('$child='))+
    'if([FirewallDialog]::Owns([IntPtr]::Zero,[IntPtr]::Zero,$PID)){throw "Accepted invalid dialog"}';
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',check],
    {timeout:15000,windowsHide:true,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
});

function dialogWithRecorder(events,deny=false){
  function execFile(program,args,options,done){
    events.push(options.env.MAPPER_DIALOG);
    if(deny&&options.env.MAPPER_DIALOG==='focus')return done(Object.assign(Error(),{stderr:'focus denied'}));
    done(null,{stdout:''});
  }
  const sandbox={module:{},__dirname:resolve('tests/rc'),process:{env:{}},
    require:id=>id==='node:child_process'?{execFile}:require(id)};
  vm.runInNewContext(source('windows.cjs'),sandbox);
  return sandbox.module.exports.dialog;
}

// Covers: tests/rc/windows.cjs
test('update menu waits for the app to come forward and never acts after a rejected focus request',async()=>{
  const events=[];
  const dialog=dialogWithRecorder(events);
  const session={launcher:{pid:44},page:{waitForFunction:async()=>{}},check:()=>events.push('checked')};
  let release;
  const pending=dialog(session,()=>new Promise(resolve=>{release=resolve}),'update');
  await Promise.resolve();
  assert.deepEqual(events,[]);
  release();
  await pending;
  assert.deepEqual(events,['update','checked']);
  await assert.rejects(dialog(session,async()=>{throw Error('focus lost')},'update'),/focus lost/);
  assert.deepEqual(events,['update','checked']);
});

// Covers: tests/rc/dialog.ps1
test('the visible window must match the tested app and exact Windows handle',()=>{
  const ps=source('dialog.ps1');
  const select=ps.slice(ps.indexOf('function Select-MapperWindow'),ps.indexOf('function Wait-MapperWindow'));
  assert.match(ps,/\$main=Select-MapperWindow \$windows \$handle \$child\.ProcessId/);
  assert.match(ps,/\$main=Wait-MapperWindow\s+ConfirmFocus \$main[\s\S]*::OpenUpdate/);
  assert.match(ps,/\$handle=\$owner\.MainWindowHandle/);
  assert.match(select,/!\$_\.Current\.IsOffscreen/);
  if(process.platform!=='win32')return;
  const script=[
    "$ErrorActionPreference='Stop'",select,
    'function Window($id,$proc,$hidden,$class){',
    '  [pscustomobject]@{Current=[pscustomobject]@{ProcessId=$proc;ClassName=$class;IsOffscreen=$hidden;NativeWindowHandle=$id}}',
    '}',
    "$hidden=Window 11 44 $true 'Chrome_WidgetWin_1'",
    "$active=Window 22 44 $false 'Chrome_WidgetWin_1'",
    "$foreign=Window 33 55 $false 'Chrome_WidgetWin_1'",
    "$dialog=Window 45 44 $false '#32770'",
    '$list=@($hidden,$foreign,$dialog,$active)',
    'if((Select-MapperWindow $list 22 44) -ne $active){throw "Wrong visible window"}',
    'foreach($id in 0,11,33,45,99){if(Select-MapperWindow $list $id 44){throw "Unsafe handle"}}',
    'if(Select-MapperWindow ($list+@($active)) 22 44){throw "Ambiguous window"}'
  ].join('\n');
  const run=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {timeout:15000,windowsHide:true,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
});

// Covers: tests/rc/windows.cjs
test('file dialogs require confirmed Windows focus before browser input',async()=>{
  const events=[];
  const action=async()=>events.push('action');
  const session={launcher:{pid:44},page:{waitForFunction:async()=>{}},check:()=>events.push('checked')};
  const dialog=dialogWithRecorder(events,true);
  await assert.rejects(dialog(session,action,'open'),/focus denied/);
  assert.deepEqual(events,['focus']);
  events.length=0;
  await dialogWithRecorder(events)(session,action,'open');
  assert.deepEqual(events,['focus','action','open','checked']);
});

const desktopFixture=String.raw`
$ErrorActionPreference='Stop'
class MapperWindows {
  static [string] $FocusBlock='fixture'
  static [IntPtr] $front
  static [bool] $idle
  static [int] $requests
  static [int] $activations
  static [string] $activation
  static [void] VerifyIdle([IntPtr]$handle,[int]$expected,[IntPtr]$front){
    if($front -ne [MapperWindows]::front -or ![MapperWindows]::CanRequestFocus($handle,$expected)){throw 'Unsafe target'}
  }
  static [string] $response
  static [object] $owner
  static [bool] SetForegroundWindow([IntPtr]$window){
    if($window -ne [IntPtr]22){throw "Activated the wrong window"}
    [MapperWindows]::requests++
    if([MapperWindows]::response -eq 'accept'){[MapperWindows]::front=$window}
    if([MapperWindows]::response -eq 'replace'){[MapperWindows]::owner.MainWindowHandle=[IntPtr]33}
    if([MapperWindows]::response -eq 'other'){[MapperWindows]::front=[IntPtr]66;return $false}
    if([MapperWindows]::response -eq 'busy'){[MapperWindows]::idle=$false;return $false}
    return [MapperWindows]::response -ne 'deny'
  }
  static [IntPtr] GetForegroundWindow(){return [MapperWindows]::front}
  static [bool] CanRequestFocus([IntPtr]$handle,[int]$expected){
    return [MapperWindows]::idle -and $handle -eq [IntPtr]22 -and $expected -eq 44
  }
}
$kind='update'
$child=[pscustomobject]@{ProcessId=44}
$owner=[pscustomobject]@{MainWindowHandle=[IntPtr]22;HasExited=$false}
$owner | Add-Member ScriptMethod Refresh {}
function OwnedWindows { $script:windows }
function Request-MapperActivation([int]$processId){
  if($processId -ne 44){throw 'Wrong process'}
  [MapperWindows]::activations++
  if([MapperWindows]::activation -eq 'accept'){[MapperWindows]::front=[IntPtr]22}
  if([MapperWindows]::activation -eq 'deny'){throw 'Activation denied'}
}
function ExpectFailure([string]$reason) {
  try { $null=Wait-MapperWindow 350 }
  catch { if($_.Exception.Message -match $reason){return}; throw }
  throw "Expected rejection: $reason"
}
`;

const focusScenarios=String.raw`
$active=[pscustomobject]@{Current=@{ProcessId=44;ClassName='Chrome_WidgetWin_1';NativeWindowHandle=22;IsOffscreen=$false}}
$other=[pscustomobject]@{Current=@{ProcessId=44;ClassName='Chrome_WidgetWin_1';NativeWindowHandle=33;IsOffscreen=$false}}
$script:windows=@($active)
[MapperWindows]::owner=$owner
[MapperWindows]::requests=0
[MapperWindows]::front=[IntPtr]33
[MapperWindows]::idle=$false
ExpectFailure 'No menu or dialog input sent'
if([MapperWindows]::requests -ne 0 -or [MapperWindows]::activations){throw 'Requested focus during user input'}
[MapperWindows]::idle=$true
[MapperWindows]::response='deny'
ExpectFailure 'No menu or dialog input sent'
if([MapperWindows]::requests -ne 1 -or [MapperWindows]::activations -ne 1){throw 'Repeated focus or activation request'}
[MapperWindows]::response='unchanged'
ExpectFailure 'accepted: True'
if([MapperWindows]::requests -ne 2){throw 'Blind retry or no request'}
[MapperWindows]::response='accept'
if((Wait-MapperWindow 0) -ne $active -or [MapperWindows]::requests -ne 3){throw 'Did not verify the activated main window'}
if((Wait-MapperWindow) -ne $active -or [MapperWindows]::requests -ne 3){throw 'Unnecessary activation'}
$kind='focus'
[MapperWindows]::front=[IntPtr]33
$script:windows+=@([pscustomobject]@{Current=@{ClassName='#32770'}})
ExpectFailure 'Unexpected native dialog'
if([MapperWindows]::requests -ne 3){throw 'Focus requested over a modal'}
$script:windows=@($active)
[MapperWindows]::response='replace'
ExpectFailure 'window changed'
if([MapperWindows]::activations -ne 1){throw 'Activated after accepted request, dialog or changed handle'}
$owner.MainWindowHandle=[IntPtr]22
[MapperWindows]::response='busy'
ExpectFailure 'Unsafe target'
[MapperWindows]::idle=$true
[MapperWindows]::response='deny'
$script:windows=@($other,$active)
ExpectFailure 'Ambiguous'
$script:windows=@($active)
[MapperWindows]::response='other'
ExpectFailure 'Unsafe target'
[MapperWindows]::response='deny'
[MapperWindows]::activation='deny'
ExpectFailure 'Activation denied'
[MapperWindows]::activation='accept'
if((Wait-MapperWindow 350) -ne $active -or [MapperWindows]::activations -ne 3){throw 'Process activation was not verified'}
`;

// Covers: tests/rc/dialog.ps1 tests/rc/window-focus.cs
test('focus request stays with one verified main window until Windows confirms activation',()=>{
  const ps=source('dialog.ps1');
  const logic=ps.slice(ps.indexOf('function Select-MapperWindow'),ps.indexOf('function FindDialog'));
  assert.match(logic,/CanRequestFocus\(\$handle,\$child\.ProcessId\)[\s\S]*::SetForegroundWindow\(\$handle\)/);
  assert.doesNotMatch(logic,/\.SetFocus\(\)/);
  assert.doesNotMatch(logic,/\$handle=\[MapperWindows\]::GetForegroundWindow/);
  assert.equal((logic.match(/Request-MapperActivation \$child\.ProcessId/g)||[]).length,1);
  assert.match(logic,/!\$accepted -and !\$activated -and \$requested -eq \$handle[\s\S]*::VerifyIdle\(\$handle,\$child\.ProcessId,\$front\)\s+\$activated=\$true\s+Request-MapperActivation/);
  assert.match(source('window-focus.cs'),/GetWindowThreadProcessId\(window,out process\)!=0 && process==expectedProcess/);
  if(process.platform!=='win32')return;
  const script=desktopFixture+logic+focusScenarios;
  const run=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {env:{...process.env,MAPPER_EVIDENCE:''},timeout:15000,windowsHide:true,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
});

// Covers: tests/rc/dialog.ps1 tests/rc/window-focus.cs
test('the native focus guard compiles in Windows PowerShell and rejects an invalid handle',()=>{
  const ps=source('dialog.ps1');
  const preamble=ps.slice(0,ps.indexOf('$auto=['));
  const guard=source('window-focus.cs');
  assert.match(guard,/GetLastInputInfo\(ref info\)[\s\S]*unchecked\(Environment.TickCount-\(int\)info.time\)[\s\S]*elapsed<FocusIdleMs/);
  assert.match(guard,/CheckDesktop\(foreground\);\s+if\(!CanRequestFocus\(window,pid\)\)throw/);
  assert.match(guard,/GetForegroundWindow\(\)!=foreground[\s\S]*GetAsyncKeyState\(key\)<0/);
  assert.doesNotMatch(guard,/AttachThreadInput|SystemParametersInfo|keybd_event/);
  if(process.platform!=='win32')return;
  const script=preamble+'\nif([MapperWindows]::CanRequestFocus([IntPtr]::Zero,0)){throw "Invalid window accepted"}'+
    '\nif([MapperWindows]::FocusBlock -ne "owner mismatch"){throw "Missing ownership diagnostic"}';
  const run=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {timeout:15000,windowsHide:true,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
});

// Covers: tests/rc/dialog.ps1
test('Windows picker waits for a single writable filename edit before saving',()=>{
  const ps=source('dialog.ps1');
  const select=ps.slice(ps.indexOf('function Select-NamePattern'),ps.indexOf('function SetNameField'));
  assert.match(ps,/if\(!WritableEdit\(h\)\)return true/);
  assert.match(ps,/IsWindowEnabled\(h\).*ES_READONLY/);
  assert.match(ps,/Select-NamePattern \$edits\s+if\(\$value\)\{\s+ConfirmFocus \$dialog\s+\$value\.SetValue\(\$target\)/);
  assert.match(select,/IsReadOnly -eq \$false/);
  if(process.platform!=='win32')return;
  const script="$ErrorActionPreference='Stop'\nAdd-Type -AssemblyName UIAutomationClient,UIAutomationTypes\n"+select+pickerFixture;
  const run=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {timeout:15000,windowsHide:true,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
});

const pickerFixture=String.raw`
function New-Field($name,$locked,$enabled,$hidden) {
  $info=@{ControlType=[System.Windows.Automation.ControlType]::Edit;Name=$name;IsEnabled=$enabled;IsOffscreen=$hidden}
  $item=[pscustomobject]@{Current=$info;Pattern=[pscustomobject]@{Current=@{IsReadOnly=$locked}}}
  $item | Add-Member ScriptMethod TryGetCurrentPattern {
    param($type,[ref]$result)
    $result.Value=$this.Pattern
    return $true
  }
  return $item
}
$fields=@(
  (New-Field 'File name:' $true $true $false)
  (New-Field 'File name:' $false $false $false)
  (New-Field 'File name:' $false $true $true)
  (New-Field 'Search' $false $true $false)
)
if(Select-NamePattern $fields){throw 'Unavailable filename accepted'}
$ready=New-Field 'File name:' $false $true $false
$fields+=$ready
if((Select-NamePattern $fields) -ne $ready.Pattern){throw 'Wrong filename control'}
$fields+=(New-Field 'File name:' $false $true $false)
if(Select-NamePattern $fields){throw 'Ambiguous filename accepted'}
`;
