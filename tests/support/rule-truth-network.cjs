// Deliberately labelled expectations. The expected table is independent of the evaluator.
const ids = {
  v:'vpc-net-a', v2:'vpc-net-b', a:'subnet-net-a', b:'subnet-net-b', c:'subnet-net-c',
  d:'sg-default', g:'sg-app', acl:'acl-net', rt:'rtb-net', peer:'pcx-net', i:'i-net',
  db:'db-net', vol:'vol-net', bucket:'synthetic-net-bucket', cache:'cache-net', rs:'warehouse-net',
  fn:'fn-net', dist:'dist-net', lb:'lb-net', arn:'arn:aws:elasticloadbalancing:us-east-1:111111111111:loadbalancer/app/net/1',
  waf:'acl-web',ecs:'svc-net'
};
const name = [{Key:'Name',Value:'Synthetic asset'}];
const privateTags = [{Key:'Network',Value:'private'}];
const open = [{IpProtocol:'-1',IpRanges:[{CidrIp:'0.0.0.0/0'}]}];
const local = {DestinationCidrBlock:'10.0.0.0/16',GatewayId:'local',State:'active'};
const internet = {DestinationCidrBlock:'0.0.0.0/0',GatewayId:'igw-net',State:'active'};
const natRoute = {DestinationCidrBlock:'0.0.0.0/0',NatGatewayId:'nat-net-a',State:'active'};
function vpc(VpcId,cidr) { return {VpcId,CidrBlock:cidr,OwnerId:'111111111111'}; }
function subnet(SubnetId,AvailabilityZone,CidrBlock,MapPublicIpOnLaunch,Tags=[]) {
  return {SubnetId,AvailabilityZone,CidrBlock,MapPublicIpOnLaunch,Tags,VpcId:ids.v};
}
function rt(RouteTableId,VpcId,Associations,Routes) { return {RouteTableId,VpcId,Associations,Routes}; }
function netInputs(ok) {
  const peerRoute = {DestinationCidrBlock:ok?'10.4.0.0/16':'0.0.0.0/0',VpcPeeringConnectionId:ids.peer,State:'active'};
  const ac = {NetworkAclId:ids.acl,VpcId:ids.v,IsDefault:!ok,Associations:[],
    Entries:[{Egress:false,RuleAction:ok?'deny':'allow',CidrBlock:'0.0.0.0/0',RuleNumber:100,Protocol:'-1'}]};
  return {
    in_vpcs:{Vpcs:[vpc(ids.v,'10.0.0.0/16'),vpc(ids.v2,'10.4.0.0/16')]},
    in_subnets:{Subnets:[subnet(ids.a,'us-east-1a','10.0.1.0/24',true,ok?[]:privateTags),
      subnet(ids.b,ok?'us-east-1b':'us-east-1a','10.0.2.0/24',false,privateTags),
      subnet(ids.c,'us-east-1a','10.0.3.0/24',true)]},
    in_rts:{RouteTables:[rt(ids.rt,ids.v,[{Main:true},{SubnetId:ids.a}],[local,internet,peerRoute]),
      rt('rtb-private',ids.v,[{SubnetId:ids.b}],ok?[local,natRoute]:[local]),
      rt('rtb-test',ids.v,[{SubnetId:ids.c}],ok?[local,internet]:[local]),
      rt('rtb-remote',ids.v2,[{Main:true}],ok?[local,peerRoute]:[local])]},
    in_nacls:{NetworkAcls:[ac]},in_sgs:{SecurityGroups:[{GroupId:ids.g,GroupName:'app',VpcId:ids.v,
      IpPermissions:ok?[]:open,IpPermissionsEgress:ok?[]:open},{GroupId:ids.d,GroupName:'default',
      VpcId:ids.v,IpPermissions:ok?[]:open,IpPermissionsEgress:[]}]},
    in_nats:{NatGateways:[{NatGatewayId:'nat-net-a',VpcId:ids.v,SubnetId:ids.a},
      ...(ok?[{NatGatewayId:'nat-net-b',VpcId:ids.v,SubnetId:ids.b}]:[])]},
    in_vpces:{VpcEndpoints:ok?[{VpcEndpointId:'vpce-net',VpcId:ids.v,ServiceName:'com.amazonaws.us-east-1.s3',VpcEndpointType:'Gateway'}]:[]},
    in_peer:{VpcPeeringConnections:[{VpcPeeringConnectionId:ids.peer,Status:{Code:'active'},
      RequesterVpcInfo:{VpcId:ids.v},AccepterVpcInfo:{VpcId:ids.v2}}]},
    in_flowlogs:{FlowLogs:ok?[{ResourceId:ids.v,FlowLogStatus:'ACTIVE',DeliverLogsStatus:'SUCCESS'}]:[]}
  };
}
function resourceInputs(ok) {
  const groups = [{GroupId:ids.g},...(ok?[]:[{GroupId:ids.d}])];
  const inst = {InstanceId:ids.i,VpcId:ids.v,SubnetId:ids.a,SecurityGroups:groups,Tags:ok?name:[],
    MetadataOptions:{HttpTokens:ok?'required':'optional'},BlockDeviceMappings:[{Ebs:{VolumeId:ids.vol}}]};
  const db = {DBInstanceIdentifier:ids.db,DBInstanceClass:'db.m6g.large',MultiAZ:ok,PubliclyAccessible:!ok,
    StorageEncrypted:ok,BackupRetentionPeriod:ok?7:6,TagList:ok?name:[],VpcSecurityGroups:[{VpcSecurityGroupId:ids.g}]};
  return {
    in_ec2:{Reservations:[{Instances:[inst,{...inst,InstanceId:'i-private',SubnetId:ids.b,
      Tags:name,SecurityGroups:ok?[{GroupId:ids.d}]:groups}]}]},
    in_rds:{DBInstances:[db,{...db,DBInstanceIdentifier:'db-key',StorageEncrypted:true,
      KmsKeyId:ok?'key-customer':'alias/aws/rds'}]},
    in_kmskeys:{Keys:[{KeyId:'key-customer',KeyManager:'CUSTOMER'}]},
    in_vols:{Volumes:[{VolumeId:ids.vol,Encrypted:ok,State:'in-use'}]},
    in_snaps:{Snapshots:ok?[{SnapshotId:'snap-net',VolumeId:ids.vol,State:'completed'}]:[]},
    in_s3:{Buckets:[{Name:ids.bucket,BucketEncryption:ok,Versioning:{Status:ok?'Enabled':'Suspended'},
      LoggingConfiguration:ok?{TargetBucket:'synthetic-log-bucket'}:{}}]},
    in_lambda:{Functions:[{FunctionName:ids.fn,VpcConfig:{VpcId:ids.v,SubnetIds:ok?[ids.a,ids.b]:[ids.a]},
      Runtime:ok?'python3.12':'python2.7',Timeout:360,DeadLetterConfig:ok?{TargetArn:'arn:synthetic:queue'}:{},
      Environment:{Variables:{MODE:'synthetic'}},KMSKeyArn:ok?'arn:synthetic:key':'',TracingConfig:{Mode:ok?'Active':'PassThrough'}}]},
    in_ecs:{services:[{serviceName:ids.ecs,desiredCount:2,runningCount:ok?2:0}]},
    in_elasticache:{CacheClusters:[{CacheClusterId:ids.cache,Engine:'redis',CacheNodeType:'cache.m6g.large',
      NumCacheNodes:ok?2:1,AtRestEncryptionEnabled:ok,TransitEncryptionEnabled:ok}]},
    in_redshift:{Clusters:[{ClusterIdentifier:ids.rs,Encrypted:ok,PubliclyAccessible:!ok}]},
    in_albs:{LoadBalancers:[{LoadBalancerName:ids.lb,LoadBalancerArn:ids.arn,Type:'application',Scheme:'internet-facing',
      DNSName:'lb.synthetic.example',Listeners:[{Protocol:ok?'HTTPS':'HTTP'}]}]},
    in_waf:{WebACLs:[{Id:ids.waf,Name:'Web ACL',DefaultAction:ok?{Block:{}}:{Allow:{}},
      ResourceArns:ok?[ids.arn]:[],Rules:ok?[{Statement:{RateBasedStatement:{Limit:100}}}]:[]},
      {Id:'acl-rate',Rules:[{Statement:ok?{RateBasedStatement:{Limit:100}}:{ByteMatchStatement:{}}}],ResourceArns:[]}]},
    in_cf:{DistributionList:{Items:[{Id:ids.dist,Origins:{Items:ok?[{DomainName:'lb.synthetic.example'}]:[]},
      DefaultCacheBehavior:{ViewerProtocolPolicy:ok?'https-only':'allow-all'}}]}}
  };
}
const groups = [
  [ids.g,'CIS 5.2|CIS 5.3|NET-2|SOC2-CC6.1|PCI-1.3.1|PCI-7.2.1|ARCH-N5|PCI-1.3.4'],
  [ids.d,'CIS 5.4|SOC2-CC6.3'],[ids.acl,'CIS 5.1'],[ids.rt,'CIS 5.5'],
  [ids.i,'CKV_AWS_79|ARCH-C1|ARCH-C2|SOC2-CC6.8|PCI-2.2.1'],
  [ids.db,'ARCH-D1|ARCH-D2|ARCH-D3|CKV_AWS_26|SOC2-A1.2|PCI-1.3.2|PCI-3.4.1|PCI-11.3.1'],
  ['db-key','PCI-3.5.1'],[ids.bucket,'CKV_AWS_21|CKV_AWS_18|ARCH-S1|SOC2-C1.1|PCI-3.4.1'],
  [ids.fn,'CKV_AWS_45|CKV_AWS_50|ARCH-C3|ARCH-C4|ARCH-C5|SOC2-CC6.10|PCI-6.3.1'],
  [ids.waf,'WAF-1|WAF-4'],['acl-rate','WAF-2'],[ids.arn,'WAF-3'],
  [ids.lb,'ARCH-E1|PCI-6.4.1|SOC2-CC6.7|PCI-4.2.1'],[ids.dist,'ARCH-E2|SOC2-CC7.3|PCI-4.2.1'],
  [ids.c,'ARCH-N1'],[ids.b,'ARCH-N2'],[ids.v,'ARCH-G1|ARCH-G2|ARCH-N3|SOC2-CC6.6|CKV_AWS_126|SOC2-CC7.2|PCI-10.2.1'],
  [ids.peer,'ARCH-X1'],[ids.cache,'ARCH-D4|ARCH-D6|SOC2-C1.3|PCI-2.3.1|PCI-3.4.1'],
  [ids.rs,'ARCH-D5|ARCH-D7|PCI-11.3.1'],[ids.vol,'ARCH-S2|SOC2-A1.3|SOC2-C1.2|PCI-3.4.1'],
  [ids.ecs,'ARCH-C6|SOC2-A1.4'],['Multiple','SOC2-CC8.1']
];
function expectations(ok) {
  const status = ok ? 'PASS' : 'FAIL';
  const rows = [...groups,[ok?ids.b:ids.a,'NET-1']];
  return rows.flatMap(([resource,controls])=>controls.split('|').map(control=>({resource,control,status})));
}
function complete(ok) {
  return {name:ok?'network-known-pass':'network-known-fail',textareas:{...netInputs(ok),...resourceInputs(ok)},
    expected:[...expectations(ok),{control:'SOC2-PI1.1',resource:ids.v,status:'PASS'}]};
}
const mainOnly=netInputs(false);
mainOnly.in_rts.RouteTables=mainOnly.in_rts.RouteTables.filter(rt=>rt.Associations.some(a=>a.Main));
const partial={
  in_vpcs:{Vpcs:[vpc(ids.v,'10.0.0.0/16')]}
};
const unknownIds = [...new Set(groups.flatMap(([,controls])=>controls.split('|')).concat('NET-1','SOC2-PI1.1'))];
// Supply anchors but fail the dependent collections. Missing scope records use an empty resource ID.
const unknown = {name:'network-missing-collections',textareas:partial,
  expected:unknownIds.map(control=>({control,status:'UNKNOWN'}))};
