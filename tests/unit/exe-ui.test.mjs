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
  const record={id,nonce,...files,visits:1,picks:1,source:'app.asar/index.html',mode:'desktop',bridge:true,...extra};
  return {name:'archived-renderer',body:encode(record)};
}

function initial(id){
  return {name:'archived-visit',body:encode({id,nonce,...files,source:'app.asar/index.html',bridge:true})};
}

function fixture(){
  const specs=Array.from({length:605},(_,i)=>{
    const id='case-'+i;
    const result={status:'passed',retry:0,attachments:[initial(id),attachment(id)]};
    return {id,tests:[{projectId:'',expectedStatus:'passed',results:[result]}]};
  });
  return {config:{metadata:{actualWorkers:24}},suites:[{specs}],stats:{expected:605,skipped:0,flaky:0,unexpected:0},errors:[]};
}

// Covers: tests/rc/exe-ui.cjs tests/rc/full-ui.cjs tests/rc/qualify.cjs tests/rc/proof.cjs
test('an archived UI result must cover each actual browser test with the same artifact',()=>{
  const baseline=fixture(),report=fixture();
  const check=()=>verifyRun(baseline,report,files,nonce,24);
  assert.equal(check().total,605);
  assert.equal(check().manifest,manifestHash(baseline));
  assert.equal(check().workers,24);
  report.config.metadata.actualWorkers=8;
  assert.throws(check,/Wrong archived EXE worker count/);
  report.config.metadata.actualWorkers=24;
  report.suites[0].specs.reverse();
  assert.equal(check().total,605);
  report.suites[0].specs[0]=report.suites[0].specs[1];
  assert.throws(check,/scenarios differ/);
  report.suites[0].specs.pop();
  assert.throws(check);
  const runner=readFileSync('tests/rc/qualify.cjs','utf8');
  assert.match(runner,/run\('exe-ui',\['tests\/rc\/exe-ui.cjs'\],env\)[\s\S]*exeUI.manifest,browser.manifest/);
});

// Covers: tests/rc/exe-ui.cjs tests/rc/exe-fixture.cjs tests/support/browser-test.js
test('browser, unexercised, stale and mismatched launch evidence are rejected per scenario',()=>{
  const discovery=fixture(),report=fixture();
  const check=()=>verifyRun(discovery,report,files,nonce,24);
  const t=report.suites[0].specs[0].tests[0],result=t.results[0];
  for(const bad of [{picks:-1},{nonce:'old'},{bridge:false},{exe:files.asar},{id:'case-4'},{visits:0},
    {source:'http://localhost/index.html'},{asar:'different'},{child:'unverified'},{mode:'browser'}]){
    result.attachments=[initial('case-0'),attachment('case-0',bad)];
    assert.throws(check);
  }
  for(const list of [[],[attachment('case-0'),attachment('case-0')]]){
    result.attachments=[initial('case-0'),...list];
    assert.throws(check);
  }
  result.attachments=[initial('case-0'),attachment('case-0')];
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
  const result=await completedFile(root,{name,file,status:'completed'});
  assert.equal(await result.path(),file);
  await assert.rejects(completedFile(root,{name,file,status:'cancelled'}));
  await assert.rejects(completedFile(root,{name,file:path.join(root,name),status:'completed'}));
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

// Covers: tests/rc/exe-windows.cjs tests/rc/exe-fixture.cjs
test('only owned profiles can reopen saved projects outside the checkout',async t=>{
  const {selectedFile}=await import('../rc/exe-windows.cjs');
  const fs=await import('node:fs'),path=await import('node:path'),os=await import('node:os');
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'picker-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const root=path.join(base,'test'),other=root+'-other';
  for(const dir of [root,other]){
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir,'a.awsmap'),'{}');
  }
  const owned=path.join(root,'a.awsmap');
  assert.equal(selectedFile(root,owned,false),fs.realpathSync(owned));
  assert.throws(()=>selectedFile(root,path.join(other,'a.awsmap'),false),/Untrusted/);
});

