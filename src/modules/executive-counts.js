import {resourceOverrideKey} from './utils.js';
import {sameResourceScope} from './posture-evidence.js';
import {getMappedEndpoint} from './gateway-record.js';

// These are the eight categories represented by bars and by the VPC resources total.
const barTypes = [
  ['EC2','EC2','#10b981'], ['ALBs','LB','#38bdf8'], ['RDS','RDS','#3b82f6'],
  ['ECS','ECS','#f97316'], ['Lambda','Lambda','#a855f7'], ['ENIs','ENI','#64748b'],
  ['Volumes','VOL','#f59e0b'], ['SGs','SG','#eab308']
];

function put(groups,vpcId,type,item,id) {
  const vpc=groups.get(vpcId);
  if(!vpc || !sameResourceScope(vpc.owner,item))return;
  if(!vpc.types.has(type))vpc.types.set(type,new Map());
  // Preserve sparse records individually when the import has no stable ID.
  vpc.types.get(type).set(id?resourceOverrideKey(item,type,id):item,item);
}

function inferVpc(subnetIds,subnetVpcs) {
  const candidates=new Set(subnetIds.map(id=>subnetVpcs.get(id)).filter(Boolean));
  return candidates.size===1?candidates.values().next().value:undefined;
}

function putServices(ctx,groups,subnetVpcs) {
  for(const alb of ctx.albs){
    const subnets=(alb.AvailabilityZones||[]).map(zone=>zone.SubnetId);
    put(groups,alb.VpcId||inferVpc(subnets,subnetVpcs),'ALBs',alb,alb.LoadBalancerArn||alb.LoadBalancerName);
  }
  for(const db of ctx.rdsInstances){
    const group=db.DBSubnetGroup||{};
    const subnets=(group.Subnets||[]).map(sub=>sub.SubnetIdentifier);
    put(groups,group.VpcId||inferVpc(subnets,subnetVpcs),'RDS',db,db.DBInstanceArn||db.DBInstanceIdentifier);
  }
  for(const service of ctx.ecsServices){
    const config=(service.networkConfiguration||service.NetworkConfiguration)?.awsvpcConfiguration;
    const vpcId=service.VpcId||inferVpc(config?.subnets||config?.Subnets||[],subnetVpcs);
    const id=service.serviceArn||(service.clusterArn&&service.serviceName?[service.clusterArn,service.serviceName].join('/'):null);
    put(groups,vpcId,'ECS',service,id);
  }
  for(const fn of ctx.lambdaFns){
    const config=fn.VpcConfig||{};
    put(groups,config.VpcId||inferVpc(config.SubnetIds||[],subnetVpcs),'Lambda',fn,fn.FunctionArn||fn.FunctionName);
  }
}

function rememberInstance(links,id,vpcId,source) {
  if(!id||!vpcId)return;
  if(!links.has(id))links.set(id,[]);
  links.get(id).push({vpcId,account:source._accountId,region:source._region});
}

function attachedVpc(id,volume,links) {
  const known=value=>value&&value!=='unknown'&&value!=='default';
  const matches=(a,b)=>!known(a)||!known(b)||a===b;
  const candidates=(links.get(id)||[]).filter(link=>
    matches(link.account,volume._accountId)&&matches(link.region,volume._region));
  const vpcs=new Set(candidates.map(link=>link.vpcId));
  return vpcs.size===1?vpcs.values().next().value:undefined;
}

function buildInstanceVpcLinks(ctx,subnetVpcs) {
  const links=new Map();
  for(const inst of ctx.instances){
    rememberInstance(links,inst.InstanceId,inst.VpcId||subnetVpcs.get(inst.SubnetId),inst);
    for(const eni of inst.NetworkInterfaces||[]){
      rememberInstance(links,inst.InstanceId,eni.VpcId||subnetVpcs.get(eni.SubnetId),inst);
    }
  }
  for(const eni of ctx.enis){
    rememberInstance(links,eni.Attachment?.InstanceId,eni.VpcId||subnetVpcs.get(eni.SubnetId),eni);
  }
  return links;
}

function putCompute(ctx,groups,subnetVpcs) {
  const links=buildInstanceVpcLinks(ctx,subnetVpcs);
  for(const inst of ctx.instances){
    const vpcId=inst.VpcId||subnetVpcs.get(inst.SubnetId)||attachedVpc(inst.InstanceId,inst,links);
    put(groups,vpcId,'EC2',inst,inst.InstanceId);
  }
  for(const eni of ctx.enis){
    const vpcId=eni.VpcId||subnetVpcs.get(eni.SubnetId)||attachedVpc(eni.Attachment?.InstanceId,eni,links);
    put(groups,vpcId,'ENIs',eni,eni.NetworkInterfaceId);
  }
  for(const vol of ctx.volumes){
    for(const attachment of vol.Attachments||[]){
      put(groups,attachedVpc(attachment.InstanceId,vol,links),'Volumes',vol,vol.VolumeId);
    }
  }
}

export function buildExecutiveVpcStats(ctx) {
  const groups=new Map(ctx.vpcs.map(vpc=>[vpc.VpcId,{owner:vpc,types:new Map()}]));
  const subnetVpcs=new Map(ctx.subnets.map(s=>[s.SubnetId,s.VpcId]));
  for(const sub of ctx.subnets)put(groups,sub.VpcId,'Subnets',sub,sub.SubnetId);
  for(const sg of ctx.sgs)put(groups,sg.VpcId,'SGs',sg,sg.GroupId);
  putServices(ctx,groups,subnetVpcs);
  putCompute(ctx,groups,subnetVpcs);
  return ctx.vpcs.map(vpc=>{
    const group=groups.get(vpc.VpcId);
    const records=type=>Array.from(group.types.get(type)?.values()||[]);
    const bars=barTypes.map(([type,label,col])=>({type,label,col,resources:records(type)}));
    const subnets=records('Subnets');
    const gateways=ctx.pvGws[vpc.VpcId]||[];
    const endpoints=(ctx.vpceByVpc[vpc.VpcId]||[]).map(getMappedEndpoint);
    const total=bars.reduce((sum,bar)=>sum+bar.resources.length,0);
    const region=subnets.find(s=>s.AvailabilityZone)?.AvailabilityZone?.replace(/[a-z]$/,'')||'';
    return {vpc,subnets,gateways,endpoints,bars,total,region};
  });
}
