import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
const require=createRequire(import.meta.url);
const {controlOutcomes,captureSteps}=require('../support/control-outcome-proof.cjs');
const contracts=[['case','Copy matches the selected address',['#copy'],'toBe(dns)'],['case','Copy still works after changing selection',['#copy'],'toBe(secondDns)']];
const keys=[{id:'#copy',interactedIn:['case']}];
const run=(actions,assertions)=>({test:'case',actions,assertions:assertions.map(([text,after])=>({text,after,parents:[],source:'tests/example.js:10'}))});
test('a passing click, a pre-click assertion, and a different control cannot verify the requested result',()=>{
  for(const evidence of [run({'#copy':100},[]),run({'#copy':100},[['toBe(dns)',99]]),run({'#other':100},[['toBe(dns)',110]])]){
    assert.equal(controlOutcomes(keys,[evidence],{},contracts)[0].verified,false);
  }
});
test('every required outcome of a control must be verified after its own action',()=>{
  const first=run({'#copy':100},[['toBe(dns)',104]]);
  assert.deepEqual(controlOutcomes(keys,[first],{},contracts)[0].missing,['Copy still works after changing selection']);
  const second=run({'#copy':200},[['toBe(secondDns)',210]]);
  assert.equal(controlOutcomes(keys,[first,second],{},contracts)[0].results.length,2);
  assert.equal(controlOutcomes(keys,[first,second],{},contracts)[0].verified,true);
});

function highlightSteps(){
  const file=resolve('tests/dependency-dialog.spec.js');
  const lines=readFileSync(file,'utf8').split(/\r?\n/);
  const checks=["expect(annotation).toHaveAttribute('data-source'",".dep-target')).toHaveText(",
    ".dep-id')).toHaveText(first)","expect(annotation).not.toContainText(",'expect(matching,'];
  return checks.map((check,index)=>{
    const line=lines.findIndex(text=>text.includes(check))+1;
    assert.ok(line,'Missing dependency assertion '+check);
    return {category:'expect',location:{file,line},startTime:new Date(110+index),duration:1};
  });
}

// Covers: tests/support/control-outcomes-project.cjs tests/support/control-outcome-proof.cjs
test('Highlight requires the selected database, its exact group and painted pixels after the click',()=>{
  const id='#depBlastBtn';
  const rules=require('../support/control-outcomes-project.cjs').filter(([, ,ids])=>ids.includes(id));
  const scenario='dependency-dialog.spec.js / highlight shows the security group beside the exact selected database placement';
  const verified=assertions=>{
    const evidence={test:scenario,actions:{[id]:100},assertions};
    return controlOutcomes([{id}],[evidence],{},rules)[0].verified;
  };
  const actual=captureSteps({steps:highlightSteps()});
  assert.equal(verified(actual),true);
  for(const item of actual){
    assert.equal(verified(actual.filter(step=>step!==item)),false,item.text);
    assert.equal(verified(actual.map(step=>step===item?{...step,after:90}:step)),false,item.text);
  }
  const wrong=actual.map(step=>({...step,text:step.text.replace('East application access','West application access')}));
  assert.equal(verified(wrong),false);
});

const compliance='dashboard-report-controls.spec.js / compliance summary, docs and each resource jump navigate to the displayed finding';
const complianceRules=require('../support/control-outcomes-dashboards.cjs').filter(([name])=>name===compliance);
const complianceSteps=[
  'Compliance summary is visible','Finding documentation matches its link',
  'Mapped VPC matches the jump button','Mapped VPC matches the resource link',
  'Mapped VPC matches the action plan','Compliance view selected: action',
  'Compliance view selected: table','Compliance tier closes','Compliance tier reopens'
];

function shiftedAssertions(){
  const file=resolve('tests/support/compliance-navigation.cjs');
  const steps=complianceSteps.map((title,index)=>({
    category:'test.step',title,steps:[{category:'expect',startTime:new Date(110+index),
      duration:1,location:{file,line:900+index}}]
  }));
  return captureSteps({steps});
}

// Covers: tests/support/control-outcomes-dashboards.cjs tests/support/compliance-navigation.cjs
test('all eight Compliance controls need their own post-action steps even with shifted helper locations',()=>{
  const actions=Object.fromEntries(complianceRules.flatMap(([, ,controls])=>controls.map(id=>[id,100])));
  assert.deepEqual(Object.keys(actions).sort(),[
    '#compToggleSummary','compliance/a.fr-docs','compliance/button.comp-jump-btn',
    'compliance/button.comp-res-link','compliance/button.comp-tier-header',
    'compliance/button.rc-jump','compliance/view/action','compliance/view/table'
  ].sort());
  const verified=assertions=>controlOutcomes([],[
    {test:compliance,actions,assertions}
  ],{},complianceRules).every(result=>result.verified);
  const all=shiftedAssertions();
  assert.equal(verified(all),true);
  for(const required of all){
    assert.equal(verified(all.filter(item=>item!==required)),false);
    assert.equal(verified(all.map(item=>item===required?{...item,after:90}:item)),false);
    assert.equal(verified(all.map(item=>item===required?{...item,parents:['different control']}:item)),false);
  }
});
