import {collectionInput,sameResourceScope} from './posture-evidence.js';
import {buildGatewayIndex, getMappedEndpoint} from './gateway-record.js';

const collectionKeys = {
  VPCs:'vpcs', Subnets:'subnets', RTs:'rts', NACLs:'nacls', SGs:'sgs', EC2:'instances',
  ENIs:'enis', ALBs:'albs', TGs:'tgs', RDS:'rdsInstances', ECS:'ecsServices', Lambda:'lambdaFns',
  Cache:'ecacheClusters', Redshift:'redshiftClusters', Peering:'peerings', VPNs:'vpns',
  Volumes:'volumes', Snapshots:'snapshots', S3:'s3bk', R53:'zones', WAF:'wafAcls', CF:'cfDistributions'
};

const resourceIds = {
  vpcs:'VpcId', subnets:'SubnetId', rts:'RouteTableId', nacls:'NetworkAclId', sgs:'GroupId',
  enis:'NetworkInterfaceId', instances:'InstanceId', igws:'InternetGatewayId', nats:'NatGatewayId',
  vpces:'VpcEndpointId', vpns:'VpnConnectionId', volumes:'VolumeId', snapshots:'SnapshotId',
  rdsInstances:'DBInstanceIdentifier', redshiftClusters:'ClusterIdentifier', ecacheClusters:'CacheClusterId',
  lambdaFns:'FunctionName', albs:'LoadBalancerArn', tgs:'TargetGroupArn', s3bk:'Name', zones:'Id',
  wafAcls:'Id', cfDistributions:'Id', peerings:'VpcPeeringConnectionId'
};
const globalServices = new Set(['s3bk','zones','cfDistributions']);

function resourceKey(service,row) {
  let id=row[resourceIds[service]];
  if(service==='albs')id=id||row.LoadBalancerName;
  if(service==='tgs')id=id||row.TargetGroupName;
  if(service==='zones' && typeof id==='string')id=id.replace(/^\/hostedzone\//,'');
  if(service==='ecsServices')id=row.serviceArn || (row.clusterArn&&row.serviceName?row.clusterArn+'/'+row.serviceName:null);
  if(service==='wafAcls')id=row.ARN || row.WebACLArn || row.WebACLId || id;
  if(!id)return row;
  if(service==='peerings' && row.RequesterVpcInfo?.VpcId && row.AccepterVpcInfo?.VpcId){
    const peer=v=>[v.OwnerId||'',v.Region||'',v.VpcId];
    return JSON.stringify([id,peer(row.RequesterVpcInfo),peer(row.AccepterVpcInfo)]);
  }
  const region=globalServices.has(service)?'':row._region || row.Region || row.AvailabilityZone?.replace(/[a-z]$/,'') || '';
  return JSON.stringify([id,row.OwnerId || row.AccountId || row._accountId || '',region]);
}

// Overlapping pages and repeated regional copies of global inventories are common in folder imports.
export function uniqueMapInventory(inventory) {
  const result={};
  for(const [service,items] of Object.entries(inventory)){
    const byKey=new Map();
    for(const item of items)if(item && typeof item==='object')byKey.set(resourceKey(service,item),item);
    result[service]=byKey.size===items.length?items:[...byKey.values()];
  }
  return result;
}

export function mapCollectionState(ctx,service,resource={}) {
  if(!ctx._postureSources)return Array.isArray(ctx[service])?'complete':'unknown';
  const region=globalServices.has(service)?'':resource._region;
  const owner=resource.OwnerId || (resource._accountId==='default'?'':resource._accountId);
  const sources=ctx._postureSources.filter(s=>(!owner||!s.accountId||s.accountId===owner) &&
    (!region||region==='unknown'||!s.region||s.region===region));
  const known=sources.filter(s=>s.counts[service]!==undefined && !s.collectionIssues?.[collectionInput(service)]);
  return !known.length?'unknown':known.length===sources.length?'complete':'partial';
}

export function reportCount(ctx, service, rows, account = 'all') {
  const owner = account === 'all' ? '' : account;
  const state = mapCollectionState(ctx,service,{_accountId:owner});
  const count = rows.length;
  if (state === 'complete') return count;
  return count ? count+' (partial)' : 'Unknown';
}

export function getSubnetVisibility(ctx,subnet,table=ctx.subRT?.[subnet.SubnetId]) {
  if(ctx._postureSources && mapCollectionState(ctx,'rts',subnet)==='unknown')return 'Unknown';
  if(!Array.isArray(table?.Routes) || !sameResourceScope(table,subnet) || (table.VpcId && table.VpcId!==subnet.VpcId))return 'Unknown';
  const activeIgw=r=>typeof r?.GatewayId==='string' && r.GatewayId.startsWith('igw-') && (!r.State || r.State==='active');
  if(table.Routes.some(activeIgw))return 'Public';
  return table.Routes.some(r=>!r || typeof r!=='object' || !Object.keys(r).some(k=>k.endsWith('Id') || k.endsWith('Arn')))?'Unknown':'Private';
}

export function mapCountCollection(type) {return collectionKeys[type];}

export function getMapCollectionGaps(ctx) {
  const gaps=new Set();
  for(const source of ctx._postureSources||[])for(const [input,issue] of Object.entries(source.collectionIssues||{})){
    if(issue)gaps.add([source.accountId,source.region,input.replace(/^in_/,'')].filter(Boolean).join(' / '));
  }
  return [...gaps];
}

export function getMapResourceRows(ctx, type) {
  if (['Public','Private','Unknown'].includes(type)) {
    return (ctx.subnets || []).filter(sub => getSubnetVisibility(ctx,sub) === type);
  }
  if (type === 'Gateways' || type === 'Endpoints') {
    const gateways = Array.from((ctx.gwSet || buildGatewayIndex(ctx)).values());
    return type === 'Gateways' ? gateways : gateways.filter(g => g.type === 'VPCE').map(getMappedEndpoint);
  }
  return ctx[collectionKeys[type]] || [];
}

export function getPrivateZonesByVpc(zones) {
  const byVpc = new Map();
  for (const zone of zones) {
    if (!zone.Config?.PrivateZone) continue;
    const ids = new Set((zone.VPCs || []).map(v => v.VPCId || v.VpcId).filter(Boolean));
    for (const id of ids) {
      if (!byVpc.has(id)) byVpc.set(id, []);
      byVpc.get(id).push(zone);
    }
  }
  return byVpc;
}

export function indexZoneRecordSets(records) {
  const byZone = Object.create(null);
  for (const record of records) {
    const id = record.HostedZoneId?.replace(/^\/hostedzone\//, '');
    if (id) (byZone[id] ??= []).push(record);
  }
  return byZone;
}

export function getZoneRecordLabel(zone, loaded) {
  const reported = zone.ResourceRecordSetCount;
  if (reported != null && loaded !== reported) return loaded+' loaded / '+reported+' reported';
  return loaded+(loaded === 1 ? ' record set' : ' record sets')+(reported == null ? ' loaded' : '');
}
