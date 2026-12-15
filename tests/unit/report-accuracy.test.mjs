import test from 'node:test';
import assert from 'node:assert/strict';
import {recoveryInventory} from '../../src/modules/recovery-rules.js';
import {getPostureRows} from '../../src/modules/security-posture.js';
import {_fmtMin,_BUDR_EST_MINUTES as minutes, _BUDR_RTO_RPO as profiles} from '../../src/modules/budr-engine.js';
import {reportCount} from '../../src/modules/map-counts.js';
import {enrichInventory} from '../../src/modules/inventory-accuracy.js';
import {resourceOverrideKey} from '../../src/modules/utils.js';

const evaluate = type => recoveryInventory.find(row => row[1] === type)[3];

test('cache failover cannot substitute for snapshot retention', () => {
  for (const [retention,tier] of [[0,'at_risk'],[undefined,'unknown'],[7,'protected']]) {
    const result=evaluate('ElastiCache')({Engine:'redis',AutomaticFailover:'enabled',SnapshotRetentionLimit:retention});
    assert.equal(result.rules[0].status,'PASS');
    assert.equal(profiles[result.profile].tier,tier);
  }
});

test('Aurora engine name cannot establish failover or point-in-time restore', () => {
  const db={Engine:'aurora-postgresql',BackupRetentionPeriod:7,ReadReplicaDBInstanceIdentifiers:[]};
  assert.equal(evaluate('RDS')({...db,MultiAZ:false}).profile,'rds_single_backup');
  assert.equal(evaluate('RDS')(db).profile,'unknown');
  assert.notEqual(evaluate('RDS')({...db,MultiAZ:true}).profile,'rds_aurora');
});

test('a partial EBS mapping cannot prove complete backup or encryption coverage', () => {
  const inst={BlockDeviceMappings:[{Ebs:{VolumeId:'vol-a'}},{Ebs:{}}]};
  const ctx={snapshots:[{VolumeId:'vol-a',State:'completed',StartTime:new Date().toISOString()}],
    volumes:[{VolumeId:'vol-a',Encrypted:true}]};
  const result=evaluate('EC2')(inst,ctx);
  assert.equal(result.profile,'unknown');
  assert.equal(result.signals.Encrypted,null);
  assert.equal(result.signals.SnapAgeMinutes,null);
  assert.equal(evaluate('EC2')(inst,{snapshots:[]}).signals.Snapshots,false);
});

test('ECS requires both configured and observed redundancy', () => {
  for (const [desiredCount,runningCount,status,tier] of [
    [2,0,'FAIL','at_risk'],[2,1,'FAIL','partial'],[2,2,'PASS','protected'],
    [2,undefined,'UNKNOWN','unknown'],[0,0,'N/A','unknown'],[1,2,'FAIL','partial']
  ]) {
    const result=evaluate('ECS')({desiredCount,runningCount});
    assert.equal(result.rules[0].status,status);
    assert.equal(profiles[result.profile].tier,tier);
  }
});

test('Auto Scaling cannot stand in for EBS recovery evidence', () => {
  const instance={Tags:[{Key:'aws:autoscaling:groupName',Value:'group'}],
    BlockDeviceMappings:[{Ebs:{VolumeId:'vol-a'}},{Ebs:{VolumeId:'vol-b'}}]};
  for (const [snapshots,tier] of [[undefined,'unknown'],[[],'at_risk'],
    [[{VolumeId:'vol-a',State:'completed'}],'at_risk']]) {
    assert.equal(profiles[evaluate('EC2')(instance,{snapshots}).profile].tier,tier);
  }
});

test('Security Hub distinguishes readiness from presence', () => {
  for (const [state,expected] of [['READY','PASS'],['INCOMPLETE','PARTIAL'],
    ['PENDING','UNKNOWN'],['DELETING','UNKNOWN'],[undefined,'UNKNOWN']]) {
    const ctx={securityHubStds:[{StandardsStatus:state}]};
    assert.equal(getPostureRows(ctx,'all',rows=>rows).find(r=>r.key==='securityHubStds').status,expected);
  }
});

test('hour, day and minute labels agree with the recovery calculations', () => {
  for (const [key,profile] of Object.entries(profiles)) for (const field of ['rto','rpo']) {
    const match=/^~(\d+) (min|hr|days)\b/.exec(profile[field]);
    if (match) assert.equal(minutes[key][field],Number(match[1])*{min:1,hr:60,days:1440}[match[2]],key+' '+field);
  }
});

test('counts retain source coverage and selected account', () => {
  const a={accountId:'a',counts:{instances:1}};
  const b={accountId:'b',counts:{},collectionIssues:{in_ec2:'ERROR'}};
  const ctx={_postureSources:[a,b]};
  assert.equal(reportCount(ctx,'instances',[{}]),'1 (partial)');
  assert.equal(reportCount(ctx,'instances',[{}],'a'),1);
  assert.equal(reportCount(ctx,'instances',[],'b'),'Unknown');
  ctx._postureSources=[{accountId:'b',counts:{instances:0}}];
  assert.equal(reportCount(ctx,'instances',[],'b'),0);
});

test('snapshot freshness uses elapsed time before rounding', t=>{
  const now=Date.UTC(2026,11,15);
  t.mock.method(Date,'now',()=>now);
  const instance={BlockDeviceMappings:[{Ebs:{VolumeId:'vol-a'}}]};
  for(const [elapsed,expected] of [[7*864e5,'PASS'],[7*864e5+1,'FAIL'],[-1,'UNKNOWN']]){
    const snapshots=[{VolumeId:'vol-a',State:'completed',StartTime:new Date(now-elapsed).toISOString()}];
    const result=evaluate('EC2')(instance,{snapshots});
    assert.equal(result.rules.find(r=>r.control==='BUDR-AGE-1').status,expected);
  }
});

test('resource identities, duplicate rules and non-evaluated controls stay separate',()=>{
  const rows=[['a','east','RDS'],['b','east','RDS'],['a','west','RDS'],['a','east','Lambda']]
    .map(([_accountId,_region,type])=>({_accountId,_region,type,id:'shared'}));
  const key=resourceOverrideKey(rows[0],'RDS','shared');
  const rules=['PASS','PASS','FAIL','UNKNOWN','N/A'].map(status=>
    ({inventoryKey:key,framework:'TEST',control:'control-'+status,status}));
  enrichInventory(rows,[{...rows[0],tier:'critical'}],[{...rows[3],profile:{tier:'protected'}}],rules);
  assert.deepEqual(rows.map(r=>[r.compliancePass,r.complianceFail]),[[1,1],[0,0],[0,0],[0,0]]);
  assert.deepEqual(rows.map(r=>r.classificationTier),['critical',null,null,null]);
  assert.deepEqual(rows.map(r=>r.budrTier),[null,null,null,'protected']);
});

test('sub-minute recovery estimates stay nonzero',()=>{
  assert.equal(_fmtMin(0.1),'6 sec');
  assert.equal(_fmtMin(0.5),'30 sec');
});