// Covers: tests/rc/exe-windows.cjs
test('a paused or rejected desktop write cannot report a completed download',async()=>{
  const {watchWrites}=await import('../rc/exe-windows.cjs');
  const state={choices:new Map([['ok','a'],['bad','b']]),saved:[]};
  let finish;
  const io={writeFile:async file=>{
    if(file==='bad')throw Error('disk full');
    return new Promise(resolve=>{finish=resolve;});
  }};
  watchWrites(io,state);
  const writing=io.writeFile('ok','data');
  assert.deepEqual(state.saved,[]);
  finish();
  await writing;
  assert.equal(state.saved[0].status,'completed');
  await assert.rejects(io.writeFile('bad'),/disk full/);
  assert.equal(state.saved[1].status,'failed');
  assert.equal(state.choices.size,0);
});

// Covers: tests/rc/exe-inputs.cjs tests/rc/exe-ui.cjs tests/rc/exe-windows.cjs tests/rc/exe-fixture.cjs
test('desktop link verification requires one actual outgoing shell request and records selected paths',async()=>{
  const requests=[];
  const {verifyLink}=await import('../rc/exe-inputs.cjs');
  const url='https://example.org/';
  const page={url:()=> 'file:///app.asar/index.html',testMain:{evaluate:()=>[...requests]}};
  await verifyLink(page,{click:async()=>requests.push(url)},url);
  assert.deepEqual(requests,[url]);
  const input=fixture();
  assert.equal(verifyRun(input,input,files,nonce,24).fileSelections,605);
});

// Covers: tests/rc/qualify.cjs
test('a failed UI suite still runs independent desktop checks but blocks signing',async()=>{
  const {requiredStages,StageFailure}=await import('../rc/qualify.cjs');
  const order=[];
  const fail=name=>()=>{order.push(name);throw new StageFailure(name);};
  const stages={browser:fail('web'),exeUI:fail('exe'),desktop:()=>order.push('native')};
  assert.throws(()=>requiredStages(stages,()=>{}),e=>e instanceof AggregateError&&e.errors.length===2);
  assert.deepEqual(order,['web','exe','native']);
  order.length=0;
  let calls=0;
  assert.throws(()=>requiredStages(stages,()=>{if(++calls===2)throw Error('changed');}),/changed/);
  assert.deepEqual(order,['web']);
  assert.throws(()=>requiredStages({...stages,browser:()=>{throw Error('timeout');}},()=>{}),/timeout/);
  assert.deepEqual(order,['web']);
  assert.deepEqual(requiredStages({exeUI:()=>605},()=>{}),{exeUI:605});
});

// Covers: tests/rc/qualify.cjs
test('test-only checks the supplied archive before execution and all identities after failure',async()=>{
  const {recheck}=await import('../rc/qualify.cjs');
  const archive='c'.repeat(64);
  const visited=[];
  const read=async(dir,stage)=>{
    visited.push([dir,stage]);
    return {files:{...files,archive}};
  };
  const fail=()=>{throw Error('UI failed');};
  await assert.rejects(recheck('kit',files.exe,read,fail),/Expected values/);
  assert.deepEqual(visited.splice(0),[['kit','before']]);
  await assert.rejects(recheck('kit',archive,read,fail),/UI failed/);
  assert.deepEqual(visited.splice(0),[['kit','before'],['kit','after']]);
  const changed=async(dir,stage)=>{
    const result=await read(dir,stage);
    if(stage==='after')result.files.child=archive;
    return result;
  };
  await assert.rejects(recheck('kit',archive,changed,()=>true),/Candidate changed/);
  assert.equal(await recheck('kit',archive,read,before=>before.files.exe),files.exe);
  const runner=readFileSync('tests/rc/qualify.cjs','utf8');
  const branch=runner.slice(runner.indexOf("if(mode==='test-only')"),runner.indexOf('const pub=proof.publicKey'));
  assert.match(branch,/await recheck\(base,source\)[\s\S]*return;/);
  assert.doesNotMatch(branch,/proof\.sign|renameSync|writeFile|signing\.pem|NASA\.json/);
});

