import {getVolumeBackupCoverage} from './recovery-rules.js';
import {NA,all,list,ingress,egress,related} from './network-rule-evidence.js';

const rules = [];
const rule = (collection, ids, evaluate) => rules.push({collection,ids:ids.split('|'),evaluate});
export const relationshipRules = rules;
function routeTable(sub,ctx) {
  const tables = related(ctx,'rts',sub)?.filter(rt => rt.VpcId === sub.VpcId);
  return tables?.find(rt => rt.Associations?.some(a => a.SubnetId === sub.SubnetId)) ??
    tables?.find(rt => rt.Associations?.some(a => a.Main === true));
}
function igw(routes) {
  if (!Array.isArray(routes)) return null;
  if (routes.some(r => r.GatewayId?.startsWith('igw-') && r.State === 'active')) return true;
  if (routes.some(r => !r || !r.State && r.GatewayId?.startsWith('igw-') ||
    !Object.keys(r).some(key => key.endsWith('Id') && key !== 'DestinationPrefixListId'))) return null;
  return false;
}
function isPublic(inst,ctx) {
  const sub = related(ctx,'subnets',inst)?.find(s => s.SubnetId === inst.SubnetId);
  return sub ? igw(routeTable(sub,ctx)?.Routes) : null;
}
function privateIntent(sub) {
  if (!Array.isArray(sub.Tags)) return null;
  return sub.Tags.some(tag => ['network','tier'].includes(String(tag.Key).toLowerCase()) &&
    String(tag.Value).toLowerCase() === 'private');
}
function groupChecks(ctx,owner,ids,test) {
  const groups = related(ctx,'sgs',owner);
  if (!groups || !Array.isArray(ids)) return null;
  return all(ids.map(id => {
    const sg = id && groups.find(row => row.GroupId === id);
    return sg ? test(sg) : null;
  }));
}
function vpcSubnets(v,ctx) { return related(ctx,'subnets',v)?.filter(s => s.VpcId === v.VpcId); }
function multipleZones(subs) {
  const zones = new Set(subs.map(s => s?.AvailabilityZone).filter(Boolean));
  return zones.size > 1 ? true : subs.every(s => s?.AvailabilityZone) ? false : null;
}
function usesSubnet(ctx,sub) {
  const sets = [['instances',i => i.SubnetId === sub.SubnetId],
    ['lambdaFns',f => f.VpcConfig?.SubnetIds?.includes(sub.SubnetId)],
    ['ecsServices',s => s.networkConfiguration?.awsvpcConfiguration?.subnets?.includes(sub.SubnetId)]];
  const evidence = sets.map(([service,test]) => related(ctx,service,sub)?.some(test));
  return evidence.includes(true) ? true : evidence.every(v => v === false) ? false : null;
}
function associatedWaf(alb,ctx) {
  if (alb.Type && alb.Type !== 'application') return NA;
  if (!alb.LoadBalancerArn) return null;
  const acls = related(ctx,'wafAcls',alb);
  if (!acls) return null;
  if (acls.some(a => a.ResourceArns?.includes(alb.LoadBalancerArn))) return true;
  return acls.every(a => Array.isArray(a.ResourceArns)) ? false : null;
}
function named(r,field) {
  if (!Array.isArray(r[field])) return null;
  return r[field].some(t => t.Key === 'Name' && typeof t.Value === 'string' && t.Value.trim());
}
rule('subnets','NET-1',(s,ctx) => {
  const intent = privateIntent(s);
  if (!intent) return intent === false ? NA : null;
  const publicRoute = igw(routeTable(s,ctx)?.Routes);
  return publicRoute == null ? null : !publicRoute;
});
rule('subnets','ARCH-N1',(s,ctx) => s.MapPublicIpOnLaunch === true ? igw(routeTable(s,ctx)?.Routes) :
  s.MapPublicIpOnLaunch === false ? NA : null);
