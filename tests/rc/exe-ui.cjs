const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash,randomUUID}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {cases,manifestHash}=require('./full-ui.cjs');
const {validate}=require('./evidence.cjs');

function entries(suites){
  return suites.flatMap(suite=>[
    ...suite.specs.flatMap(spec=>spec.tests.map(test=>({spec,test}))),
    ...entries(suite.suites||[])
  ]);
}

function observations(result,name){
  return result.attachments.filter(a=>a.name===name).map(a=>JSON.parse(Buffer.from(a.body,'base64')));
}

function verifyEntry({spec,test},files,nonce){
  assert.equal(test.expectedStatus,'passed');
  assert.deepEqual(test.results.map(r => r.status), ['passed']);
  const result=test.results[0];
  assert.equal(result.retry,0);
  const visits=observations(result,'archived-visit');
  assert.equal(visits.length,1,'Expected one verified packaged visit');
  assert.deepEqual(visits[0],{id:spec.id,nonce,...files,source:'app.asar/index.html',bridge:true});
  const records=observations(result,'archived-renderer');
  assert.equal(records.length,1,'Expected one packaged renderer result for '+spec.title);
  const record=records[0];
  assert.equal(record.id, spec.id);
  assert.equal(record.exe, files.exe);
  assert.equal(record.asar, files.asar);
  assert.equal(record.child,files.child);
  assert.equal(record.nonce,nonce);
  assert.equal(record.bridge,true);
  assert.equal(record.source,'app.asar/index.html');
  assert.ok(Number.isSafeInteger(record.visits)&&record.visits>0,'No packaged UI exercised');
  assert.ok(Number.isSafeInteger(record.picks)&&record.picks>=0);
  assert.ok(['desktop','injected','artifact'].includes(record.mode));
  return record;
}

function verifyRun(discovery,report,files,nonce,workers){
  assert.ok([12,24].includes(workers));
  assert.equal(report.config.metadata.actualWorkers,workers,'Wrong archived EXE worker count');
  const expected=cases(discovery.suites),actual=cases(report.suites);
  assert.ok(expected.length>=605&&new Set(expected).size===expected.length);
  assert.deepEqual(actual, expected, 'EXE scenarios differ from browser discovery');
  assert.equal(report.stats.expected,expected.length);
  for(const key of ['unexpected','flaky','skipped'])assert.equal(report.stats[key],0);
  assert.deepEqual(report.errors,[]);
  const records=entries(report.suites).map(pair=>verifyEntry(pair,files,nonce));
  assert.equal(new Set(records.map(r=>r.id)).size,records.length);
  return {total:actual.length,workers,manifest:manifestHash(report),exe:files.exe,asar:files.asar,child:files.child,
    fileSelections:records.filter(r=>r.picks>0).length,
    injected:records.filter(r=>r.mode==='injected').length,artifacts:records.filter(r=>r.mode==='artifact').length,
    evidence:createHash('sha256').update(JSON.stringify(records)).digest('hex')};
}

function execute(nonce,workers,{replay=false,list=false,selected=false,report='exe-ui.json'}={}){
  const args=[require.resolve('@playwright/test/cli'),'test','--forbid-only','--workers='+workers,
    '--timeout=120000','--retries=0','--update-snapshots=none',
    '--output=test-results/'+(replay?'exe-replay':'exe-ui')];
  if(selected)args.push('--last-failed');
  if (replay && !list) args.push('--max-failures=1');
  if(list)args.push('--list','--reporter=json');
  else args.push('--reporter=dot,json,./tests/rc/progress.cjs');
  const env={...process.env,MAPPER_EXE_UI:nonce,MAPPER_REPLAY:replay?'yes':'',PLAYWRIGHT_JSON_OUTPUT_FILE:report,
    AWS_MAPPER_UI_COVERAGE:'0',AWS_MAPPER_REQUIRE_UI_COVERAGE:'0',AWS_MAPPER_LIVE_WORKSPACE:'1'};
  const result=spawnSync(process.execPath,args,{env,stdio:'inherit'});
  if(result.error)throw result.error;
  return result.status;
}

function preserveComparisons(result,id,root,folder){
  if(result.status==='passed')return;
  assert.match(id,/^[a-zA-Z0-9-]+$/);
  let count=0;
  for(const item of result.attachments){
    if(item.contentType!=='image/png'||!item.path||!/(?:actual|expected|diff)\.png$/i.test(item.path))continue;
    const file=fs.realpathSync(item.path);
    const relative=path.relative(fs.realpathSync(root),file);
    if(relative.startsWith('..'+path.sep)||path.isAbsolute(relative))continue;
    const suffix=path.basename(file).match(/(actual|expected|diff)\.png$/i)?.[1];
    if(!suffix)continue;
    const destination=path.join(folder,id+'-'+(++count)+'-'+suffix+'.png');
    fs.copyFileSync(file,destination,fs.constants.COPYFILE_EXCL);
  }
}

function saveResults(report,root){
  const evidence=entries(report.suites).map(({spec,test})=>({
    id:spec.id,file:spec.file,title:spec.title,status:test.status,
    result:test.results.map(r=>({status:r.status,errors:r.errors.map(e=>e.message?.slice(0,1000)),
      initial:observations(r,'archived-visit'),renderer:observations(r,'archived-renderer')}))
  }));
  const dest=path.join(process.env.MAPPER_EVIDENCE,'exe-scenarios.json');
  fs.writeFileSync(dest,JSON.stringify(evidence,null,2),{flag:'wx'});
  for(const {spec,test} of entries(report.suites)){
    for(const result of test.results)preserveComparisons(result,spec.id,root,process.env.MAPPER_EVIDENCE);
  }
  return evidence;
}

function main(){
  assert.equal(process.platform,'win32');
  const load=file=>JSON.parse(fs.readFileSync(file,'utf8'));
  const files={exe:process.env.PORTABLE_SHA256,asar:process.env.MAPPER_ASAR,child:process.env.MAPPER_CHILD};
  const expected=load('list.json');
  const nonce=randomUUID();
  const workers=Number(process.env.MAPPER_WORKERS);
  assert.ok([12,24].includes(workers));
  const status=execute(nonce,workers);
  const report=load('exe-ui.json');
  saveResults(report,'test-results/exe-ui');
  assert.equal(status,0,'Archived EXE UI failed. See exe-scenarios.json');
  validate(report);
  console.log('RC_EXE_UI '+JSON.stringify(verifyRun(expected,report,files,nonce,workers)));
}

if(require.main===module)main();
module.exports={verifyRun,verifyEntry,preserveComparisons,entries,execute,saveResults};