function incompleteFields() {
  const textareas={...netInputs(true),...resourceInputs(true)};
  const i=textareas.in_ec2.Reservations[0].Instances[0];
  i.MetadataOptions={};i.BlockDeviceMappings=[{Ebs:{VolumeId:'vol-missing'}}];delete i.Tags;
  const sg=textareas.in_sgs.SecurityGroups[0];
  sg.IpPermissions=[{IpProtocol:'-1',IpRanges:[{}]}];sg.IpPermissionsEgress=[{IpProtocol:'-1'}];
  textareas.in_s3.Buckets=[{Name:ids.bucket,BucketEncryption:{},Versioning:{Status:'Unknown'}}];
  textareas.in_elasticache.CacheClusters=[{CacheClusterId:ids.cache,Engine:'redis'}];
  textareas.in_redshift.Clusters=[{ClusterIdentifier:ids.rs}];
  textareas.in_rds.DBInstances=[{DBInstanceIdentifier:ids.db}];
  const fn=textareas.in_lambda.Functions[0];
  delete fn.KMSKeyArn;delete fn.TracingConfig;delete fn.DeadLetterConfig;delete fn.Runtime;
  fn.VpcConfig.SubnetIds=[ids.a,'subnet-uncollected'];
  textareas.in_waf.WebACLs=[{Id:ids.waf,Name:'Summarized ACL'}];
  textareas.in_cf.DistributionList.Items=[{Id:ids.dist}];
  textareas.in_snaps.Snapshots=[{SnapshotId:'snap-no-volume'}];
  textareas.in_albs.LoadBalancers[0].Listeners=[{}];
  textareas.in_ecs.services=[{serviceName:ids.ecs,desiredCount:2}];
  const cases=[
    [ids.g,'CIS 5.2|CIS 5.3|NET-2|PCI-7.2.1|ARCH-N5|SOC2-CC6.1|PCI-1.3.1'],
    [ids.i,'ARCH-C1|ARCH-C2|SOC2-CC6.8|CKV_AWS_79'],[ids.waf,'WAF-1|WAF-2|WAF-4'],
    [ids.arn,'WAF-3'],[ids.lb,'SOC2-CC6.7|PCI-4.2.1|PCI-6.4.1|ARCH-E1'],
    [ids.bucket,'CKV_AWS_18|CKV_AWS_21|ARCH-S1|SOC2-C1.1|PCI-3.4.1'],[ids.vol,'ARCH-S2|SOC2-A1.3'],
    [ids.fn,'CKV_AWS_45|CKV_AWS_50|ARCH-C3|ARCH-C4|ARCH-C5|SOC2-CC6.10|PCI-6.3.1'],
    [ids.cache,'ARCH-D4|ARCH-D6|SOC2-C1.3|PCI-2.3.1|PCI-3.4.1'],
    [ids.rs,'ARCH-D5|ARCH-D7|PCI-11.3.1'],[ids.dist,'ARCH-E2|SOC2-CC7.3|PCI-4.2.1'],
    [ids.db,'ARCH-D1|ARCH-D2|ARCH-D3|CKV_AWS_26|SOC2-A1.2|PCI-1.3.2|PCI-3.4.1|PCI-3.5.1|PCI-11.3.1'],
    [ids.ecs,'ARCH-C6|SOC2-A1.4'],['Multiple','SOC2-CC8.1']
  ];
  const expected=cases.flatMap(([resource,ids])=>ids.split('|').map(control=>({control,status:'UNKNOWN',resource})));
  expected.push({control:'NET-1',resource:ids.a,status:'N/A'});
  return {name:'network-incomplete-resource-fields',textareas,expected};
}
function unusableRecoveryAndRouting(missingState) {
  const textareas = {...netInputs(true), ...resourceInputs(true)};
  const snapshot = textareas.in_snaps.Snapshots[0];
  const remote = textareas.in_rts.RouteTables.find(t => t.RouteTableId === 'rtb-remote');
  const peeringRoute = remote.Routes.find(r => r.VpcPeeringConnectionId);
  // The fixture reuses the active route on both sides. Only replace the remote side.
  const remoteRoute = {...peeringRoute, State:'blackhole'};
  remote.Routes = remote.Routes.map(r => r === peeringRoute ? remoteRoute : r);
  snapshot.State = 'error';
  if (missingState) {
    delete snapshot.State;
    delete remoteRoute.State;
  }
  const status = missingState ? 'UNKNOWN' : 'FAIL';
  const expected = ['ARCH-S2','SOC2-A1.3','BUDR-BAK-5']
    .map(control => ({control, resource:ids.vol, status}));
  expected.push({control:'ARCH-X1', resource:ids.peer, status});
  return {name:missingState ? 'unknown-backup-and-peering' : 'unusable-backup-and-peering', textareas, expected};
}
function crossAccountPeerings() {
  const sides = ['111111111111','222222222222','333333333333','444444444444'].map((OwnerId,i) =>
    ({OwnerId, Region:i ? 'us-west-2' : 'us-east-1', VpcId:'vpc-cross-'+i, CidrBlock:'10.'+i+'.0.0/16'}));
  const peers = sides.slice(1).map((side,i) => ({VpcPeeringConnectionId:'pcx-cross-'+i, Status:{Code:'active'},
    RequesterVpcInfo:sides[0], AccepterVpcInfo:side}));
  const route = (peer,side,State) => ({VpcPeeringConnectionId:peer.VpcPeeringConnectionId,
    DestinationCidrBlock:side.CidrBlock, State});
  const accounts = sides.map((side,i) => {
    const routes = i ? [route(peers[i-1],sides[0],i === 2 ? 'blackhole' : 'active')] :
      peers.map(peer => route(peer,peer.AccepterVpcInfo,'active'));
    const textareas = {in_vpcs:{Vpcs:[side]},in_peer:{VpcPeeringConnections:i ? [] : peers}};
    if (i !== 3) textareas.in_rts = {RouteTables:[rt('rtb-cross-'+i,side.VpcId,[{Main:true}],routes)]};
    return {id:side.OwnerId,label:'Synthetic '+i,region:side.Region,folderRegion:side.Region,
      visible:true,textareas,collectionIssues:i === 3 ? {in_rts:'ERROR'} : {}};
  });
  const expected = ['PASS','FAIL','UNKNOWN'].map((status,i) => ({control:'ARCH-X1',
    resource:peers[i].VpcPeeringConnectionId,status,account:sides[0].OwnerId,region:sides[0].Region}));
  return {name:'cross-account-peering-routes',textareas:{},project:{_version:'2.0',multiViewMode:true,accounts},expected};
}
module.exports=[crossAccountPeerings(),unusableRecoveryAndRouting(false),unusableRecoveryAndRouting(true),complete(true),complete(false),incompleteFields(),{name:'network-main-table-only',textareas:mainOnly,
  expected:[{control:'SOC2-PI1.1',resource:ids.v,status:'FAIL'}]},unknown];
