import assert from 'node:assert/strict';
import {test} from 'node:test';
import {runComplianceChecks,runGovernanceChecks,invalidateComplianceCache} from '../../src/modules/compliance-engine.js';
import {capturePostureSource,getFlowLogPosture,getVpcFlowLogStates} from '../../src/modules/posture-evidence.js';
import * as budr from '../../src/modules/budr-engine.js';

globalThis.window={_classificationData:[],runClassificationEngine(){}};
globalThis.document={getElementById:()=>null};
globalThis.runBUDRChecks=budr.runBUDRChecks;

const scopes=['east','west','denied'].map((key,i)=>({_accountId:'11111111111'+i,_region:i===1?'us-west-2':'us-east-1'}));
const source=(scope,counts)=>({accountId:scope._accountId,region:scope._region,counts});
function scopedRows(make){return scopes.map((scope,i)=>({...scope,...make(i)}))}
const controls=(rows,ids)=>rows.filter(f=>ids.includes(f.control)).map(f=>[f.control,f.resource,f._accountId]).sort();

test('governance failures require explicit evidence in the account and region being assessed',()=>{
  const vpcs=scopedRows(i=>({VpcId:'vpc-'+i}));
  const ctx={vpcs,flowLogs:[{...scopes[0],ResourceId:'vpc-0',FlowLogStatus:'ACTIVE',DeliverLogsStatus:'SUCCESS'}],
    _postureSources:scopes.map((s,i)=>source(s,i===2?{}:{flowLogs:i===0?1:0,securityHubStds:i===0?1:0})),
    configRecorders:scopedRows(i=>({name:'recorder',recordingGroup:i===2?{}:{allSupported:i===0}})),
    ecrRepos:scopedRows(i=>({repositoryName:'repo-'+i,imageTagMutability:['IMMUTABLE','MUTABLE'][i],
      imageScanningConfiguration:i===2?{}:{scanOnPush:i===0}})),
    secrets:scopedRows(i=>({Name:'secret-'+i,RotationEnabled:[true,false][i]})),
    guarddutyDetectors:scopedRows(i=>({DetectorId:'detector-'+i,Status:['ENABLED','DISABLED'][i]})),
    kmsKeys:scopedRows(i=>({KeyId:'key-'+i,KeyManager:'CUSTOMER',KeyState:'Enabled',KeyRotationEnabled:[true,false][i]}))};
  const failing=scopes[1]._accountId;
  const expected=[['CIS-2.7','vpc-1'],['GOV-SH1',''],['GOV-CFG1','recorder'],['GOV-ECR1','repo-1'],
    ['GOV-ECR2','repo-1'],['GOV-SEC1','secret-1'],['GOV-GD1','detector-1'],['GOV-KMS1','key-1']];
  assert.deepEqual(controls(runGovernanceChecks(ctx),expected.map(e=>e[0])),expected.map(([c,id])=>[c,id,failing]).sort());
  assert.deepEqual([...getVpcFlowLogStates(ctx).values()],['PASS','FAIL','UNKNOWN']);
  assert.deepEqual(vpcs.map(v=>getFlowLogPosture(ctx,[v]).status),['PASS','FAIL','UNKNOWN']);
});

test('scoped alarm evidence counts metric and composite alarms and rejects malformed arrays',()=>{
  const count=data=>capturePostureSource('fixture','us-east-1',id=>id==='in_cwalarms'?data:null).counts.cwAlarms;
  assert.equal(count({MetricAlarms:[],CompositeAlarms:[{StateValue:'ALARM'}]}),1);
  assert.equal(count({CompositeAlarms:[{StateValue:'OK'}]}),1);
  assert.equal(count({MetricAlarms:[],CompositeAlarms:[]}),0);
  assert.equal(count({MetricAlarms:[],CompositeAlarms:{}}),undefined);
});

test('successful empty presence checks fail only in their source, not in a failed neighbor',()=>{
  const present={guarddutyDetectors:1,configRecorders:1,accessAnalyzers:1};
  const empty={guarddutyDetectors:0,configRecorders:0,accessAnalyzers:0};
  const ctx={guarddutyDetectors:[{...scopes[0],DetectorId:'gd',Status:'ENABLED'}],
    configRecorders:[{...scopes[0],name:'cfg',recordingGroup:{allSupported:true}}],
    accessAnalyzers:[{...scopes[0],status:'ACTIVE'}],
    _postureSources:scopes.map((s,i)=>source(s,[present,empty,{}][i]))};
  const ids=['GOV-AA1','GOV-CFG1','GOV-GD1'];
  assert.deepEqual(controls(runGovernanceChecks(ctx),ids),ids.map(c=>[c,'',scopes[1]._accountId]));
  delete ctx.accessAnalyzers[0].status;
  assert.deepEqual(controls(runGovernanceChecks(ctx),ids),ids.map(c=>[c,'',scopes[1]._accountId]));
});

