import assert from 'node:assert/strict';
import {test} from 'node:test';
import {validate} from '../rc/evidence.cjs';

function sampleReport(){
  const spec={tests:[{expectedStatus:'passed',results:[{status:'passed'}]}]};
  const suite=(file,count)=>({file:file+'.spec.js',specs:Array(count).fill(spec)});
  const layouts=['1366x768 at 100%','1920x1080 at 100%','1920x1080 at 125%','1920x1080 at 150%',
    '2560x1440 at 125%','2560x1440 at 150%','3840x2160 at 150%','3840x2160 at 200%','900x600 at 100%'];
  const displays=layouts.flatMap(size=>['light','dark'].map(theme=>({title:size+' '+theme,specs:[spec]})));
  const themes=['light','dark'].map(theme=>({title:'App contrast '+theme,
    specs:[...['Executive','Grid','Hub-Spoke'].map(layout=>layout+' map, preview and saved report have readable labels'),'workspace','reports','notification contrast']
      .map(title=>({...spec,title}))}));
  return {stats:{skipped:0,unexpected:0,flaky:0},suites:[
    {...suite('report-display',0),suites:displays},suite('report-artifacts',10),suite('report-scope',5),
    {file:'native-file-feedback.spec.js',specs:[...Array(5).fill(spec),
      ...['light','dark'].map(theme=>({...spec,title:'update warnings are readable and safe in '+theme}))]},
    suite('editable-map-truth',19),
    {file:'app-contrast.spec.js',specs:[{...spec,title:'contrast detector distinguishes colors'}],suites:themes}
  ]};
}

// Covers: tests/rc/evidence.cjs tests/parallels/evidence.cjs
test('a duplicate light update warning cannot replace the dark result',()=>{
  const report=sampleReport();
  const specs=report.suites.find(s=>s.file==='native-file-feedback.spec.js').specs;
  specs[6]=specs[5];
  assert.throws(()=>validate(report),/Missing dark update warning/);
});

// Covers: tests/rc/evidence.cjs tests/parallels/evidence.cjs
test('Windows evidence rejects omissions, skipped checks and duplicated display cases',()=>{
  const report=sampleReport();
  validate(report);
  for(const key of ['flaky','unexpected','skipped'])assert.throws(()=>validate({...report,stats:{...report.stats,[key]:1}}));
  assert.throws(()=>validate({...report,suites:report.suites.slice(1)}),/report-display/);
  const displays=report.suites[0].suites;
  displays[0]=displays[1];
  assert.throws(()=>validate(report),/1366x768 at 100% light/);
});

test('a duplicated workspace result cannot replace dark report contrast',()=>{
  const report=sampleReport();
  const specs=report.suites.at(-1).suites[1].specs;
  specs[4]=specs[3];
  assert.throws(()=>validate(report),/dark contrast check for reports/);
});
