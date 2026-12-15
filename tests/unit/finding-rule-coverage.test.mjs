import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import network from '../support/rule-truth-network.cjs';
import identity from '../support/rule-truth-identity.cjs';
import recovery from '../support/rule-truth-recovery.cjs';

function emittedRules() {
  const recoverySource=readFileSync(new URL('../../src/modules/recovery-rules.js',import.meta.url),'utf8');
  const ids=new Set([...recoverySource.matchAll(/\bresult\('([\w-]+)'/g)].map(m=>'BUDR-'+m[1]));
  for(const file of ['compliance-engine','iam-engine','budr-engine']){
    const source=readFileSync(new URL('../../src/modules/'+file+'.js',import.meta.url),'utf8');
    for(const match of source.matchAll(/(?:\bcontrol\s*:\s*|missingFlowLogFindings\(ctx,\s*)['"]([^'"]+)['"]/g)){
      if(match[1]==='BUDR-TIER-'){
        for(const field of source.matchAll(/field\s*:\s*'(R[A-Z]+)'/g))ids.add(match[1]+field[1]);
      }else if(match[1]!=='BUDR-')ids.add(match[1]);
    }
  }
  return [...ids].sort();
}

test('every emitted finding rule has an independently labelled pass, fail and unknown',()=>{
  const cases=[...network,...identity,...recovery], covered=new Map();
  for(const fixture of cases)for(const {control,status} of fixture.expected){
    if(!covered.has(control))covered.set(control,new Set());
    covered.get(control).add(status);
  }
  const ids=emittedRules();
  assert.deepEqual([...covered.keys()].sort(),ids,'fixture catalog must equal the emitted control IDs');
  const missing=ids.flatMap(id=>['PASS','FAIL','UNKNOWN'].filter(s=>!covered.get(id).has(s)).map(s=>id+' '+s));
  assert.deepEqual(missing,[]);
});
