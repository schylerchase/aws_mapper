import {tfAttributeBlocks} from './terraform-format.js';

const values = (items,key) => (items||[]).map(it=>it[key]).filter(Boolean);
// AWS provider v5 parses these three families as attributes-as-blocks. Native JSON
// requires the complete element type; optional HCL members can stay omitted.
const sgDefaults={description:null,cidr_blocks:[],ipv6_cidr_blocks:[],prefix_list_ids:[],security_groups:[],self:false};
const aclDefaults={cidr_block:null,ipv6_cidr_block:null,icmp_type:null,icmp_code:null};
const routeDefaults={cidr_block:null,ipv6_cidr_block:null,destination_prefix_list_id:null,carrier_gateway_id:null,
  core_network_arn:null,egress_only_gateway_id:null,gateway_id:null,local_gateway_id:null,nat_gateway_id:null,
  network_interface_id:null,transit_gateway_id:null,vpc_endpoint_id:null,vpc_peering_connection_id:null};
const rules=(list,defaults)=>list?.length?tfAttributeBlocks(defaults,...list):undefined;

function sgSources(rule,id,ref){
  const result=[];
  const add=(field,value,description)=>result.push({field,value,description});
  for(const r of rule.IpRanges||[])if(r.CidrIp)add('cidr_blocks',r.CidrIp,r.Description);
  for(const r of rule.Ipv6Ranges||[])if(r.CidrIpv6)add('ipv6_cidr_blocks',r.CidrIpv6,r.Description);
  for(const r of rule.PrefixListIds||[])if(r.PrefixListId)add('prefix_list_ids',r.PrefixListId,r.Description);
  for(const r of rule.UserIdGroupPairs||[]){
    if(!r.GroupId)continue;
    if(r.GroupId===id)add('self',true,r.Description);
    else add('security_groups',ref(r.GroupId),r.Description);
  }
  return result;
}

function sgRules(sg,ref){
  const result=[];
  for(const [direction,list] of [['ingress',sg.IpPermissions],['egress',sg.IpPermissionsEgress]]){
    for(const rule of list||[]){
      for(const source of sgSources(rule,sg.GroupId,ref)){
        const body={protocol:String(rule.IpProtocol??'-1'),from_port:rule.FromPort??0,to_port:rule.ToPort??0,
          description:source.description,[source.field]:source.field==='self'?true:[source.value]};
        result.push({direction,body});
      }
    }
  }
  return result;
}

function sgBody(r,{ref,cyclic}){
  const inline=cyclic.has(r.GroupId)?[]:sgRules(r,ref);
  return {name:r.GroupName,description:r.Description,vpc_id:ref(r.VpcId),
    ingress:rules(inline.filter(x=>x.direction==='ingress').map(x=>x.body),sgDefaults),
    egress:rules(inline.filter(x=>x.direction==='egress').map(x=>x.body),sgDefaults)};
}

function aclRules(r,egress){
  return rules((r.Entries||[]).filter(e=>Boolean(e.Egress)===egress&&e.RuleNumber!==32767).map(e=>({
    rule_no:e.RuleNumber,protocol:String(e.Protocol??'-1'),action:e.RuleAction,from_port:e.PortRange?.From??0,
    to_port:e.PortRange?.To??0,cidr_block:e.CidrBlock,ipv6_cidr_block:e.Ipv6CidrBlock,icmp_type:e.IcmpTypeCode?.Type,icmp_code:e.IcmpTypeCode?.Code
  })),aclDefaults);
}

