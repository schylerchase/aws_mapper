import {demoGovernance} from './demo-governance.js';
import {enrichDemoResources} from './demo-resources.js';

const scopes = [
  {id:'111122223333',region:'us-east-1',slug:'prod-account',index:0},
  {id:'444455556666',region:'us-west-2',slug:'security-ops',index:1}
];

function collectNetwork(base, vpcIds) {
  const selected = records => records.filter(r=>vpcIds.has(r.VpcId));
  const data = {};
  const network = {vpcs:'Vpcs',subnets:'Subnets',rts:'RouteTables',sgs:'SecurityGroups',nacls:'NetworkAcls',
    enis:'NetworkInterfaces',nats:'NatGateways',vpces:'VpcEndpoints',albs:'LoadBalancers',tgs:'TargetGroups',
    elasticache:'CacheClusters',redshift:'Clusters'};
  for (const [field,key] of Object.entries(network)) data[field]={[key]:selected(base[field][key])};
  data.igws={InternetGateways:base.igws.InternetGateways.filter(g=>g.Attachments.some(a=>vpcIds.has(a.VpcId)))};
  const subnetIds=new Set(data.subnets.Subnets.map(s=>s.SubnetId));
  const instances=base.ec2.Reservations.flatMap(r=>r.Instances).filter(i=>subnetIds.has(i.SubnetId));
  data.ec2={Reservations:[{Instances:instances}]};
  const instanceIds=new Set(instances.map(i=>i.InstanceId));
  data.vols={Volumes:base.vols.Volumes.filter(v=>v.Attachments.some(a=>instanceIds.has(a.InstanceId)))};
  const volIds=new Set(data.vols.Volumes.map(v=>v.VolumeId));
  data.snaps={Snapshots:base.snaps.Snapshots.filter(s=>volIds.has(s.VolumeId))};
  data.rds={DBInstances:base.rds.DBInstances.filter(db=>vpcIds.has(db.DBSubnetGroup.VpcId))};
  data.lambda={Functions:base.lambda.Functions.filter(fn=>vpcIds.has(fn.VpcConfig.VpcId))};
  data.ecs={services:base.ecs.services.filter(s=>s.networkConfiguration.awsvpcConfiguration.subnets.some(id=>subnetIds.has(id)))};
  return data;
}

function scopedShared(base,scope,owners) {
  const second = scope.index===1;
  const zones=base.r53.HostedZones.filter((z,i)=>(i>=6)===second);
  const zoneIds=new Set(zones.map(z=>z.Id.replace('/hostedzone/','')));
  const peering=base.peer.VpcPeeringConnections.filter(p=>owners.get(p.RequesterVpcInfo.VpcId)===scope);
  return {
    s3:{Buckets:base.s3.Buckets.filter((b,i)=>(i>=base.s3.Buckets.length/2)===second)},
    r53:{HostedZones:zones},
    r53records:{ResourceRecordSets:base.r53records.ResourceRecordSets.filter(r=>zoneIds.has(r.HostedZoneId))},
    peer:{VpcPeeringConnections:peering},
    vpn:{VpnConnections:base.vpn.VpnConnections.filter((v,i)=>(i>=2)===second)},
    tgwatt:{TransitGatewayAttachments:base.tgwatt.TransitGatewayAttachments.filter(a=>owners.get(a.ResourceId)===scope)},
    waf:{WebACLs:base.waf.WebACLs.filter((w,i)=>(i===2)===second)},
    cf:{DistributionList:{Items:base.cf.DistributionList.Items.filter((d,i)=>(i===2)===second)}},
    iam:base.iam
  };
}

// Substitute only synthetic template values, before assigning cross-account references.
function materialize(data,scope) {
  return JSON.parse(JSON.stringify(data,(_key,value)=> typeof value==='string'
    ? value.replaceAll('111222333444',scope.id).replaceAll('555666777888',scopes[1-scope.index].id)
      .replaceAll('us-east-1',scope.region) : value));
}

