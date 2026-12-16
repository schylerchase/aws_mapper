const fs=require('node:fs');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {validate}=require('../parallels/evidence.cjs');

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

function main(){
  require('./tools.cjs').install();
  const env={...process.env,AWS_MAPPER_UI_COVERAGE:'1',AWS_MAPPER_REQUIRE_UI_COVERAGE:'1',
    AWS_MAPPER_LIVE_WORKSPACE:'1',PLAYWRIGHT_JSON_OUTPUT_FILE:'browser.json'};
  execFileSync(process.execPath,[require.resolve('@playwright/test/cli'),'test','--workers=2','--forbid-only',
    '--timeout=120000','--retries=0','--update-snapshots=none','--output=test-results/ui-coverage',
    '--reporter=dot,json,./tests/support/control-coverage-reporter.cjs,./tests/rc/progress.cjs'],{env,stdio:'inherit'});
  const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
  const summary=summarize(read('browser.json'),read('test-results/ui-coverage/control-coverage.json'));
  console.log('RC_BROWSER '+JSON.stringify(summary));
}
if(require.main===module)main();
module.exports={summarize};
