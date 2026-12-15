import { esc } from './utils.js';
import { getSubnetVisibility, mapCollectionState } from './map-counts.js';
import { sameResourceScope } from './posture-evidence.js';

function countLabel(ctx,vpc,services,count) {
  const states=services.map(key=>mapCollectionState(ctx,key,vpc));
  if(states.every(state=>state==='complete'))return String(count);
  return count ? count+' loaded' : 'Unknown';
}

function resourceRow(type,id,record,metadata) {
  const name=record.Tags?.find(tag=>tag.Key==='Name')?.Value || id;
  const zoom=type==='Subnet'?' data-zoom-id="'+esc(id)+'"':'';
  return '<li><button type="button" class="vpc-resource" aria-label="'+esc(name)+'" data-detail-type="'+type+
    '" data-detail-id="'+esc(id)+'"'+zoom+'><span class="vpc-resource-name">'+esc(name)+'</span>'+
    '<span class="vpc-resource-meta">'+metadata+'</span></button></li>';
}

function subnetList(ctx,subnets) {
  return subnets.map(sub=>{
    const visibility=getSubnetVisibility(ctx,sub);
    const meta='<span class="vpc-visibility" data-visibility="'+visibility+'">'+visibility+
      '</span><span class="vpc-address">'+esc(sub.CidrBlock || sub.Ipv6CidrBlockAssociationSet?.[0]?.Ipv6CidrBlock || 'CIDR not reported')+'</span>';
    return resourceRow('Subnet',sub.SubnetId,sub,meta);
  }).join('');
}

function gatewayList(gateways) {
  return gateways.map(([type,id,g])=>{
    const hasName=g.Tags?.some(t=>t.Key==='Name' && t.Value && t.Value!==id);
    const kind=type==='NAT'?'NAT gateway':'Internet gateway';
    return resourceRow(type,id,g,'<span>'+kind+'</span>'+(hasName?'<span class="vpc-address">'+esc(id)+'</span>':''));
  }).join('');
}

function listSection(title,count,rows,section,summary='') {
  const empty=count==='0'?'None in this VPC.':'Inventory not available for this VPC.';
  const content=rows ? (summary?'<p class="vpc-distribution">'+summary+'</p>':'')+'<ul class="vpc-resource-list">'+rows+'</ul>' :
    '<p class="record-meta">'+empty+'</p>';
  return section(title,count,content,Boolean(rows));
}

function overview(vpc,securityGroups,instances,ui) {
  const state=vpc.State;
  const status=state?'<span class="vpc-state'+(state==='available'?' is-available':'')+'">'+esc(state)+'</span>':ui.value(null);
  return ui.section('Overview','', '<div class="vpc-overview">'+ui.facts([
    ['CIDR','<span class="vpc-address">'+ui.value(vpc.CidrBlock)+'</span>'],['State',status]
  ])+ui.facts([['Security groups',securityGroups],['EC2 instances',instances]])+'</div>',true);
}

export function renderVpcRecord(vpc,ctx,ui) {
  const scoped=rows=>(rows||[]).filter(r=>sameResourceScope(vpc,r));
  const subnets=scoped(ctx.subnets).filter(s=>s.VpcId===vpc.VpcId), subnetIds=new Set(subnets.map(s=>s.SubnetId));
  const gateways=[
    ...scoped(ctx.igws).filter(g=>g.Attachments?.some(a=>a.VpcId===vpc.VpcId)).map(g=>['IGW',g.InternetGatewayId,g]),
    ...scoped(ctx.nats).filter(g=>g.VpcId===vpc.VpcId).map(g=>['NAT',g.NatGatewayId,g])
  ];
  const securityGroups=scoped(ctx.sgs).filter(s=>s.VpcId===vpc.VpcId);
  const instances=scoped(ctx.instances).filter(i=>i.VpcId?i.VpcId===vpc.VpcId:subnetIds.has(i.SubnetId));
  const counts={Public:0,Private:0,Unknown:0};
  for(const s of subnets)counts[getSubnetVisibility(ctx,s)]++;
  const summary=Object.entries(counts).filter(([,n])=>n).map(([k,n])=>n+' '+(k==='Unknown'?'with unknown visibility':k.toLowerCase())).join(' · ');
  const parts=[overview(vpc,countLabel(ctx,vpc,['sgs'],securityGroups.length),countLabel(ctx,vpc,['instances'],instances.length),ui),
    listSection('Subnets',countLabel(ctx,vpc,['subnets'],subnets.length),subnetList(ctx,subnets),ui.section,summary),
    listSection('Gateways',countLabel(ctx,vpc,['igws','nats'],gateways.length),gatewayList(gateways),ui.section)];
  const logs=scoped(ctx.flowLogsByVpc?.[vpc.VpcId]);
  if(logs.length)parts.push(ui.section('Flow logs',logs.length,ui.facts(logs.map(log=>[
    log.FlowLogId||'Flow log',ui.value(log.TrafficType)+' → '+ui.value(log.LogDestinationType)])),true));
  return parts.join('');
}
