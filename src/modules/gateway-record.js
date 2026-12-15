import { getMapTopology } from './map-topology.js';
import { clsGw, esc, gn } from './utils.js';

// Map routes can reference a gateway even when its own collection was not imported.
export function buildGatewayIndex({rts=[], igws=[], nats=[], vpces=[], tgwAttachments=[]}) {
  const gateways = new Map();
  function add(id, type, vpcId, record) {
    if (typeof id !== 'string' || !id.trim() || id === 'local') return;
    const gateway = gateways.get(id) || {id, type, vpcId: vpcId || 'unk'};
    if (record) {
      gateway.record = record;
      if (vpcId) gateway.vpcId = vpcId;
      gateway.attachedVpcId = vpcId;
    } else {
      gateway.vpcId = vpcId || 'unk';
    }
    gateways.set(id, gateway);
  }
  for (const table of rts) {
    for (const route of table.Routes || []) {
      if (!route || (route.State && route.State!=='active')) continue;
      if (typeof route.GatewayId === 'string') add(route.GatewayId, clsGw(route.GatewayId), table.VpcId);
      add(route.EgressOnlyInternetGatewayId, 'EIGW', table.VpcId);
      add(route.LocalGatewayId, 'LGW', table.VpcId);
      add(route.NatGatewayId, 'NAT', table.VpcId);
      add(route.VpcEndpointId, 'VPCE', table.VpcId);
      add(route.TransitGatewayId, 'TGW', 'shared');
      add(route.VpcPeeringConnectionId, 'PCX', 'shared');
    }
  }
  for (const a of tgwAttachments) if(a.ResourceType==='vpc' && a.ResourceId && a.State==='available') add(a.TransitGatewayId,'TGW','shared');
  for (const g of igws) add(g.InternetGatewayId, 'IGW', g.Attachments?.[0]?.VpcId, g);
  for (const g of nats) add(g.NatGatewayId, 'NAT', g.VpcId, g);
  for (const g of vpces) add(g.VpcEndpointId, 'VPCE', g.VpcId, g);
  return gateways;
}

export function getMappedEndpoint(gateway) {
  if (gateway.record?.VpcId) return gateway.record;
  return {...gateway.record, VpcEndpointId:gateway.id, VpcId:gateway.vpcId === 'unk' ? undefined : gateway.vpcId};
}

const resourceKeys = {
  IGW:['igws','InternetGatewayId'], NAT:['nats','NatGatewayId'],
  PCX:['peerings','VpcPeeringConnectionId'], VPCE:['vpces','VpcEndpointId']
};

function findGateway(id, type, lookup) {
  const keys = resourceKeys[type];
  return keys && lookup[keys[0]]?.find(item => item[keys[1]] === id);
}

export function getGatewayLabel(id,type,lookup) {
  let record = findGateway(id,type,lookup);
  if (type === 'VGW') record = lookup.vpns?.filter(v => v.VpnGatewayId === id).at(-1);
  if (type === 'TGW') record = lookup.tgwAttachments?.find(a => a.TransitGatewayId === id);
  return record ? gn(record,id) : esc(id);
}

function getVpcLabel(id, lookup, ui) {
  const vpc = lookup.vpcs?.find(item => item.VpcId === id);
  return vpc ? gn(vpc, id) : ui.value(id);
}

function getRouteTarget(route) {
  return route.GatewayId || route.NatGatewayId || route.TransitGatewayId || route.VpcPeeringConnectionId ||
    route.VpcEndpointId || route.EgressOnlyInternetGatewayId || route.NetworkInterfaceId || route.InstanceId ||
    route.LocalGatewayId || route.CarrierGatewayId || route.CoreNetworkArn;
}

function group(title, content) {
  return '<div class="record-group"><h3>'+title+'</h3>'+content+'</div>';
}

function optionalFields(fields, ui) {
  return ui.facts(fields.filter(([,value]) => value != null && value !== '').map(([label,value]) => [label,ui.value(value)]));
}

function renderAddresses(addresses, ui) {
  return (addresses || []).map((address,index) => {
    const body = optionalFields([['Public IP',address.PublicIp],['Private IP',address.PrivateIp],
      ['Elastic IP allocation',address.AllocationId]], ui);
    return addresses.length > 1 ? group('Address '+(index+1),body) : body;
  }).join('');
}

