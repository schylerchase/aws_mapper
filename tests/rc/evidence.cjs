const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');

const minimums={
  'app-contrast.spec.js':13,
  'editable-map-truth.spec.js':19,
  'native-file-feedback.spec.js':7,
  'report-artifacts.spec.js':10,
  'report-scope.spec.js':5,
  'report-display.spec.js':18
};

function passed(suite){
  const tests=suite.specs.flatMap(spec=>spec.tests);
  for(const test of tests){
    assert.equal(test.expectedStatus,'passed');
    assert.deepEqual(test.results.map(result=>result.status),['passed']);
  }
  return tests.length+(suite.suites||[]).reduce((sum,child)=>sum+passed(child),0);
}

function requireContrast(suite){
  const themes = ['light', 'dark'];
  for(const theme of themes){
    const group=suite.suites.find(s=>s.title==='App contrast '+theme);
    const names=new Set(group?.specs.filter(s=>s.tests.length).map(s=>s.title));
    for(const name of [...['Executive','Grid','Hub-Spoke'].map(layout=>layout+' map, preview and saved report have readable labels'),'workspace','reports','notification contrast']){
      assert.ok(names.has(name),'Missing '+theme+' contrast check for '+name);
    }
  }
  assert.ok(suite.specs.some(s=>s.tests.length&&s.title.startsWith('contrast detector distinguishes')),
    'Missing contrast detector check');
}

function validate(report){
  assert.equal(report.stats.skipped,0);
  assert.equal(report.stats.unexpected,0);
  assert.equal(report.stats.flaky,0);
  for(const [file,count] of Object.entries(minimums)){
    const suite=report.suites.find(s=>s.file===file);
    assert.ok(suite&&passed(suite)>=count,'Missing Windows checks in '+file);
  }
  requireContrast(report.suites.find(s=>s.file==='app-contrast.spec.js'));
  const feedback=report.suites.find(s=>s.file==='native-file-feedback.spec.js');
  for(const theme of ['light','dark']){
    const title='update warnings are readable and safe in '+theme;
    assert.ok(feedback.specs.some(s=>s.title===title&&s.tests.length),'Missing '+theme+' update warning');
  }
  const displays=report.suites.find(s=>s.file==='report-display.spec.js').suites;
  const cases=new Set(displays.filter(s=>passed(s)>0).map(s=>s.title));
  for(const layout of ['1366x768 at 100%','1920x1080 at 100%','1920x1080 at 125%','1920x1080 at 150%',
    '2560x1440 at 125%','2560x1440 at 150%','3840x2160 at 150%','3840x2160 at 200%','900x600 at 100%']){
    for(const theme of ['light','dark'])assert.ok(cases.has(layout+' '+theme),'Missing '+layout+' '+theme);
  }
}

if(require.main===module)validate(JSON.parse(readFileSync('browser.json','utf8')));
module.exports={validate};
