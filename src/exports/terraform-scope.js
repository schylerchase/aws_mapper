// Keep VPC selection independent of whether a particular subnet or service was also collected.
export const kinds = {
  vpcs:['aws_vpc','VpcId'], igws:['aws_internet_gateway','InternetGatewayId'], subnets:['aws_subnet','SubnetId'],
  nats:['aws_nat_gateway','NatGatewayId'], peerings:['aws_vpc_peering_connection','VpcPeeringConnectionId'],
  sgs:['aws_security_group','GroupId'], nacls:['aws_network_acl','NetworkAclId'], rts:['aws_route_table','RouteTableId'],
  vpces:['aws_vpc_endpoint','VpcEndpointId'], instances:['aws_instance','InstanceId'], volumes:['aws_ebs_volume','VolumeId'],
  albs:['aws_lb','LoadBalancerArn','LoadBalancerName'], rdsInstances:['aws_db_instance','DBInstanceIdentifier'],
  ecacheClusters:['aws_elasticache_cluster','CacheClusterId'],redshiftClusters:['aws_redshift_cluster','ClusterIdentifier'],
  lambdaFns:['aws_lambda_function','FunctionArn','FunctionName'],ecsServices:['aws_ecs_service','serviceArn','serviceName'],
  s3bk:['aws_s3_bucket','Name'],cfDistributions:['aws_cloudfront_distribution','Id']
};

export function scopedResources(ctx,vpcId){
  const all=Object.fromEntries(Object.keys(kinds).map(key=>[key,ctx[key]||[]]));
  if(!vpcId)return all;
  const selected=Object.fromEntries(Object.entries(all).map(([key,items])=>[key,items.filter(r=>r.VpcId===vpcId)]));
  const subs=new Set(selected.subnets.map(s=>s.SubnetId)), sgs=new Set(selected.sgs.map(s=>s.GroupId));
  const own=(r,subnets,groups=[])=>{
    const direct=r.VpcId||r._vpcId||r.DBSubnetGroup?.VpcId||r.VpcConfig?.VpcId;
    return direct?direct===vpcId:subnets?.some(id=>subs.has(id))||groups.some(id=>sgs.has(id));
  };
  selected.igws=all.igws.filter(g=>g.Attachments?.some(a=>a.VpcId===vpcId));
  selected.peerings=all.peerings.filter(p=>[p.RequesterVpcInfo?.VpcId,p.AccepterVpcInfo?.VpcId].includes(vpcId));
  selected.instances=all.instances.filter(i=>own(i,[i.SubnetId]));
  selected.rts=all.rts.filter(r=>own(r,r.Associations?.map(a=>a.SubnetId)));
  selected.albs=all.albs.filter(r=>own(r,r.AvailabilityZones?.map(a=>a.SubnetId)));
  selected.rdsInstances=all.rdsInstances.filter(r=>own(r,r.DBSubnetGroup?.Subnets?.map(s=>s.SubnetIdentifier)));
  selected.lambdaFns=all.lambdaFns.filter(f=>own(f,f.VpcConfig?.SubnetIds));
  selected.ecsServices=all.ecsServices.filter(s=>own(s,s.networkConfiguration?.awsvpcConfiguration?.subnets));
  for(const key of ['ecacheClusters','redshiftClusters'])selected[key]=all[key].filter(c=>own(c,[],(c.SecurityGroups||c.VpcSecurityGroups||[]).map(g=>g.SecurityGroupId||g.VpcSecurityGroupId)));
  const attached=new Set(selected.instances.map(i=>i.InstanceId));
  for(const e of ctx.enis||[])if(own(e,[e.SubnetId])&&e.Attachment?.InstanceId)attached.add(e.Attachment.InstanceId);
  selected.volumes=all.volumes.filter(v=>v.Attachments?.some(a=>attached.has(a.InstanceId)));
  selected.s3bk=[]; selected.cfDistributions=[];
  return selected;
}

export function includeDesign(resources,ids){
  if(!Array.isArray(ids))return resources;
  const wanted=new Set(ids);
  return Object.fromEntries(Object.entries(resources).map(([key,records])=>[key,records.filter(r=>{
    const id=r[kinds[key][1]];
    if((id && wanted.has(id)) || (r._designId && wanted.has(r._designId)))return true;
    if(key==='lambdaFns'&&r.FunctionArn?.startsWith('arn:aws:lambda:::function:'))return wanted.has(r.FunctionArn.split(':function:')[1]);
    if(key==='ecsServices'&&r.serviceArn?.startsWith('arn:aws:ecs:::service/'))return wanted.has(r.serviceArn.split('/').pop());
    return false;
  })]));
}

