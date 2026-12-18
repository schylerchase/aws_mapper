import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import vm from 'node:vm';

const require=createRequire(import.meta.url);
const source=name=>readFileSync('tests/rc/'+name,'utf8').replaceAll('\r\n','\n');

function runner(events){
  function execFile(program,args,options,done){
    const kind=options.env.MAPPER_DIALOG;
    events.push(kind);
    if(kind==='save')return done(Object.assign(Error(),{stderr:'No visible Mapper Export dialog appeared'}));
    done(null,{stdout:''});
  }
  const expect=button=>({
    toBeEnabled:()=>assert.equal(button.disabled,false),
    toBeDisabled:()=>assert.equal(button.disabled,true)
  });
  const sandbox={module:{},__dirname:resolve('tests/rc'),process:{env:{}},console,setTimeout,clearTimeout,
    require:id=>id==='node:child_process'?{execFile}:id==='@playwright/test'?{expect}:require(id)};
  vm.runInNewContext(source('windows.cjs'),sandbox);
  return sandbox.module.exports.save;
}

function session(events,{stale=false,failed=false}={}){
  const button={disabled:false,async click(){
    events.push('click');
    await new Promise(resolve=>setImmediate(resolve));
    this.disabled=true;
  }};
  const pending={waitFor:async options=>{
    if(options.state==='detached'){
      if(stale)throw Error('Previous export still pending');
      return;
    }
    assert.equal(options.state,'attached');
    if(failed)throw Error('Missing pending status');
    events.push('pending');
  }};
  const page={locator:selector=>{
    if(selector==='#rptExportDOCX')return button;
    assert.equal(selector,'#nativeFileStatus:not([data-outcome])');
    return pending;
  }};
  return {launcher:{pid:40},page,review:async()=>{if(failed)throw Error('DOCX generation failed');}};
}

// Covers: tests/rc/windows.cjs
test('the Save search waits for a single click and a pending export before starting its clock',async()=>{
  const events=[];
  const save=runner(events);
  const result=save(session(events),'rptExportDOCX','light-0.docx');
  await assert.rejects(result,/rptExportDOCX light-0\.docx: save interaction failed: No visible Mapper Export dialog/);
  assert.deepEqual(events,['focus','click','pending','save']);
  assert.equal(events.filter(event=>event==='click').length,1);
});

// Covers: tests/rc/windows.cjs
test('a stale export or failed generation stops before dialog interaction and retains the app error',async()=>{
  const events=[];
  const save=runner(events);
  await assert.rejects(save(session(events,{stale:true}),'rptExportDOCX','out.docx'),/Previous export still pending/);
  assert.deepEqual(events,['focus']);
  events.length=0;
  await assert.rejects(save(session(events,{failed:true}),'rptExportDOCX','out.docx'),/Missing pending status.*DOCX generation failed/);
  assert.deepEqual(events,['focus','click']);
});

const fixture=String.raw`
$ErrorActionPreference='Stop'
class MapperWindows {
  static [int] $Requests
  static [IntPtr] $front
  static [bool] $idle=$true
  static [bool] $deny
  static [string] $FocusBlock='fixture'
  static [IntPtr] GetForegroundWindow(){return [MapperWindows]::front}
  static [bool] CanRequestFocus([IntPtr]$window,[int]$expected){
    if($window -ne [IntPtr]22 -or $expected -ne 44){throw 'Unsafe request'}
    return [MapperWindows]::idle
  }
  static [bool] SetForegroundWindow([IntPtr]$window){
    [MapperWindows]::Requests++
    if([MapperWindows]::deny){return $false}
    [MapperWindows]::front=$window
    return $true
  }
}
class FrontItem {
  static [object] $item
  static [object] FromHandle([IntPtr]$window){return [FrontItem]::item}
}
$auto=[FrontItem]
$child=[pscustomobject]@{ProcessId=44}
$owner=[pscustomobject]@{HasExited=$false}
function ExportWindow($handle,$processId,$title){
  [pscustomobject]@{Current=@{ClassName='#32770';Name=$title;ProcessId=$processId;NativeWindowHandle=$handle;IsEnabled=$true;IsOffscreen=$false}}
}
$expected=ExportWindow 22 44 'Export'
$foreign=ExportWindow 33 55 'Export'
[FrontItem]::item=$foreign
$script:windows=@($expected)
function OwnedWindows { $script:windows }
function Refuse($reason){
  try{$null=Find-ExportDialog 240;throw 'Expected rejection'}
  catch{if($_.Exception.Message -notmatch $reason){throw}}
}
`;

const scenarios=String.raw`
[MapperWindows]::front=[IntPtr]33
$main=[pscustomobject]@{Current=@{ClassName='Chrome_WidgetWin_1';ProcessId=44}}
$main | Add-Member ScriptMethod FindAll { param($scope,$condition) @($script:expected) }
$tree=[System.Windows.Automation.TreeScope]
$script:windows=@($main)
if((Find-ExportDialog 1500) -ne $expected -or [MapperWindows]::Requests -ne 1){throw 'Did not restore the export dialog'}
$script:windows=@()
[FrontItem]::item=$expected
if((Find-ExportDialog 1500) -ne $expected -or [MapperWindows]::Requests -ne 1){throw 'Missed a nested foreground dialog'}
[FrontItem]::item=$foreign
[MapperWindows]::front=[IntPtr]33
[MapperWindows]::Requests=0
$script:windows=@($foreign)
Refuse 'No visible Mapper Export dialog'
$script:windows=@((ExportWindow 22 44 'Open Project'))
Refuse 'Unexpected Mapper dialog'
$script:windows=@($expected,$expected)
Refuse 'Multiple native Mapper dialogs'
$script:windows=@($expected)
[MapperWindows]::idle=$false
Refuse 'never gained focus'
if([MapperWindows]::Requests -ne 0){throw 'Unsafe activation'}
[MapperWindows]::idle=$true
[MapperWindows]::deny=$true
Refuse 'never gained focus'
if([MapperWindows]::Requests -ne 1){throw 'Retried foreground request'}
$script:replacement=ExportWindow 55 44 'Export'
function Start-Sleep([int]$Milliseconds){$script:windows=@($script:replacement)}
Refuse 'export dialog changed'
'verified'
`;

// Covers: tests/rc/dialog.ps1 tests/rc/export-dialog.ps1
test('only a single owned Export dialog may be brought forward once and must gain focus',()=>{
  const script=source('export-dialog.ps1');
  assert.match(source('dialog.ps1'),/if\(\$kind -eq 'save'\)[\s\S]*export-dialog\.ps1[\s\S]*Find-ExportDialog/);
  assert.match(source('dialog.ps1'),/\$dialog=FindDialog\s+ConfirmFocus \$dialog/);
  assert.doesNotMatch(script,/SendKeys|ClickCaption|SendInput|SetCursorPos/);
  if(process.platform!=='win32')return;
  const probe=fixture+'\nAdd-Type -AssemblyName UIAutomationClient,UIAutomationTypes\n'+script+'\n'+scenarios;
  const run=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',probe],
    {timeout:15000,windowsHide:true,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr||run.error?.message);
  assert.equal(run.stdout.trim(),'verified');
});
