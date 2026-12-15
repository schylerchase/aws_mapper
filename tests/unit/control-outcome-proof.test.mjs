import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {controlOutcomes}=createRequire(import.meta.url)('../support/control-outcome-proof.cjs');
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
