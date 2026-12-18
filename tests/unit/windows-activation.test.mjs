import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

const read=file=>readFileSync('tests/rc/'+file,'utf8').replaceAll('\r\n','\n');
const dialog=read('dialog.ps1');

// Covers: tests/rc/dialog.ps1 tests/rc/window-focus.cs tests/rc/native.cjs tests/rc/windows.cjs
test('native helpers never acquire foreground, position the cursor or send desktop keystrokes',()=>{
  const helpers=readdirSync('tests/rc').filter(name=>/\.(ps1|cs)$/i.test(name)).map(read);
  helpers.push(read('windows.cjs'),read('native.cjs'),read('native-target.cjs'));
  const all=helpers.join('\n');
  assert.doesNotMatch(all,/GetCursorPos|SetCursorPos|WindowFromPoint|SendInput|mouse_event|ClickCaption|SetWindowPos/);
  assert.doesNotMatch(all,/AttachThreadInput|SystemParametersInfo|WScript\.Shell|ForegroundWindow|AppActivate|keybd_event|SendKeys|bringToFront|document\.hasFocus/);
  assert.doesNotMatch(all,/configureWindows|fileChoices|showMessageBox\s*=|showSaveDialog\s*=|showOpenDialog\s*=/);
  assert.match(dialog,/RequireDialog\(\$win\.Current|RequireDialog\(\[IntPtr\]\$win\.Current/);
});

// Covers: tests/rc/dialog.ps1 tests/rc/owned-window.cs tests/rc/filename.cs
test('the Windows helper compiles and rejects a missing main window before any dialog action',()=>{
  const code=dialog.slice(0,dialog.indexOf('$auto=['));
  assert.match(code,/owned-window\.cs/);
  assert.match(code,/RequireDialog\(window\);\s+if\(!IsControl\(window,button\)/);
  if(process.platform!=='win32')return;
  const probe=code+String.raw`
try { [MapperWindows]::Bind([IntPtr]::Zero,$PID) }
catch {
  $reason=$_.Exception.GetBaseException().Message
  if($reason -ne 'Verified Mapper window disappeared'){throw}
  Write-Output $reason
  exit 0
}
throw 'Accepted invalid owner'
`;
  const run=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',probe],
    {timeout:15000,windowsHide:true,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr||run.stdout||run.error?.message);
  assert.equal(run.stdout.trim(),'Verified Mapper window disappeared');
});

// Covers: tests/rc/dialog.ps1
test('invoke the owned Save action once and never fall through to a second input',()=>{
  const invoke=dialog.slice(dialog.indexOf('function InvokeButton'),dialog.indexOf('$dialog=FindDialog'));
  assert.match(invoke,/ConfirmOwner \$win\s+\$action\.Invoke\(\)\s+return/);
  assert.match(dialog,/IsOffscreen.*Name -match \$label[\s\S]*Ambiguous dialog button/);
  if(process.platform!=='win32')return;
  const script=[
    "$ErrorActionPreference='Stop'",invoke,
    "$kind='save';$script:count=0;$script:deny=$false",
    "$win=[pscustomobject]@{Current=@{NativeWindowHandle=22}}",
    "function ConfirmOwner($win){if($script:deny){throw 'Changed owner'}}",
    "function Get-DialogAction($win,$label){",
    "  if('Save' -notmatch $label){throw 'Wrong action'}",
    "  $fake=[pscustomobject]@{}",
    "  $fake | Add-Member ScriptMethod Invoke { $script:count++ }",
    "  return $fake","}",
    'InvokeButton $win 1','$script:deny=$true',
    "try{InvokeButton $win 1;throw 'Unsafe action'}catch{if($_.Exception.Message -ne 'Changed owner'){throw}}",
    '$script:count'
  ].join('\n');
  const run=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {timeout:15000,windowsHide:true,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  assert.equal(run.stdout.trim(),'1');
});

// Covers: tests/rc/dialog.ps1 tests/rc/windows.cjs
test('the pinned child must have the right launcher, PID and binary',()=>{
  const select=dialog.slice(dialog.indexOf('$child=Get-CimInstance'),dialog.indexOf("if($kind -eq 'measure')"));
  assert.match(select,/ParentProcessId=.*MAPPER_LAUNCHER/);
  assert.match(select,/ProcessId -ne \[int\]\$env:MAPPER_CHILD_PID.*ExecutablePath -ne \$env:MAPPER_BINARY/);
  assert.doesNotMatch(select,/Select-Object/);
  if(process.platform!=='win32')return;
  const probe=[
    "$ErrorActionPreference='Stop'",
    "$env:MAPPER_CHILD_PID='42';$env:MAPPER_BINARY='Mapper.exe';$env:MAPPER_LAUNCHER='21'",
    "function Get-CimInstance { $script:items }",
    "$good=[pscustomobject]@{ProcessId=42;ExecutablePath='Mapper.exe'}",
    "$foreign=[pscustomobject]@{ProcessId=99;ExecutablePath='Mapper.exe'}",
    "$other=[pscustomobject]@{ProcessId=42;ExecutablePath='Another.exe'}",
    'foreach($case in 0..4){',
    '  $script:items=switch($case){1{$good} 2{$good;$good} 3{$foreign} 4{$other}}',
    '  try {',select,"    'accepted'","  } catch {",
    "    if($_.Exception.Message -notmatch 'Expected one child|Wrong Mapper child'){throw}",
    "    'refused'",'  }','}'
  ].join('\n');
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',probe],
    {timeout:15000,windowsHide:true,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(result.stdout.trim().split(/\r?\n/),['refused','accepted','refused','refused','refused']);
});
