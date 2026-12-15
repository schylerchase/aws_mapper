import test from 'node:test';
import assert from 'node:assert/strict';
import {recoveryInventory} from '../../src/modules/recovery-rules.js';
import {buildVpcIndex} from '../../src/modules/inventory-accuracy.js';

globalThis.window={};
globalThis.localStorage={getItem:()=>null};
const budr=await import('../../src/modules/budr-engine.js');
const governance=await import('../../src/modules/governance.js');

test('manual recovery times are evaluated independently and reset',()=>{
  const ctx={rdsInstances:[{DBInstanceIdentifier:'db',MultiAZ:true,BackupRetentionPeriod:7}]};
  for(const [tier,hours] of [['critical',4],['high',8],['medium',12],['low',24]]){
    governance.setClassificationOverrides({db:tier});
    for(const [rto,status] of [[hours+' hours','PASS'],[hours*60+1+' min','FAIL'],['later','UNKNOWN']]){
      budr.setBudrOverrides({db:{rto,rpo:'2 weeks'}});
      budr.runBUDRChecks(ctx);
      assert.equal(budr.budrAssessments[0].classTier,tier);
      const rules=budr.assessRecoveryRules(ctx);
      const result=id=>rules.find(r=>r.control==='BUDR-TIER-'+id).status;
      assert.equal(result('RTO'),status);
      assert.equal(result('RPO'),'FAIL');
    }
  }
  governance.setClassificationOverrides({});
  budr.resetBUDROverride(budr.budrAssessments[0].overrideKey);
  assert.equal(budr.budrAssessments[0].compliance.status,'pass');
});

test('replication group membership alone cannot prove automatic failover',()=>{
  const cache=recoveryInventory.find(r=>r[1]==='ElastiCache')[3];
  for(const [AutomaticFailover,status] of [[undefined,'UNKNOWN'],['disabled','FAIL'],['enabled','PASS']]){
    const row=cache({Engine:'redis',NumCacheNodes:1,ReplicationGroupId:'group',AutomaticFailover});
    assert.equal(row.rules[0].status,status);
  }
});

test('unknown IAM evidence stays distinct from explicit absence',()=>{
  const [missing,empty]=governance.prepareIAMReviewData({users:[
    {UserName:'unknown'},{UserName:'empty',MFADevices:[],LoginProfile:null,AccessKeys:[]}
  ]});
  const fields=r=>[r.hasMFA,r.hasConsole,r.activeKeys];
  assert.deepEqual(fields(missing),[null,null,null]);
  assert.deepEqual(fields(empty),[false,false,0]);
});

test('VPC placement is independent of import order',()=>{
  const rows=['east','west'].map(_region=>({_region,SubnetId:'shared',VpcId:'vpc-'+_region}));
  for(const subnets of [rows,[...rows].reverse()]){
    const index=buildVpcIndex({subnets});
    assert.equal(index.resolve({SubnetId:'shared',_region:'west'}),'vpc-west');
    assert.equal(index.resolve({SubnetId:'shared'}),'');
  }
});
