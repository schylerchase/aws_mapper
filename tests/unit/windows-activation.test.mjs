import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

const read=file=>readFileSync('tests/rc/'+file,'utf8').replaceAll('\r\n','\n');
const dialog=read('dialog.ps1');

// Covers: tests/rc/caption-focus.cs tests/rc/window-focus.cs tests/rc/dialog.ps1
test('Windows helpers never move the physical pointer or raise a window to click it',()=>{
  const helpers=readdirSync('tests/rc').filter(name=>/\.(ps1|cs)$/i.test(name)).map(read).join('\n');
  assert.doesNotMatch(helpers,/GetCursorPos|SetCursorPos|WindowFromPoint|SendInput|mouse_event|ClickCaption|SetWindowPos/);
  assert.doesNotMatch(helpers,/AttachThreadInput|SystemParametersInfo|WScript\.Shell/);
  assert.match(dialog,/::AppActivate\(\$processId\)/);
  assert.match(dialog,/if\(\$visible.Count -ne 1\).*Ambiguous Mapper activation target/);
  assert.match(dialog,/GetForegroundWindow\(\) -eq \$handle[\s\S]*activated=\$activated verified=True/);
});

// Covers: tests/rc/dialog.ps1 tests/rc/window-focus.cs
test('Windows activation uses the integer process overload without invoking it in the unit suite',()=>{
  const start=dialog.indexOf('Add-Type -AssemblyName Microsoft.VisualBasic');
  const helper=dialog.slice(start,dialog.indexOf('function Select-MapperWindow'));
  assert.match(helper,/function Request-MapperActivation\(\[int\]\$processId\)/);
  assert.doesNotMatch(helper,/Title|Get-Process|SendKeys/);
  if(process.platform!=='win32')return;
  const probe=["$ErrorActionPreference='Stop'",helper,
    "$method=[Microsoft.VisualBasic.Interaction].GetMethod('AppActivate',[type[]]@([int]))",
    "if(!$method -or !$method.IsStatic){throw 'PID overload unavailable'}",
    "(Get-Command Request-MapperActivation).Parameters['processId'].ParameterType.FullName"
  ].join('\n');
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',probe],
    {timeout:15000,windowsHide:true,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.trim(),'System.Int32');
});

// Covers: tests/rc/dialog.ps1
test('activation rejects a missing or ambiguous Mapper child before selecting a PID',()=>{
  const select=dialog.slice(dialog.indexOf('$child=Get-CimInstance'),dialog.indexOf("if($kind -eq 'measure')"));
  assert.doesNotMatch(select,/Select-Object/);
  assert.match(select,/@\(\$child\)\.Count -ne 1/);
  if(process.platform!=='win32')return;
  const probe=[
    "$ErrorActionPreference='Stop'",
    'function Get-CimInstance { 1..2 | Select-Object -First $script:count }',
    'foreach($script:count in 0,1,2){',
    '  try {',select,"    'accepted'","  } catch {",
    "    if($_.Exception.Message -notmatch 'Expected one child'){throw}",
    "    'refused'",'  }','}'
  ].join('\n');
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',probe],
    {timeout:15000,windowsHide:true,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(result.stdout.trim().split(/\r?\n/),['refused','accepted','refused']);
});
