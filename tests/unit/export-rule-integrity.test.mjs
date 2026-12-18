import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCloudFormation, _cfnSGRule, _cfnSGRuleProps } from '../../src/exports/exports-iac.js';

test('default ingress rules omit absent ports and descriptions and retain external owners only when applicable',()=>{
  assert.deepEqual(_cfnSGRule({UserIdGroupPairs:[{GroupId:'sg-peer'}]}),
    [{IpProtocol:'-1',SourceSecurityGroupId:'sg-peer'}]);
  const pair={GroupId:'sg-peer',UserId:'222222222222'};
  const rule={UserIdGroupPairs:[pair]};
  assert.deepEqual(_cfnSGRuleProps(rule),[{SourceSecurityGroupId:'sg-peer',SourceSecurityGroupOwnerId:pair.UserId}]);
  assert.deepEqual(_cfnSGRuleProps(rule,'Egress'),[{DestinationSecurityGroupId:'sg-peer'}]);
  assert.deepEqual(_cfnSGRuleProps(rule,'Ingress',()=>({Ref:'Peer'})),[{SourceSecurityGroupId:{Ref:'Peer'}}]);
  assert.throws(()=>_cfnSGRuleProps({IpRanges:[{}]}),{message:'Incomplete security group rule for CidrIp.'});
});

const tcp={IpProtocol:'tcp',FromPort:443,ToPort:443};
const ingress={
  ...tcp, IpRanges:[{CidrIp:'192.0.2.0/24',Description:'North'},{CidrIp:'198.51.100.0/24'}],
  Ipv6Ranges:[{CidrIpv6:'2001:db8::/64'}],UserIdGroupPairs:[{GroupId:'sg-one'},{GroupId:'sg-two'}]
};
const expected=[
  {...tcp,CidrIp:'192.0.2.0/24',Description:'North'}, {...tcp,CidrIp:'198.51.100.0/24'},
  {...tcp,CidrIpv6:'2001:db8::/64'}, {...tcp,SourceSecurityGroupId:'sg-one'},
  {...tcp,SourceSecurityGroupId:'sg-two'}
];

function securityGroup(name,permissions=[],egress=[]){
  return {VpcId:'vpc-demo',GroupId:'sg-'+name,Tags:[{Key:'Name',Value:name}],Description:name,
    IpPermissions:permissions,IpPermissionsEgress:egress};
}
function stack(sgs,format='json'){
  const vpcs=[{VpcId:'vpc-demo',CidrBlock:'10.1.0.0/16'}];
  return generateCloudFormation({vpcs,sgs},{format}).code;
}

// Covers: src/exports/exports-iac.js
test('CloudFormation exports every IPv4, IPv6, group and prefix target in the correct direction',()=>{
  const sgs=[securityGroup('Web',[ingress,{IpProtocol:'-1',PrefixListIds:[{PrefixListId:'pl-source'}]}],[
    {IpProtocol:'udp',FromPort:0,ToPort:53,PrefixListIds:[{PrefixListId:'pl-target'}],UserIdGroupPairs:[{GroupId:'sg-ext'}]}
  ])];
  const group=JSON.parse(stack(sgs)).Resources.Web.Properties;
  assert.deepEqual(group.SecurityGroupIngress,[...expected,{IpProtocol:'-1',SourcePrefixListId:'pl-source'}]);
  assert.deepEqual(group.SecurityGroupEgress,[
    {IpProtocol:'udp',FromPort:0,ToPort:53,DestinationPrefixListId:'pl-target'},
    {IpProtocol:'udp',FromPort:0,ToPort:53,DestinationSecurityGroupId:'sg-ext'}
  ]);
  const yaml=stack(sgs,'yaml');
  for(const target of ['198.51.100.0/24','2001:db8::/64','sg-one','sg-two','pl-target','pl-source']){
    assert.equal(yaml.split(target).length,2,target);
  }
});

