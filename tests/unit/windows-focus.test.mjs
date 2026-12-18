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
test('the update guard waits for idle before sending the menu action',()=>{
  const ps=source('dialog.ps1');
  assert.match(ps,/if\(\$kind -eq 'update-ready'\)\{\s*& .*idle\.ps1'\) \}/);
  assert.match(source('windows.cjs'),/timeout=kind==='update-ready'\?1800000:25000/);
  assert.match(ps,/if\(\$kind -in @\('ready','update-ready','measure','clear'\)\)\{\s+Wait-Ready/);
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
    if(deny&&options.env.MAPPER_DIALOG==='ready')return done(Object.assign(Error(),{stderr:'target rejected'}));
    done(null,{stdout:''});
  }
  const sandbox={module:{},__dirname:resolve('tests/rc'),process:{env:{}},
    require:id=>id==='node:child_process'?{execFile}:require(id)};
  vm.runInNewContext(source('windows.cjs'),sandbox);
  return sandbox.module.exports.dialog;
}

function targetSession(events){
  const target={launcher:{pid:44,exitCode:null},child:55,binary:resolve('Mapper.exe'),handle:'22'};
  return {target,check:()=>events.push('checked')};
}

// Covers: tests/rc/windows.cjs tests/rc/native.cjs
test('the verified app action runs once after readiness and before the Windows response',async()=>{
  const events=[];
  const dialog=dialogWithRecorder(events);
  const session=targetSession(events);
  const action=async()=>events.push('menu');
  await dialog(session,action,'update');
  assert.deepEqual(events,['update-ready','menu','update','checked']);
  events.length=0;
  await assert.rejects(dialog(session,async()=>{throw Error('missing command')},'update'),/missing command/);
  assert.deepEqual(events,['update-ready']);
  assert.match(source('native.cjs'),/await dialog\(s,target\.update,'update'\)/);
});

// Covers: tests/rc/windows.cjs tests/rc/dialog.ps1
test('a rejected or exited target blocks the shortcut and the responder',async()=>{
  const events=[],session=targetSession(events);
  const action=async()=>events.push('shortcut');
  await assert.rejects(dialogWithRecorder(events,true)(session,action,'open'),/target rejected/);
  assert.deepEqual(events,['ready']);
  events.length=0;
  await dialogWithRecorder(events)(session,action,'open');
  assert.deepEqual(events,['ready','shortcut','open','checked']);
  session.target.launcher.exitCode=0;
  await assert.rejects(dialogWithRecorder(events)(session,action,'open'),/no longer running/);
  assert.equal(events.length,4);
  assert.match(source('windows.cjs'),/session\.page\.keyboard\.press\('Control\+o'\)/);
});

// Covers: tests/rc/dialog.ps1
test('Windows picker waits for a single writable filename edit before saving',()=>{
  const ps=source('dialog.ps1');
  const select=ps.slice(ps.indexOf('function Select-NamePattern'),ps.indexOf('function SetNameField'));
  assert.match(ps,/if\(!WritableEdit\(h\)\)return true/);
  assert.match(ps,/IsWindowEnabled\(h\).*ES_READONLY/);
  assert.match(ps,/Select-NamePattern .*?\n\s*if\(\$value\)\{\s+ConfirmOwner \$dialog\s+\$value\.SetValue\(\$target\)/);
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
