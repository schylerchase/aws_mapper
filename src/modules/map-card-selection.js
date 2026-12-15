import {sameResourceScope} from './posture-evidence.js';

const placements = new WeakMap();
let selectedNode = null;
const typeNames = { FN:'Lambda', VOL:'EBS', ALB:'LB', NLB:'LB', GWLB:'LB' };

export function registerMapCard(node, res, subnet) {
  const placement = {node, subnet, record:res.record, type:typeNames[res.type] || res.type, rid:res.rid};
  placements.set(node,placement);
  return placement;
}

export function mapCardPlacement(node) {
  return placements.get(node);
}

export function selectMapCard(node) {
  selectedNode?.classList.remove('is-selected');
  selectedNode=node;
  node?.classList.add('is-selected');
}

export function cardDependencyContext(ctx, placement) {
  // The graph uses short names as adjacency keys. Keep the selected origin
  // and scoped resource arrays when the same name belongs to another record.
  const scope=placement.record;
  const lists={instances:'InstanceId',rdsInstances:'DBInstanceIdentifier',ecsServices:'serviceName',
    lambdaFns:'FunctionName',albs:'LoadBalancerName',enis:'NetworkInterfaceId',volumes:'VolumeId',
    vpcs:'VpcId',subnets:'SubnetId',sgs:'GroupId',igws:'InternetGatewayId',nats:'NatGatewayId',
    vpces:'VpcEndpointId',nacls:'NetworkAclId',rts:'RouteTableId',peerings:'VpcPeeringConnectionId'};
  const scoped={...ctx};
  for(const [collection,id] of Object.entries(lists)){
    scoped[collection]=(ctx[collection]||[]).filter(row=>sameResourceScope(scope,row) &&
      (row[id]!==placement.rid || row===scope));
  }
  return scoped;
}

export function mapFindingMatchesCard(placement,finding,ctx) {
  const declared=typeNames[finding.resourceType] || finding.resourceType;
  if(declared && declared!=='Resource' && declared!==placement.type)return false;
  if(!sameResourceScope(placement.record,finding))return false;
  if(finding._vpcId && finding._vpcId!==placement.subnet.VpcId)return false;
  // Without an account or region, a shared short name cannot attribute a finding.
  const family={EC2:['instances','InstanceId'],RDS:['rdsInstances','DBInstanceIdentifier'],Lambda:['lambdaFns','FunctionName'],
    ECS:['ecsServices','serviceName'],ENI:['enis','NetworkInterfaceId'],EBS:['volumes','VolumeId']}[placement.type];
  if(!family)return true;
  const [collection,id]=family;
  return !(ctx[collection]||[]).some(row=>row!==placement.record && row[id]===placement.rid &&
    sameResourceScope(row,finding));
}

export function findRelatedCard(root,item,placement) {
  const candidates=Array.from(root.querySelectorAll('.res-node')).filter(el=>{
    const card=placements.get(el);
    return card && card.rid===item.id && card.type===item.type &&
      (!item.record||card.record===item.record) && (!placement||sameResourceScope(card.record,placement.record));
  });
  const local=candidates.find(el=>placements.get(el).subnet===placement?.subnet);
  if(local)return local;
  return new Set(candidates.map(el=>placements.get(el).record)).size===1 ? candidates[0] : null;
}

export function extraMapFacts(type,record,subnet){
  if(type==='ECS')return [['Service',record.serviceName],['Service ARN',record.serviceArn],['Cluster',record.clusterArn],
    ['Launch type',record.launchType],['Status',record.status],['Running tasks',record.runningCount],['Desired tasks',record.desiredCount]];
  if(type==='ENI')return [['Network interface',record.NetworkInterfaceId],['Type',record.InterfaceType],
    ['Description',record.Description],['Status',record.Status],['Private IP',record.PrivateIpAddress],['Subnet',record.SubnetId || subnet?.SubnetId]];
  if(type==='EBS')return [['Volume',record.VolumeId],['Type',record.VolumeType],['Size',record.Size==null?null:record.Size+' GB'],
    ['State',record.State],['Encrypted',typeof record.Encrypted==='boolean'?(record.Encrypted?'Yes':'No'):null],
    ['Availability Zone',record.AvailabilityZone]];
  return null;
}
