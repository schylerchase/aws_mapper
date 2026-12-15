function owner(row) {
  return row?.OwnerId || (row?._accountId !== 'default' && row?._accountId) || '';
}
function region(row) {
  return row?.Region || (row?._region !== 'unknown' && row?._region) || '';
}
function sameScope(a,b) {
  return (!owner(a)||!owner(b)||owner(a)===owner(b)) && (!region(a)||!region(b)||region(a)===region(b));
}

export function hasOverlappingNetworkIds(ctx) {
  for (const [rows,key] of [[ctx.vpcs,'VpcId'],[ctx.subnets,'SubnetId'],[ctx.igws,'InternetGatewayId'],[ctx.nats,'NatGatewayId'],[ctx.vpces,'VpcEndpointId']]) {
    const first=new Map();
    for(const row of rows || []){
      if(!row?.[key])continue;
      if(first.has(row[key])&&!sameScope(first.get(row[key]),row))return true;
      first.set(row[key],row);
    }
  }
  return false;
}

function effectiveTables(ctx) {
  const explicit=new Map(), mains=new Map(), subRT=Object.create(null);
  for(const rt of ctx.rts || [])for(const assoc of rt.Associations || []){
    if(assoc.AssociationState?.State && assoc.AssociationState.State!=='associated')continue;
    const by=assoc.SubnetId?explicit:mains, id=assoc.SubnetId || (assoc.Main&&rt.VpcId);
    if(id)by.set(id,[...(by.get(id)||[]),rt]);
  }
  for(const sub of ctx.subnets || []){
    const applicable=list=>(list||[]).filter(rt=>rt.VpcId===sub.VpcId && sameScope(rt,sub));
    const matched=applicable(explicit.get(sub.SubnetId));
    const choices=matched.length?matched:applicable(mains.get(sub.VpcId));
    if(choices.length===1 && Array.isArray(choices[0].Routes))subRT[sub.SubnetId]=choices[0];
  }
  return subRT;
}

function activePeerings(ctx, vpcs) {
  const byId=new Map();
  for(const p of ctx.peerings || []){
    const endpoints=[p.RequesterVpcInfo,p.AccepterVpcInfo];
    if(!p.VpcPeeringConnectionId || p.Status?.Code!=='active' || !endpoints.every(e=>e?.VpcId &&
      vpcs.has(e.VpcId) && sameScope(vpcs.get(e.VpcId),e)))continue;
    byId.set(p.VpcPeeringConnectionId,p);
  }
  return [...byId.values()];
}

export function getRouteGatewayId(route) {
  if(route?.State && route.State!=='active')return '';
  const id=route?.GatewayId || route?.NatGatewayId || route?.TransitGatewayId || route?.VpcPeeringConnectionId ||
    route?.EgressOnlyInternetGatewayId || route?.LocalGatewayId || route?.VpcEndpointId;
  return typeof id==='string' && id!=='local' ? id : '';
}

function getOwnership(ctx,vpcs) {
  const owned=new Map(), internet=new Set(), conflicting=new Set();
  function add(id,vid,row){
    if(!id || !vid || !vpcs.has(vid) || !sameScope(row,vpcs.get(vid)))return;
    if(owned.has(id)&&owned.get(id)!==vid)conflicting.add(id);
    owned.set(id,vid);
  }
  for(const g of ctx.igws || [])for(const a of g.Attachments || []){
    if(a.State && !['available','attached'].includes(a.State))continue;
    add(g.InternetGatewayId,a.VpcId,g);
    if(owned.get(g.InternetGatewayId)===a.VpcId)internet.add(g.InternetGatewayId);
  }
  for(const n of ctx.nats || [])if(!n.State||n.State==='available')add(n.NatGatewayId,n.VpcId,n);
  for(const id of conflicting){owned.delete(id);internet.delete(id)}
  return {owned,internet:[...internet]};
}

function usableTarget(id,sub,known,owned,peers) {
  if(!id)return false;
  const entry=known.get(id);
  if(!entry)return true;
  if(id.startsWith('pcx-')){
    const p=peers.get(id);
    return !!p && [p.RequesterVpcInfo?.VpcId,p.AccepterVpcInfo?.VpcId].includes(sub.VpcId);
  }
  return owned.get(id)===sub.VpcId && sameScope(entry,sub);
}

export function getMapTopology(ctx) {
  const vpcs=new Map((ctx.vpcs||[]).map(v=>[v.VpcId,v])), subRT=effectiveTables(ctx);
  const {owned,internet}=getOwnership(ctx,vpcs), peerings=activePeerings(ctx,vpcs);
  const peers=new Map(peerings.map(p=>[p.VpcPeeringConnectionId,p])), known=new Map();
  for(const [list,key] of [[ctx.igws,'InternetGatewayId'],[ctx.nats,'NatGatewayId'],[ctx.peerings,'VpcPeeringConnectionId']])
    for(const r of list || [])known.set(r[key],r);
  const routes=new Map(),attachments=new Map(), put=(map,a,b)=>map.set(JSON.stringify([a,b]),[a,b]);
  for(const s of ctx.subnets||[])for(const r of subRT[s.SubnetId]?.Routes||[]){
    const target=getRouteGatewayId(r);
    if(!usableTarget(target,s,known,owned,peers))continue;
    put(routes,s.SubnetId,target);
    if(r.TransitGatewayId)put(attachments,s.VpcId,target);
  }
  for(const a of ctx.tgwAttachments || []){
    const v=vpcs.get(a.ResourceId);
    if(a.State==='available' && a.ResourceType==='vpc' && v && a.TransitGatewayId &&
      sameScope(v,{OwnerId:a.ResourceOwnerId,Region:a._region}))put(attachments,v.VpcId,a.TransitGatewayId);
  }
  return {subRT,routes:[...routes.values()],peerings,attachments:[...attachments.values()],gateways:[...owned].map(([id,vid])=>[vid,id]),internet};
}
