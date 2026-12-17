import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {verifyRun} from '../rc/exe-ui.cjs';
import {manifestHash} from '../rc/full-ui.cjs';
import {connect,shutdown} from '../rc/native.cjs';

const files={exe:'a'.repeat(64),asar:'b'.repeat(64),child:'d'.repeat(64)};
const nonce='check-one';
const encode=record=>Buffer.from(JSON.stringify(record)).toString('base64');
function attachment(id,extra={}){
  const record={id,nonce,...files,visits:1,source:'app.asar/index.html',mode:'desktop',bridge:true,...extra};
  return {name:'archived-renderer',body:encode(record)};
}

function fixture(){
  const specs=Array.from({length:605},(_,i)=>{
    const id='case-'+i;
    const result={status:'passed',retry:0,attachments:[attachment(id)]};
    return {id,tests:[{projectId:'',expectedStatus:'passed',results:[result]}]};
  });
  return {suites:[{specs}],stats:{expected:605,skipped:0,flaky:0,unexpected:0},errors:[]};
}

// Covers: tests/rc/exe-ui.cjs tests/rc/full-ui.cjs tests/rc/qualify.cjs tests/rc/proof.cjs
test('an archived UI result must cover each actual browser test with the same artifact',()=>{
  const baseline=fixture(),report=fixture();
  const check=()=>verifyRun(baseline,report,files,nonce);
  assert.equal(check().total,605);
  assert.equal(check().manifest,manifestHash(baseline));
  report.suites[0].specs.reverse();
  assert.equal(check().total,605);
  report.suites[0].specs[0]=report.suites[0].specs[1];
  assert.throws(check,/scenarios differ/);
  report.suites[0].specs.pop();
  assert.throws(check);
  const runner=readFileSync('tests/rc/qualify.cjs','utf8');
  assert.match(runner,/run\('exe-ui',\['tests\/rc\/exe-ui.cjs'\],env\)[\s\S]*exeUI.manifest,source.manifest/);
});

// Covers: tests/rc/exe-ui.cjs tests/rc/exe-fixture.cjs tests/support/browser-test.js
test('browser, unexercised, stale and mismatched launch evidence are rejected per scenario',()=>{
  const discovery=fixture(),report=fixture();
  const check=()=>verifyRun(discovery,report,files,nonce);
  const t=report.suites[0].specs[0].tests[0],result=t.results[0];
  for(const bad of [{nonce:'old'},{bridge:false},{exe:files.asar},{id:'case-4'},{visits:0},
    {source:'http://localhost/index.html'},{asar:'different'},{child:'unverified'},{mode:'browser'}]){
    result.attachments=[attachment('case-0',bad)];
    assert.throws(check);
  }
  for(const list of [[],[attachment('case-0'),attachment('case-0')]]){
    result.attachments=list;
    assert.throws(check);
  }
  result.attachments=[attachment('case-0')];
  for(const bad of [{status:'skipped'},{status:'failed'},{retry:1}]){
    t.results=[{...result,...bad}];
    assert.throws(check);
  }
  t.results=[result,result];
  assert.throws(check);
  t.results=[result];
  t.expectedStatus='failed';
  assert.throws(check);
});

// Covers: playwright.config.js tests/rc/native.cjs tests/rc/progress.cjs
test('EXE runs have no web server, share launcher checks and retain their own progress',async()=>{
  const source=readFileSync('playwright.config.js','utf8');
  function config(mode){
    const sandbox={module:{},process:{platform:'win32',env:{MAPPER_EXE_UI:mode}},require:()=>({defineConfig:x=>x})};
    vm.runInNewContext(source,sandbox);
    return sandbox.module.exports;
  }
  assert.equal(config('exe').webServer,undefined);
  assert.match(config('').webServer.command,/serve/);
  await assert.rejects(connect({exitCode:2},'unused'),/Launcher exited/);
  await assert.rejects(shutdown({contexts:()=>[],close:async()=>{}},{exitCode:2},Promise.resolve()),/cleanly/);
  const Progress=(await import('../rc/progress.cjs')).default;
  const original=process.env.MAPPER_EXE_UI;
  try{
    process.env.MAPPER_EXE_UI='nonce';
    assert.equal(new Progress().file,'exe-progress.log');
  }finally{
    if(original===undefined)delete process.env.MAPPER_EXE_UI;
    else process.env.MAPPER_EXE_UI=original;
  }
});

// Covers: tests/rc/exe-fixture.cjs tests/rc/exe-windows.cjs
test('the EXE fixture rejects source pages, unsafe picker paths and absent exports',async t=>{
  const {checkURL}=await import('../rc/exe-fixture.cjs');
  const {selectedFile,completedFile}=await import('../rc/exe-windows.cjs');
  const fs=await import('node:fs'),path=await import('node:path');
  const root=fs.mkdtempSync(path.join(process.cwd(),'scenario-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  assert.match(checkURL('file:///C:/p/resources/app.asar/index.html'),/app\.asar$/);
  for(const url of ['http://127.0.0.1/resources/app.asar/index.html','file:///C:/out/web/index.html']){
    assert.throws(()=>checkURL(url));
  }
  assert.throws(()=>selectedFile(root,{name:'../escape',buffer:Buffer.from('x')},false));
  assert.equal(selectedFile(root,root,true),root);
  const name='report.html',file=selectedFile(root,{name,buffer:Buffer.from('pass')},false);
  const result=await completedFile(root,{name,file},Date.now()+3000);
  assert.equal(await result.path(),file);
  await assert.rejects(completedFile(root,{name,file,status:'cancelled'},Date.now()+1000));
  await assert.rejects(completedFile(root,{name,file:path.join(root,name)},Date.now()));
});

// Covers: tests/rc/exe-inputs.cjs
test('synthetic events have to use a named packaged channel and appear in the record',async()=>{
  const {inject}=await import('../rc/exe-inputs.cjs');
  const events=[];
  const page={archived:{main:{evaluate:(_fn,...args)=>events.push(args)}}};
  await assert.rejects(inject(page,'Anything','invalid'));
  await inject(page,'UpdateError','failure');
  assert.deepEqual(events,[['update:error','failure']]);
  assert.equal(page.archived.mode,'injected');
});