// Covers: tests/rc/exe-inputs.cjs
test('desktop project assertions read the actual saved awsmap file and reject other outputs',async t=>{
  const {savedProject}=await import('../rc/exe-inputs.cjs');
  const fs=await import('node:fs'),path=await import('node:path'),os=await import('node:os');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'project-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'test.awsmap');
  const saved={suggestedFilename:()=>path.basename(file),path:async()=>file};
  const page={archived:{},waitForEvent:event=>{assert.equal(event,'download');return saved;},
    evaluate:fn=>{assert.match(fn.toString(),/saveProject\(\)/);}};
  fs.writeFileSync(file,'{"accounts":[{"id":"synthetic"}]}');
  assert.deepEqual(await savedProject(page),{accounts:[{id:'synthetic'}]});
  fs.writeFileSync(file,'{');
  await assert.rejects(savedProject(page),SyntaxError);
  saved.suggestedFilename=()=>'report.json';
  await assert.rejects(savedProject(page),/awsmap/);
});

// Covers: tests/rc/exe-windows.cjs
test('clipboard grants are confined to a single packaged test window without an opaque origin',async()=>{
  const {grantClipboard}=await import('../rc/exe-windows.cjs');
  const url='file:///app/resources/app.asar/index.html';
  const page={url:()=>url};
  const session={url,page,context:{pages:()=>[page]}};
  const grant=(...args)=>args;
  const permissions=['clipboard-read','clipboard-write'];
  assert.deepEqual(grantClipboard(session,permissions,grant),[permissions]);
  assert.throws(()=>grantClipboard(session,['camera'],grant));
  assert.throws(()=>grantClipboard({...session,url:'file:///other.html'},permissions,grant));
  session.context.pages=()=>[page,{}];
  assert.throws(()=>grantClipboard(session,permissions,grant),/verified window/);
});

// Covers: tests/rc/exe-fixture.cjs
test('profile cleanup waits for Windows locks and rejects permanent failures and unowned paths',async()=>{
  const {removeProfile}=await import('../rc/exe-fixture.cjs');
  const path=await import('node:path'),os=await import('node:os');
  const root=path.join(os.tmpdir(),'ui-1234ab');
  const locked=Object.assign(Error('locked'),{code:'EPERM'});
  const delay=async()=>{};
  let count=0;
  await removeProfile(root,async dir=>{assert.equal(dir,root);if(++count<3)throw locked;},delay);
  assert.equal(count,3);
  await assert.rejects(removeProfile(root,async()=>{throw locked;},delay),/locked/);
  await assert.rejects(removeProfile(os.tmpdir(),async()=>{count++;},delay));
  assert.equal(count,3);
});

// Covers: tests/rc/exe-fixture.cjs tests/rc/exe-ui.cjs
test('the same scenario must load the verified packaged UI before final evidence',()=>{
  const report=fixture(),discovery=fixture();
  const result=report.suites[0].specs[0].tests[0].results[0];
  for(const visits of [[],[initial('other')],[initial('case-0'),initial('case-0')]]){
    result.attachments=[...visits,attachment('case-0')];
    assert.throws(()=>verifyRun(discovery,report,files,nonce,24));
  }
});

// Covers: tests/rc/exe-ui.cjs
test('only failed screenshot comparisons from the current job are retained',async t=>{
  const {preserveComparisons}=await import('../rc/exe-ui.cjs');
  const fs=await import('node:fs'),path=await import('node:path'),os=await import('node:os');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'comparisons-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const src=path.join(root,'src'),dest=path.join(root,'evidence');
  fs.mkdirSync(src);
  fs.mkdirSync(dest);
  const attachments=['src/foo-actual.png','src/trace.png','other-diff.png'].map(name=>{
    const file=path.join(root,name);
    fs.writeFileSync(file,'image');
    return {path:file,contentType:'image/png'};
  });
  preserveComparisons({status:'passed',attachments},'good',src,dest);
  preserveComparisons({status:'failed',attachments},'bad',src,dest);
  assert.deepEqual(fs.readdirSync(dest),['bad-1-actual.png']);
});