test('flow log control mirrors agree for failed delivery, absent exports and successful empty collections',()=>{
  const vpcs=scopes.map((s,i)=>({...s,VpcId:'vpc-'+i,FlowLogs:i===2?[]:undefined}));
  const ctx={vpcs,flowLogs:[{...scopes[0],ResourceId:'vpc-0',FlowLogStatus:'ACTIVE',DeliverLogsStatus:'FAILED'}],
    _postureSources:scopes.map((s,i)=>source(s,i===2?{}:{flowLogs:i===0?1:0}))};
  invalidateComplianceCache();
  const ids=['CIS-2.7','CKV_AWS_126','SOC2-CC7.2','PCI-10.2.1'];
  assert.deepEqual(controls(runComplianceChecks(ctx),ids),ids.flatMap(c=>[0,1].map(i=>[c,'vpc-'+i,scopes[i]._accountId])).sort());
  ctx.flowLogs[0].FlowLogStatus=null;ctx.flowLogs[0].DeliverLogsStatus=null;
  assert.equal(getVpcFlowLogStates(ctx).get(vpcs[0]),'UNKNOWN');
});

function backupContext(snapshotsKnown,wafKnown,acls=[]){
  const scope=scopes[0], inst={...scope,InstanceId:'i-fixture',BlockDeviceMappings:[{Ebs:{VolumeId:'vol-fixture'}}]};
  return {instances:[inst],volumes:[{...scope,VolumeId:'vol-fixture',State:'in-use'}],snapshots:[],snapByVol:{},
    albs:[{...scope,LoadBalancerArn:'arn:aws:elasticloadbalancing:us-east-1:111111111110:loadbalancer/app/fixture/1',
      Type:'application',LoadBalancerName:'fixture',Scheme:'internet-facing'}],wafAcls:acls,
    _postureSources:[source(scope,{...(snapshotsKnown?{snapshots:0}:{}),...(wafKnown?{wafAcls:acls.length}:{})})]};
}
test('a failed snapshot collection never becomes an EBS backup failure or an unrecoverable estimate',()=>{
  const ids=['BUDR-BAK-2','BUDR-BAK-5','BUDR-DR-2','ARCH-S2','SOC2-A1.3'];
  for (const [known,tier] of [[false,'unknown'],[true,'at_risk']]){
    const ctx=backupContext(known,false);
    invalidateComplianceCache();const rows=runComplianceChecks(ctx);
    assert.deepEqual(rows.filter(f=>ids.includes(f.control)).map(f=>f.control).sort(),known?[...ids].sort():[]);
    const a=budr.budrAssessments.find(a=>a.id==='i-fixture');
    assert.equal(a.profile.tier,tier);
    assert.equal(a.signals.Snapshots,known?false:null);
    if(!known){assert.equal(a.profile.rpo,'Unknown');assert.equal(a.compliance.status,'unknown');assert.ok(!rows.some(f=>f.resource===a.id&&f.control.startsWith('BUDR-TIER-')));}
  }
});

test('WAF association failures need complete regional ACL and association evidence',()=>{
  const fixtures=[[false,[],false],[true,[],true],[true,[{Name:'summary'}],false],[true,[{Name:'enriched',ResourceArns:[]}],true]];
  for(const [known,acls,fail] of fixtures){
    const ctx=backupContext(false,known,acls);
    invalidateComplianceCache();const rows=runComplianceChecks(ctx);
    for(const id of ['WAF-3','PCI-6.4.1'])assert.equal(rows.some(f=>f.control===id),fail,id);
    assert.equal(rows.some(f=>f.control==='WAF-1'),false);
  }
});