function peeringEndpoint(label,endpoint,vpcs,ui) {
  if (!endpoint) return '';
  const matches = vpcs.filter(v=>v.VpcId === endpoint.VpcId &&
    (!endpoint.OwnerId || !(v.OwnerId || v._accountId) || endpoint.OwnerId === (v.OwnerId || v._accountId)) &&
    (!endpoint.Region || !v._region || endpoint.Region === v._region));
  const name = matches.length === 1 && matches[0].Tags?.find(tag=>tag.Key === 'Name')?.Value;
  const fields = [['Name',name],['VPC ID',endpoint.VpcId],['CIDR',endpoint.CidrBlock],['Account',endpoint.OwnerId],['Region',endpoint.Region]];
  const body = fields.filter(([,v])=>v).map(([key,v])=>[key,'<button type="button" class="record-link copyable" data-copy="'+
    esc(v)+'" title="Copy '+esc(key)+'">'+esc(v)+'</button>']);
  return ui.section(label,'',body.length ? ui.facts(body) : ui.value(null),true);
}

function peeringOverview(record,vpcs,ui) {
  const status = typeof record.Status === 'string' ? record.Status : record.Status?.Code;
  const header = ui.section('VPC peering','',ui.facts([['Status',ui.value(status)]]),true);
  return header+peeringEndpoint('Requester VPC',record.RequesterVpcInfo,vpcs,ui)+peeringEndpoint('Accepter VPC',record.AccepterVpcInfo,vpcs,ui);
}

function renderVpcAttachments(attachments,lookup,ui) {
  if (!Array.isArray(attachments)) return ui.section('VPC attachments','',ui.value(null),true);
  const rows=attachments.map(a=>{
    const label=getVpcLabel(a.VpcId,lookup,ui);
    const id=a.VpcId && label!==esc(a.VpcId) ? '<span class="gateway-resource-id">'+esc(a.VpcId)+'</span>' : '';
    const active=['available','attached'].includes(a.State);
    return '<tr><td><strong>'+label+'</strong>'+id+'</td><td><span class="gateway-state'+(active?' is-available':'')+'">'+ui.value(a.State)+'</span></td></tr>';
  }).join('');
  const content=rows ? '<table class="gateway-attachments"><thead><tr><th scope="col">VPC</th><th scope="col">State</th></tr></thead><tbody>'+rows+'</tbody></table>' :
    '<p class="record-meta">No VPC attachments.</p>';
  return ui.section('VPC attachments',attachments.length,content,true);
}

function gatewayOverview(record, id, type, lookup, ui) {
  if (!record) return '';
  if (type === 'IGW') return renderVpcAttachments(record.Attachments,lookup,ui);
  if (type === 'PCX') return peeringOverview(record,lookup.vpcs || [],ui);
  const fields = type === 'NAT' ? [['Connectivity',record.ConnectivityType],['Subnet',record.SubnetId]] :
    [['Endpoint type',record.VpcEndpointType],['Service',record.ServiceName]];
  const network = [['State',ui.value(record.State)],...fields.filter(([,v])=>v).map(([k,v])=>[k,ui.value(v)])];
  if (record.VpcId) network.push(['VPC',getVpcLabel(record.VpcId,lookup,ui)]);
  return ui.section(type === 'NAT' ? 'NAT gateway' : 'VPC endpoint','',ui.facts(network),true);
}

function renderAssociations(id, type, lookup, ui) {
  if (type === 'VGW') {
    const vpns = (lookup.vpns || []).filter(vpn => vpn.VpnGatewayId === id);
    const body = vpns.map(vpn => group(gn(vpn,vpn.VpnConnectionId),optionalFields([
      ['ID',vpn.VpnConnectionId],['State',vpn.State],['Customer gateway',vpn.CustomerGatewayId],['Type',vpn.Type]],ui))).join('');
    return vpns.length ? ui.section('VPN Connections',vpns.length,body,true) : '';
  }
  if (type !== 'TGW') return '';
  const attachments = (lookup.tgwAttachments || []).filter(item => item.TransitGatewayId === id);
  const body = attachments.map(item => {
    const resource = item.ResourceType === 'vpc' && item.ResourceId ?
      '<button type="button" class="record-link" data-act="vpc" data-id="'+esc(item.ResourceId)+'">'+getVpcLabel(item.ResourceId,lookup,ui)+'</button>' : ui.value(item.ResourceId);
    const fields = [['Resource',resource],['Type',ui.value(item.ResourceType)],['State',ui.value(item.State)]];
    if (item.Association?.TransitGatewayRouteTableId) fields.push(['Route table',ui.value(item.Association.TransitGatewayRouteTableId)]);
    return '<div class="record-group">'+ui.facts(fields)+'</div>';
  }).join('');
  return attachments.length ? ui.section('TGW Attachments',attachments.length,body,true) : '';
}

