import {test} from 'node:test';
import assert from 'node:assert/strict';
import {subnetCapacityView} from '../../src/modules/subnet-capacity.js';
import {_budrTierCompliance,_BUDR_EST_MINUTES,_TIER_TARGETS} from '../../src/modules/budr-engine.js';
import {inventorySize,zoneInventory} from '../../src/modules/inventory-accuracy.js';
globalThis.localStorage={getItem:()=>null};
const {buildComplianceView,estimateTotalEffort}=await import('../../src/modules/compliance-view.js');

test('severity score, filtered counts and resource groups reconcile',()=>{
  const points={CRITICAL:0,HIGH:50,MEDIUM:80,LOW:95};
  const sum=values=>Object.values(values).reduce((a,b)=>a+b,0);
  for(let n=0;n<625;n++){
    const findings=Object.keys(points).flatMap((severity,i)=>
      Array.from({length:Math.floor(n/5**i)%5},(_,j)=>({severity,resource:'r'+j,control:'k'+i})));
    const v=buildComplianceView({findings,severity:'HIGH'});
    const total=findings.length,selected=findings.filter(f=>f.severity==='HIGH').length;
    const expected=total?Math.round(findings.reduce((a,f)=>a+points[f.severity],0)/total):null;
    assert.equal(v.score.score,expected,'severity mix '+n);
    for(const counts of [v.sevCounts,v.tierCounts])assert.equal(sum(counts),total);
    for(const counts of [v.filteredTierCounts,v.filteredSevCounts])assert.equal(sum(counts),selected);
    for(const groups of [v.tiers,v.sevGroups])
      assert.equal(Object.values(groups).flat().reduce((a,g)=>a+g.findings.length,0),selected);
  }
});

test('effort switches units at one hour and one work day',()=>{
  for(const [low,med,high,label] of [[0,0,0,'~0 min'],[11,0,0,'~55 min'],[12,0,0,'~1 hr'],
    [0,2,0,'~3 hrs'],[6,5,0,'~1 day'],[0,0,2,'~2 days']]){
    const findings=['low','med','high'].flatMap((effort,i)=>Array([low,med,high][i]).fill({effort}));
    assert.equal(estimateTotalEffort([{findings}]),label);
  }
});

test('every recovery estimate is compared with both target limits',()=>{
  for(const [profile,m] of Object.entries(_BUDR_EST_MINUTES)){
    for(const [tier,target] of Object.entries(_TIER_TARGETS)){
      const fields=['rpo','rto'].filter(k=>m[k]>target[k]);
      const result=_budrTierCompliance(profile,tier);
      assert.deepEqual(result.issues.map(i=>i.field),fields.map(k=>k.toUpperCase()));
      assert.equal(result.status,m.rpo===Infinity?'fail':fields.length?'warn':'pass');
    }
  }
});

test('standard IPv4 subnet availability and utilization agree at every count',()=>{
  for(let prefix=16;prefix<=28;prefix++){
    const usable=2**(32-prefix)-5;
    for(let free=0;free<=usable;free++){
      const {summary,html}=subnetCapacityView({CidrBlock:'10.0.0.0/'+prefix,AvailableIpAddressCount:free});
      assert.equal(summary,free+'/'+usable+' IPv4 available');
      const pct=Number(/width:([\d.]+)%/.exec(html)[1]);
      assert.ok(Math.abs(pct-(100-100*free/usable))<1e-9);
    }
  }
});

test('missing rule lists and DNS data are distinct from explicit zeros',()=>{
  assert.equal(inventorySize([]),0);
  assert.equal(inventorySize(undefined),'Unknown');
  assert.equal(zoneInventory({},{Id:'Z'}).visibility,'Unknown');
  const z={Id:'/hostedzone/Z',ResourceRecordSetCount:4,Config:{PrivateZone:false}};
  assert.deepEqual(zoneInventory({recsByZone:{Z:[{}]}},z),{records:'1 loaded / 4 reported',visibility:'public'});
});