test('bucket and instance enrichments only implicate the resources with explicit failed settings',()=>{
  const ctx={s3bk:[
    {Name:'enabled',Versioning:{Status:'Enabled'},LoggingConfiguration:{LoggingEnabled:{TargetBucket:'logs'}}},
    {Name:'disabled',Versioning:{Status:'Suspended'},LoggingConfiguration:{}},
    {Name:'uncollected'},{Name:'unavailable',Versioning:null,LoggingConfiguration:null}
  ],instances:[{InstanceId:'hardened',MetadataOptions:{HttpTokens:'required'}},
    {InstanceId:'optional',MetadataOptions:{HttpTokens:'optional'}},{InstanceId:'uncollected'}]};
  invalidateComplianceCache();const rows=runComplianceChecks(ctx);
  for(const control of ['CKV_AWS_18','CKV_AWS_21','BUDR-S3-1'])
    assert.deepEqual(rows.filter(f=>f.control===control).map(f=>f.resource),['disabled'],control);
  assert.deepEqual(rows.filter(f=>f.control==='CKV_AWS_79').map(f=>f.resource),['optional']);
  assert.equal(budr.budrAssessments.find(a=>a.id==='uncollected'&&a.type==='S3').profile.tier,'unknown');
});

test('a VPC without collected ACLs and route tables never gets a default-only finding',()=>{
  const vpc={...scopes[2],VpcId:'vpc-isolated'};
  const subnets=['a','b'].map((suffix,i)=>({...scopes[2],SubnetId:'sub-'+suffix,VpcId:vpc.VpcId,AvailabilityZone:'us-east-1'+suffix,Tags:[{Key:'Name',Value:'test '+i}]}));
  const ctx={vpcs:[vpc],subnets,nacls:[],rts:[],_postureSources:[source(scopes[2],{})]};
  const ids=['SOC2-CC6.6','SOC2-PI1.1'];
  const findings=()=>{invalidateComplianceCache();return runComplianceChecks(ctx)};
  assert.deepEqual(findings(),[]);
  ctx._postureSources=[source(scopes[2],{nacls:0,rts:0})];
  assert.deepEqual(findings().filter(f=>ids.includes(f.control)),[]);
  ctx.nacls=[{VpcId:vpc.VpcId}];ctx.rts=[{VpcId:vpc.VpcId}];
  ctx._postureSources=[source(scopes[2],{nacls:1,rts:1})];
  assert.deepEqual(findings().filter(f=>ids.includes(f.control)),[]);
  ctx.nacls[0].IsDefault=true;ctx.rts[0].Associations=[{Main:true}];
  assert.deepEqual(findings().filter(f=>ids.includes(f.control)).map(f=>f.control).sort(),ids);
  ctx.nacls.push({VpcId:vpc.VpcId,IsDefault:false});ctx.rts.push({VpcId:vpc.VpcId,Associations:[]});
  assert.deepEqual(findings().filter(f=>ids.includes(f.control)),[]);
});

test('a shared security-group ID retains only the failed ports for each account',()=>{
  const groups=scopes.slice(0,2).map((scope,i)=>{
    const port=[22,3389][i];
    return {...scope,GroupId:'sg-shared',IpPermissions:[{IpProtocol:'tcp',FromPort:port,ToPort:port,
      IpRanges:[{CidrIp:'0.0.0.0/0'}]}]};
  });
  const ctx={sgs:groups,_postureSources:groups.map(g=>source(g,{sgs:1}))};
  invalidateComplianceCache();
  const findings=runComplianceChecks(ctx).filter(f=>f.control==='SOC2-CC6.1');
  const actual=findings.map(f=>[f._accountId,/port (\d+)/.exec(f.message)?.[1]]);
  assert.deepEqual(actual,[[scopes[0]._accountId,'22'],[scopes[1]._accountId,'3389']]);
});

test('same short resource ID does not transfer backup or recovery-target findings to an unknown account',()=>{
  const [empty,denied]=scopes, id='i-shared';
  const instances=[empty,denied].map((s,i)=>({...s,InstanceId:id,VpcId:'vpc-owner-'+i,BlockDeviceMappings:[{Ebs:{VolumeId:'vol-shared'}}]}));
  const ctx={instances,vpcs:[empty,denied].map((s,i)=>({...s,VpcId:'vpc-owner-'+i})),
    _postureSources:[source(empty,{snapshots:0}),source(denied,{})],snapByVol:{}};
  const rows=budr.runBUDRChecks(ctx).filter(f=>f.resource===id);
  assert.ok(rows.some(f=>f.control==='BUDR-BAK-2'));
  assert.ok(rows.some(f=>f.control==='BUDR-TIER-RPO'));
  assert.ok(rows.every(f=>f._accountId===empty._accountId && f._region===empty._region && f._vpcId==='vpc-owner-0'));
  assert.deepEqual(budr.budrAssessments.map(a=>[a.account,a.profile.tier]),[[empty._accountId,'at_risk'],[denied._accountId,'unknown']]);
});