rule('subnets','ARCH-N2',(s,ctx) => {
  const routes = routeTable(s,ctx)?.Routes, publicRoute = igw(routes);
  if (publicRoute === true) return NA;
  if (publicRoute == null) return null;
  const used = usesSubnet(ctx,s);
  if (!used) return used === false ? NA : null;
  const egressRoutes = routes.filter(r => r.NatGatewayId || r.GatewayId?.startsWith('vpce-'));
  if (egressRoutes.some(r => r.State === 'active')) return true;
  return egressRoutes.every(r => r.State === 'blackhole') ? false : null;
});
rule('vpcs','ARCH-N3',(v,ctx) => {
  const subs = vpcSubnets(v,ctx);
  return !subs ? null : subs.length > 1 ? multipleZones(subs) : NA;
});
rule('sgs','ARCH-N5',(sg,ctx) => {
  if (!sg.GroupName) return null;
  if (sg.GroupName === 'default') return NA;
  const inst = related(ctx,'instances',sg);
  if (inst?.some(i => i.SecurityGroups?.some(g => g.GroupId === sg.GroupId))) return egress(sg);
  return inst?.every(i => Array.isArray(i.SecurityGroups)) ? NA : null;
});
rule('instances','ARCH-C1|SOC2-CC6.8',(i,ctx,control) => {
  const pub = isPublic(i,ctx);
  if (!pub) return pub === false ? NA : null;
  return groupChecks(ctx,i,i.SecurityGroups?.map(g => g.GroupId),control === 'ARCH-C1' ? sg => ingress(sg) : egress);
});
rule('instances','ARCH-C2',(i,ctx) => {
  const volumes = related(ctx,'volumes',i);
  if (!Array.isArray(i.BlockDeviceMappings)) return null;
  const mapping = i.BlockDeviceMappings.filter(b => b.Ebs);
  if (!mapping.length) return NA;
  return all(mapping.map(b => {
    const v = volumes?.find(v => v.VolumeId && v.VolumeId === b.Ebs.VolumeId);
    return typeof v?.Encrypted === 'boolean' ? v.Encrypted : null;
  }));
});
rule('lambdaFns','ARCH-C3',(f,ctx) => {
  const ids = f.VpcConfig?.SubnetIds;
  if (!Array.isArray(ids)) return null;
  if (!ids.length) return NA;
  const subs = related(ctx,'subnets',f);
  return multipleZones(ids.map(id => subs?.find(s => s.SubnetId === id)));
});
rule('volumes','ARCH-S2|SOC2-A1.3',(v,ctx) => {
  if (!v.State) return null;
  if (v.State !== 'in-use') return NA;
  return getVolumeBackupCoverage(ctx,v,v.VolumeId).covered;
});
rule('albs','ARCH-E1',(a,ctx) => {
  if (!a.Scheme) return null;
  if (a.Scheme !== 'internet-facing') return NA;
  if (!a.DNSName) return null;
  const distributions = related(ctx,'cfDistributions',a);
  if (distributions?.some(d => d.Origins?.Items?.some(o => o.DomainName === a.DNSName))) return true;
  return distributions?.every(d => Array.isArray(d.Origins?.Items) && d.Origins.Items.every(o => o.DomainName)) ? false : null;
});
rule('vpcs','ARCH-G1',(v,ctx) => {
  const subs = vpcSubnets(v,ctx), nats = related(ctx,'nats',v)?.filter(n => n.VpcId === v.VpcId);
  if (!subs || !nats) return null;
  if (!nats.length || subs.length <= 2) return NA;
  return multipleZones(nats.map(n => subs.find(s => s.SubnetId === n.SubnetId)));
});
rule('vpcs','ARCH-G2',(v,ctx) => {
  const instances = related(ctx,'instances',v), functions = related(ctx,'lambdaFns',v);
  if (!instances?.some(i => i.VpcId === v.VpcId) && !functions?.some(f => f.VpcConfig?.VpcId === v.VpcId))
    return instances && functions ? NA : null;
  const endpoints = related(ctx,'vpces',v)?.filter(e => e.VpcId === v.VpcId);
  if (endpoints?.some(e => /\.s3$/.test(e.ServiceName) && e.VpcEndpointType === 'Gateway')) return true;
  return endpoints?.every(e => e.ServiceName && (!/\.s3$/.test(e.ServiceName) || e.VpcEndpointType)) ? false : null;
});
export function getPeeringRouteState(ctx, peering, side) {
  if (!side?.VpcId || !peering.VpcPeeringConnectionId) return null;
  const tables = related(ctx.peeringRouteInventory || ctx,'rts',{...peering,...side})?.filter(rt => rt.VpcId === side.VpcId);
  if (!tables?.length) return null;
  const routes = tables.flatMap(table => Array.isArray(table.Routes) ? table.Routes : [])
    .filter(route => route?.VpcPeeringConnectionId === peering.VpcPeeringConnectionId);
  if (routes.some(route => route.State === 'active')) return true;
  if (routes.some(route => route.State !== 'blackhole')) return null;
  return tables.every(table => Array.isArray(table.Routes)) ? false : null;
}
rule('peerings','ARCH-X1',(p,ctx) => {
  if (!p.Status?.Code) return null;
  if (p.Status.Code !== 'active') return NA;
  return all([p.RequesterVpcInfo,p.AccepterVpcInfo].map(side => getPeeringRouteState(ctx,p,side)));
});
rule('albs','WAF-3',associatedWaf);
rule('albs','PCI-6.4.1',(a,ctx) => !a.Scheme ? null : a.Scheme === 'internet-facing' ? associatedWaf(a,ctx) : NA);
rule('vpcs','SOC2-CC6.6',(v,ctx) => {
  const acls = related(ctx,'nacls',v)?.filter(a => a.VpcId === v.VpcId);
  if (acls?.some(a => a.IsDefault === false)) return true;
  return acls?.length && acls.every(a => a.IsDefault === true) ? false : null;
});
rule('vpcs','SOC2-PI1.1',(v,ctx) => {
  const subs = vpcSubnets(v,ctx), tables = related(ctx,'rts',v)?.filter(t => t.VpcId === v.VpcId);
  if (!subs) return null;
  if (subs.length < 2) return NA;
  if (tables?.some(t => Array.isArray(t.Associations) && !t.Associations.some(a => a.Main))) return true;
  return tables?.length && tables.every(t => t.Associations?.some(a => a.Main)) ? false : null;
});
rule('rdsInstances','PCI-1.3.2',(db,ctx) => groupChecks(ctx,db,db.VpcSecurityGroups?.map(g => g.VpcSecurityGroupId),egress));
rule('instances','PCI-2.2.1',(i,ctx) => groupChecks(ctx,i,i.SecurityGroups?.map(g => g.GroupId),s => s.GroupName ? s.GroupName !== 'default' : null));
rule('sgs','PCI-1.3.4',(sg,ctx) => {
  const instances = related(ctx,'instances',sg);
  if (!instances) return null;
  const uses = instances.filter(i => i.SecurityGroups?.some(g => g.GroupId === sg.GroupId));
  const labels = uses.map(i => isPublic(i,ctx));
  if (labels.includes(true) && labels.includes(false)) return false;
  if (labels.includes(null) || instances.some(i => !Array.isArray(i.SecurityGroups))) return null;
  return uses.length ? true : NA;
});
rule('instances','SOC2-CC8.1',r => named(r,'Tags'));
rule('rdsInstances','SOC2-CC8.1',r => named(r,'TagList'));