function attachScopeReferences(data,scope,owners) {
  for (const peering of data.peer.VpcPeeringConnections) {
    for (const endpoint of [peering.RequesterVpcInfo,peering.AccepterVpcInfo]) {
      const owner=owners.get(endpoint.VpcId);
      endpoint.OwnerId=owner.id; endpoint.Region=owner.region;
    }
  }
  for(const zone of data.r53.HostedZones){
    for(const vpc of zone.VPCs||[]) vpc.VPCRegion=owners.get(vpc.VPCId).region;
  }
  if(scope.index===1){
    for(const rt of data.rts.RouteTables) rt.Routes=rt.Routes.filter(route=>!route.TransitGatewayId);
    for(const att of data.tgwatt.TransitGatewayAttachments){
      att.TransitGatewayId='tgw-example-west';
      att.Association.TransitGatewayRouteTableId='tgw-rtb-example-west';
    }
    const cdn=data.cf.DistributionList.Items[0];
    const bucket=data.s3.Buckets[0];
    cdn.Origins.Items[0].DomainName=bucket.Name+'.s3.amazonaws.com';
    cdn.Origins.Items[0].Id='S3-'+bucket.Name;
  }
  const lbs=data.albs.LoadBalancers;
  for(const [i,lb] of lbs.entries())lb.CanonicalHostedZoneId='ZDEMO'+scope.index+i;
  for(const row of data.r53records.ResourceRecordSets){
    if(row.AliasTarget)Object.assign(row.AliasTarget,{DNSName:'dualstack.'+lbs[0].DNSName+'.',HostedZoneId:lbs[0].CanonicalHostedZoneId});
    if(row.Type==='CNAME')row.ResourceRecords=[{Value:'exampleapi'+scope.index+'.execute-api.'+scope.region+'.amazonaws.com'}];
  }
  for(const zone of data.r53.HostedZones){
    const id=zone.Id.replace('/hostedzone/','');
    zone.ResourceRecordSetCount=data.r53records.ResourceRecordSets.filter(r=>r.HostedZoneId===id).length;
  }
  for(const cdn of data.cf.DistributionList.Items){
    cdn.Comment='Synthetic content distribution';
    cdn.DefaultCacheBehavior.TargetOriginId=cdn.Origins.Items[0].Id;
    if(cdn.WebACLId)cdn.WebACLId='arn:aws:wafv2:us-east-1:'+scope.id+':global/webacl/demo-edge/00000000-0000-4000-8000-000000000099';
  }
  for(const bucket of data.s3.Buckets) bucket.BucketRegion=scope.region;
}

export function partitionDemo(base){
  const vpcs=base.vpcs.Vpcs;
  const owners=new Map(vpcs.map((v,i)=>[v.VpcId,scopes[i<Math.ceil(vpcs.length/2)?0:1]]));
  return scopes.map(scope=>{
    const ids=new Set(vpcs.filter(v=>owners.get(v.VpcId)===scope).map(v=>v.VpcId));
    const data=materialize({...collectNetwork(base,ids),...scopedShared(base,scope,owners)},scope);
    attachScopeReferences(data,scope,owners);
    enrichDemoResources(scope,data);
    Object.assign(data,demoGovernance(scope,data));
    for(const vpc of data.vpcs.Vpcs){
      vpc.FlowLogs=data.flowlogs.FlowLogs.filter(r=>r.ResourceId===vpc.VpcId);
    }
    data.vpcs.Vpcs[0].VpnGateways=[{VpnGatewayId:data.vpn.VpnConnections[0].VpnGatewayId}];
    return {accountId:scope.id,accountLabel:scope.slug+' ('+scope.id+')',folderRegion:scope.region,
      textareas:Object.fromEntries(Object.entries(data).map(([key,value])=>['in_'+key,value]))};
  });
}

// Preserve the existing flat generateDemo API while using the same account data as Explore Demo.
export function mergeDemoAccounts(accounts){
  const merged={};
  for(const {textareas} of accounts){
    for(const [input,payload] of Object.entries(textareas)){
      const key=input.slice(3);
      if(!merged[key])merged[key]={};
      for(const [collection,records] of Object.entries(payload)){
        if(Array.isArray(records)) (merged[key][collection]??=[]).push(...records);
        else if(collection==='DistributionList'){
          const list=(merged[key].DistributionList??={Items:[]});
          list.Items.push(...records.Items);list.Quantity=list.Items.length;
        }
      }
    }
  }
  return merged;
}