function routeRule(r,ref,warn){
  if(r.GatewayId==='local'||r.Origin==='EnableVgwRoutePropagation')return undefined;
  // AWS installs managed prefix-list routes through the endpoint's table associations.
  const endpoint=r.VpcEndpointId || (r.GatewayId?.startsWith('vpce-')?r.GatewayId:null);
  if(r.DestinationPrefixListId && endpoint)return undefined;
  const body={cidr_block:r.DestinationCidrBlock,ipv6_cidr_block:r.DestinationIpv6CidrBlock,destination_prefix_list_id:r.DestinationPrefixListId};
  const targets={VpcEndpointId:'vpc_endpoint_id',NatGatewayId:'nat_gateway_id',TransitGatewayId:'transit_gateway_id',
    VpcPeeringConnectionId:'vpc_peering_connection_id',EgressOnlyInternetGatewayId:'egress_only_gateway_id',
    LocalGatewayId:'local_gateway_id',CarrierGatewayId:'carrier_gateway_id',CoreNetworkArn:'core_network_arn',
    NetworkInterfaceId:'network_interface_id',GatewayId:'gateway_id'};
  const field=Object.keys(targets).find(k=>r[k]);
  if(!field||(!body.cidr_block&&!body.ipv6_cidr_block&&!body.destination_prefix_list_id)){
    warn('Some routes have incomplete destinations or targets. Check the source route tables.');
    return undefined;
  }
  body[endpoint?'vpc_endpoint_id':targets[field]]=ref(r[field]);
  return body;
}

export function networkBody({key,r},o){
  const {ref,required,warn}=o;
  switch(key){
    case 'vpcs': return {cidr_block:r.CidrBlock,instance_tenancy:r.InstanceTenancy,
      enable_dns_support:r.EnableDnsSupport,enable_dns_hostnames:r.EnableDnsHostnames};
    case 'igws': return {vpc_id:ref(r.Attachments?.[0]?.VpcId)};
    case 'subnets': return {vpc_id:required(ref(r.VpcId),'vpc_id'),cidr_block:r.CidrBlock,
      availability_zone:r.AvailabilityZone,map_public_ip_on_launch:r.MapPublicIpOnLaunch};
    case 'sgs': return sgBody(r,o);
    case 'rts': return {vpc_id:required(ref(r.VpcId||r.Associations?.[0]?.VpcId),'vpc_id'),
      route:rules((r.Routes||[]).map(x=>routeRule(x,ref,warn)).filter(Boolean),routeDefaults)};
    case 'nats': return {subnet_id:required(ref(r.SubnetId),'subnet_id'),connectivity_type:r.ConnectivityType,
      allocation_id:r.ConnectivityType==='private'?undefined:required(r.NatGatewayAddresses?.[0]?.AllocationId,'allocation_id')};
    case 'nacls': return {vpc_id:required(ref(r.VpcId),'vpc_id'),subnet_ids:values(r.Associations,'SubnetId').map(id=>ref(id)),
      ingress:aclRules(r,false),egress:aclRules(r,true)};
    case 'vpces': return {vpc_id:required(ref(r.VpcId),'vpc_id'),service_name:required(r.ServiceName,'service_name'),
      vpc_endpoint_type:r.VpcEndpointType,subnet_ids:r.SubnetIds?.map(id=>ref(id)),route_table_ids:r.RouteTableIds?.map(id=>ref(id)),
      security_group_ids:r.Groups?.map(g=>ref(g.GroupId)),private_dns_enabled:r.PrivateDnsEnabled};
    case 'peerings':return {vpc_id:required(ref(r.RequesterVpcInfo?.VpcId),'vpc_id'),peer_vpc_id:required(ref(r.AccepterVpcInfo?.VpcId),'peer_vpc_id'),
      peer_owner_id:r.AccepterVpcInfo?.OwnerId,peer_region:r.AccepterVpcInfo?.Region,auto_accept:false};
    default:return null;
  }
}

export function networkChildren({key,r},o){
  if(key==='rts')return (r.Associations||[]).filter(a=>!a.Main&&(a.SubnetId||a.GatewayId)).map((a,i)=>({
    type:'aws_route_table_association',suffix:'assoc_'+i,id:r.RouteTableId&&(a.SubnetId||a.GatewayId)+'/'+r.RouteTableId,
    body:{subnet_id:o.ref(a.SubnetId),gateway_id:o.ref(a.GatewayId),route_table_id:o.ref(r.RouteTableId)}
  }));
  if(key!=='sgs'||!o.cyclic.has(r.GroupId))return [];
  return sgRules(r,o.ref).map(({direction,body},i)=>{
    const {security_groups,...source}=body;
    return {type:'aws_security_group_rule',suffix:direction+'_'+i,body:{type:direction,security_group_id:o.ref(r.GroupId),
      ...source,source_security_group_id:security_groups?.[0]}};
  });
}

