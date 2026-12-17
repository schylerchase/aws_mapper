const fs=require('node:fs');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {validate}=require('./evidence.cjs');

function summarize(report,coverage){
  validate(report);
  assert.equal(coverage.strict,true);
  assert.equal(coverage.status,'passed');
  assert.deepEqual(coverage.missingResults,[]);
  assert.deepEqual(coverage.unresolved,[]);
  assert.equal(coverage.scenarios.length,report.stats.expected);
  assert.ok(coverage.scenarios.every(s=>s.status==='passed'));
  const {browserEvents,scriptOnly,indirectOrUntouched}=coverage.interactionEvidence;
  assert.equal(new Set([...browserEvents,...scriptOnly,...indirectOrUntouched]).size,coverage.discovered);
  return {total:report.stats.expected,controls:coverage.discovered,browserEvents:browserEvents.length,
    scriptOnly:scriptOnly.length,indirect:indirectOrUntouched.length,
    simulated:coverage.scenarios.filter(s=>s.simulatedElectron).length};
}

function cases(suites){
  return suites.flatMap(s=>[...s.specs.flatMap(spec=>spec.tests.map(t=>spec.id+':'+t.projectId)),...cases(s.suites||[])]).sort();
}

function manifestHash(report){
  return require('node:crypto').createHash('sha256').update(JSON.stringify(cases(report.suites))).digest('hex');
}

function reconcile(discovery,report,workers){
  const expected=cases(discovery.suites);
  assert.ok(expected.length>=605&&new Set(expected).size===expected.length,'Incomplete test discovery');
  assert.deepEqual(cases(report.suites),expected,'Discovered browser tests changed');
  assert.equal(report.config.metadata.actualWorkers,workers);
  assert.equal(report.stats.expected,expected.length);
  return expected.length;
}

function main(){
  const workers=Number(process.env.MAPPER_WORKERS);
  assert.ok([12,24].includes(workers));
  const env={...process.env,AWS_MAPPER_UI_COVERAGE:'1',AWS_MAPPER_REQUIRE_UI_COVERAGE:'1',
    AWS_MAPPER_LIVE_WORKSPACE:'1'};
  const args=[require.resolve('@playwright/test/cli'),'test','--workers='+workers,'--forbid-only',
    '--timeout=120000','--retries=0','--update-snapshots=none','--output=test-results/ui-coverage'];
  const run=(file,options)=>execFileSync(process.execPath,[...args,...options],{
    env:{...env,PLAYWRIGHT_JSON_OUTPUT_FILE:file},stdio:'inherit'});
  run('list.json',['--list','--reporter=json']);
  run('browser.json',['--reporter=dot,json,./tests/support/control-coverage-reporter.cjs,./tests/rc/progress.cjs']);
  const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
  const report=read('browser.json');
  const discovered=reconcile(read('list.json'),report,workers);
  const summary=summarize(report,read('test-results/ui-coverage/control-coverage.json'));
  console.log('RC_BROWSER '+JSON.stringify({summary,discovered,workers,manifest:manifestHash(report)}));
}
if(require.main===module)main();
module.exports={summarize,reconcile,cases,manifestHash};