function renderTarget(target, id, type, lookup, ui) {
  if (target === id) return '<strong>'+esc(type)+' (this gateway)</strong>';
  if (!target || target === 'local') return ui.value(target);
  const supported = {nat:'NAT',tgw:'TGW',igw:'IGW',vgw:'VGW',vpce:'VPCE',pcx:'PCX'};
  const otherType = supported[target.split('-')[0]];
  if (!otherType) return ui.value(target);
  const record = findGateway(target,otherType,lookup);
  const name = record?.Tags?.find(t => t.Key === 'Name')?.Value;
  const named = name && name !== target;
  const label = named ? esc(name)+'<span class="gateway-resource-id">'+esc(target)+'</span>' : esc(target);
  return '<button type="button" class="record-link dp-link" aria-label="'+esc(named?name+' ('+target+')':target)+'" data-gwid="'+esc(target)+'" data-gwtype="'+otherType+'">'+label+'</button>';
}

function renderRouteTables(id,type,lookup,ui) {
  const tables = (lookup.rts || []).filter(table=>table.Routes?.some(route=>getRouteTarget(route)===id));
  const body = tables.map(table=>{
    const name = table.Tags?.find(tag=>tag.Key==='Name')?.Value;
    const rows = (table.Routes || []).map(route=>{
      const target=getRouteTarget(route);
      const state=route.State && route.State!=='active' ? '<span class="gateway-route-state">'+esc(route.State)+'</span>' : '';
      return '<tr'+(target===id?' data-current-gateway':'')+'><td class="gateway-destination">'+ui.value(route.DestinationCidrBlock ||
        route.DestinationIpv6CidrBlock || route.DestinationPrefixListId)+'</td><td>'+renderTarget(target,id,type,lookup,ui)+state+'</td></tr>';
    }).join('');
    const label = name && name !== table.RouteTableId ? esc(name)+'<span class="gateway-resource-id gateway-route-id">'+ui.value(table.RouteTableId)+'</span>' : ui.value(table.RouteTableId);
    return '<div class="gateway-route-group"><h4>'+label+'</h4><table class="gateway-routes"><colgroup><col class="gateway-destination-column"><col></colgroup>'+
      '<thead><tr><th scope="col">Destination</th><th scope="col">Target</th></tr></thead><tbody>'+rows+'</tbody></table></div>';
  }).join('');
  return tables.length ? ui.section('Route Tables',tables.length,body,false) : '';
}

function renderSubnets(id, lookup, ui) {
  const connected = new Set(getMapTopology(lookup).routes
    .filter(([,target]) => target === id).map(([subnetId]) => subnetId));
  const subnets = (lookup.subnets || []).filter(sub => connected.has(sub.SubnetId));
  const rows = subnets.map(sub=>{
    const meta = [lookup.pubSubs?.has(sub.SubnetId) ? 'Public' : 'Private',esc(sub.CidrBlock),getVpcLabel(sub.VpcId,lookup,ui)];
    return '<li><button type="button" class="record-link" data-act="sub" data-id="'+esc(sub.SubnetId)+'">'+
      gn(sub,sub.SubnetId)+'</button><span class="record-meta">'+meta.filter(Boolean).join(' · ')+'</span></li>';
  }).join('');
  return subnets.length ? ui.section('Connected Subnets',subnets.length,'<ul class="record-relations">'+rows+'</ul>',false) : '';
}

export function renderGatewayRecord(id,type,lookup,apis,ui) {
  const record = findGateway(id,type,lookup);
  const tags = (record?.Tags || []).filter(t => t.Key !== 'Name');
  const addresses = record?.NatGatewayAddresses || [];
  const sections = [gatewayOverview(record,id,type,lookup,ui),renderAssociations(id,type,lookup,ui)];
  if (addresses.length) sections.push(ui.section('IP addresses',addresses.length,renderAddresses(addresses,ui),true));
  if (apis.length) sections.push(ui.section('API gateways',apis.length,ui.facts(apis.map(api=>[
    api.name || api.id || 'API',ui.value(api.endpointConfiguration?.types?.join(', '))])),true));
  sections.push(renderRouteTables(id,type,lookup,ui),renderSubnets(id,lookup,ui));
  if (tags.length) sections.push(ui.section('Tags',tags.length,'<div class="gateway-tags">'+ui.facts(tags.map(t=>[t.Key,ui.value(t.Value)]))+'</div>',false));
  const content = sections.join('') || ui.section('Gateway','',ui.facts([['Type',ui.value(type)],['ID',ui.value(id)]]),true);
  return '<div class="resource-detail-sections network-record">'+content+'</div>';
}
