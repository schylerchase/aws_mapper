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

function verifyEntry({spec,test},files,nonce){
  assert.equal(test.expectedStatus,'passed');
  assert.deepEqual(test.results.map(r => r.status), ['passed']);
  const result=test.results[0];
  assert.equal(result.retry,0);
  const attachments=result.attachments.filter(a=>a.name==='archived-renderer');
  assert.equal(attachments.length,1,'Expected one packaged renderer result for '+spec.title);
  const record=JSON.parse(Buffer.from(attachments[0].body,'base64'));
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

function verifyRun(discovery,report,files,nonce){
  const expected=cases(discovery.suites),actual=cases(report.suites);
  assert.ok(expected.length>=605&&new Set(expected).size===expected.length);
  assert.deepEqual(actual, expected, 'EXE scenarios differ from browser discovery');
  assert.equal(report.stats.expected,expected.length);
  for(const key of ['unexpected','flaky','skipped'])assert.equal(report.stats[key],0);
  assert.deepEqual(report.errors,[]);
  const records=entries(report.suites).map(pair=>verifyEntry(pair,files,nonce));
  assert.equal(new Set(records.map(r=>r.id)).size,records.length);
  return {total:actual.length,manifest:manifestHash(report),exe:files.exe,asar:files.asar,child:files.child,
    fileSelections:records.filter(r=>r.picks>0).length,
    injected:records.filter(r=>r.mode==='injected').length,artifacts:records.filter(r=>r.mode==='artifact').length,
    evidence:createHash('sha256').update(JSON.stringify(records)).digest('hex')};
}

function execute(nonce){
  const args=[require.resolve('@playwright/test/cli'),'test','--forbid-only','--workers=8',
    '--timeout=120000','--retries=0','--update-snapshots=none','--output=test-results/exe-ui',
    '--reporter=dot,json,./tests/rc/progress.cjs'];
  const env={...process.env,MAPPER_EXE_UI:nonce,PLAYWRIGHT_JSON_OUTPUT_FILE:'exe-ui.json',
    AWS_MAPPER_UI_COVERAGE:'0',AWS_MAPPER_REQUIRE_UI_COVERAGE:'0',AWS_MAPPER_LIVE_WORKSPACE:'1'};
  const result=spawnSync(process.execPath,args,{env,stdio:'inherit'});
  if(result.error)throw result.error;
  return result.status;
}

function main(){
  assert.equal(process.platform,'win32');
  const load=file=>JSON.parse(fs.readFileSync(file,'utf8'));
  const files={exe:process.env.PORTABLE_SHA256,asar:process.env.MAPPER_ASAR,child:process.env.MAPPER_CHILD};
  const expected=load('list.json');
  const nonce=randomUUID();
  const status=execute(nonce);
  const report=load('exe-ui.json');
  const evidence=entries(report.suites).map(({spec,test})=>({
    id:spec.id,file:spec.file,title:spec.title,status:test.status,
    result:test.results.map(r=>({status:r.status,errors:r.errors.map(e=>e.message?.slice(0,1000)),
      renderer:r.attachments.filter(a=>a.name==='archived-renderer').map(a=>JSON.parse(Buffer.from(a.body,'base64')))}))
  }));
  const dest=path.join(process.env.MAPPER_EVIDENCE,'exe-scenarios.json');
  fs.writeFileSync(dest,JSON.stringify(evidence,null,2),{flag:'wx'});
  assert.equal(status,0,'Archived EXE UI failed. See exe-scenarios.json');
  validate(report);
  console.log('RC_EXE_UI '+JSON.stringify(verifyRun(expected,report,files,nonce)));
}

if(require.main===module)main();
module.exports={verifyRun,verifyEntry};