// Covers: src/exports/exports-iac.js
test('standalone cyclic groups keep separate inbound sources and outbound destinations',()=>{
  const links=(...groups)=>({...tcp,UserIdGroupPairs:groups.map(name=>({GroupId:'sg-'+name}))});
  const sgs=[securityGroup('Web',[ingress],[links('Peer','Other')]),
    securityGroup('Peer',[links('Web')]),securityGroup('Other')];
  const {Resources}=JSON.parse(stack(sgs));
  const rules=Object.values(Resources).filter(r=>r.Properties.GroupId?.Ref==='Web');
  const incoming=rules.filter(r=>r.Type==='AWS::EC2::SecurityGroupIngress');
  const routes=rules.filter(r=>r.Type==='AWS::EC2::SecurityGroupEgress').map(r=>r.Properties);
  assert.deepEqual(incoming.map(r=>r.Properties),expected.map(r=>({...r,GroupId:{Ref:'Web'}})));
  assert.deepEqual(routes.map(r=>r.DestinationSecurityGroupId),[{Ref:'Peer'},{Ref:'Other'}]);
  assert.ok(routes.every(r=>!('SourceSecurityGroupId' in r)));
  assert.equal(Resources.Web.Properties.SecurityGroupIngress,undefined);
});

// Covers: src/exports/exports-iac.js
test('a group referencing itself uses a standalone rule and unresolved peers stay external',()=>{
  const rule={...tcp,UserIdGroupPairs:[{GroupId:'sg-Web'},{GroupId:'sg-elsewhere'}]};
  const {Resources}=JSON.parse(stack([securityGroup('Web',[rule])]));
  const rules=Object.values(Resources).filter(r=>r.Type==='AWS::EC2::SecurityGroupIngress');
  assert.deepEqual(rules.map(r=>r.Properties.SourceSecurityGroupId),[{Ref:'Web'},'sg-elsewhere']);
});

// Covers: src/exports/exports-iac.js
test('an incomplete permission cannot silently drop a source or leak into a later template',()=>{
  assert.throws(()=>stack([securityGroup('Bad',[tcp])]),/no source or destination/);
  const partial={...ingress,UserIdGroupPairs:[{}]};
  assert.throws(()=>stack([securityGroup('Bad',[partial])]),/Incomplete security group rule/);
  const rule={...tcp,UserIdGroupPairs:[{GroupId:'sg-External',UserId:'222222222222'}]};
  const local={...securityGroup('Web',[rule]),OwnerId:'111111111111'};
  const {Resources}=JSON.parse(stack([local,securityGroup('External')]));
  assert.deepEqual(Resources.Web.Properties.SecurityGroupIngress,[
    {...tcp,SourceSecurityGroupId:'sg-External',SourceSecurityGroupOwnerId:'222222222222'}
  ]);
  assert.equal(Resources.Bad,undefined);
});

// Covers: src/modules/report-html.js
test('initial recovery table sorts Hot first within each tier while keeping risk first',async()=>{
  Object.assign(globalThis,{window:globalThis,localStorage:{getItem:()=>null},_loadedContexts:[],_rlCtx:{},
    document:{getElementById:()=>null,querySelectorAll:()=>[]}});
  const {_rptBUDRAssessmentTable}=await import('../../src/modules/report-html.js');
  const rows=['protected-hot','unknown-cold','risk-cold','risk-warm','risk-pilot','risk-hot'].map(id=>({
    type:'EC2',id,name:id,profile:{tier:id.startsWith('risk')?'at_risk':id.split('-')[0],strategy:id.split('-')[1]}
  }));
  const html=_rptBUDRAssessmentTable(rows);
  const order=Array.from(html.matchAll(/<td>((?:risk|protected|unknown)-[a-z]+)<\/td>/g),match=>match[1]);
  assert.deepEqual(order,['risk-hot','risk-warm','risk-pilot','risk-cold','protected-hot','unknown-cold']);
});
