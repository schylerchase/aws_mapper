import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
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
  const target={launcher:{pid:40,exitCode:null},child:77,binary:resolve('Mapper.exe'),handle:'22'};
  return {target,page,review:async()=>{if(failed)throw Error('DOCX generation failed');}};
}

// Covers: tests/rc/windows.cjs
test('the Save search waits for a single click and a pending export before starting its clock',async()=>{
  const events=[];
  const save=runner(events);
  const result=save(session(events),'rptExportDOCX','light-0.docx');
  await assert.rejects(result,/rptExportDOCX light-0\.docx: save interaction failed: No visible Mapper Export dialog/);
  assert.deepEqual(events,['ready','click','pending','save']);
  assert.equal(events.filter(event=>event==='click').length,1);
});

// Covers: tests/rc/windows.cjs
test('a stale export or failed generation stops before dialog interaction and retains the app error',async()=>{
  const events=[];
  const save=runner(events);
  await assert.rejects(save(session(events,{stale:true}),'rptExportDOCX','out.docx'),/Previous export still pending/);
  assert.deepEqual(events,['ready']);
  events.length=0;
  await assert.rejects(save(session(events,{failed:true}),'rptExportDOCX','out.docx'),/Missing pending status.*DOCX generation failed/);
  assert.deepEqual(events,['ready','click']);
});

// Covers: tests/rc/dialog.ps1 tests/rc/export-dialog.ps1 tests/rc/owned-window.cs
test('save and overwrite validate exact windows and confirm only the disposable project',()=>{
  const ps=source('dialog.ps1');
  assert.match(ps,/save='Export'/);
  assert.match(ps,/overwrite='Save Project'/);
  assert.match(ps,/FindDialog 'Confirm Save As' \(\[IntPtr\]\$dialogHandle\)/);
  assert.match(ps,/DialogText \$confirm[\s\S]*GetFileName\(\$target\) -ne 'reopened.awsmap'[\s\S]*-cne 'x'[\s\S]*InvokeButton \$confirm 6/);
  assert.match(ps,/SetNameField\s+\$dialogHandle[\s\S]*InvokeButton \$dialog 1/);
  assert.match(ps,/ConfirmOwner \$win\s+\[MapperWindows\]::Click/);
  assert.doesNotMatch(ps,/GetForegroundWindow|SetForegroundWindow|SendKeys/);
});
