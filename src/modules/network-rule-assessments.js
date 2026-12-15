import {directRules,state,related,withFlowVerdicts} from './network-rule-evidence.js';
import {relationshipRules} from './network-rule-relationships.js';
import {hasCollectionEvidence,sameResourceScope} from './posture-evidence.js';
import {resourceOverrideKey} from './utils.js';

const inventoryTypes = {
  instances:'EC2',rdsInstances:'RDS',volumes:'EBS',nacls:'NACL',subnets:'Subnet',
  sgs:'SG',rts:'Route Table',vpcs:'VPC',s3bk:'S3',lambdaFns:'Lambda',
  ecsServices:'ECS',ecacheClusters:'ElastiCache',redshiftClusters:'Redshift',
  cfDistributions:'CloudFront',peerings:'VPC Peering',wafAcls:'WAF',albs:'ALB'
};

const rules = [...directRules,...relationshipRules];
export const NETWORK_RULE_IDS = [...new Set(rules.flatMap(r => r.ids))];
const identities = {
  instances:'InstanceId',rdsInstances:'DBInstanceIdentifier',volumes:'VolumeId',nacls:'NetworkAclId',
  subnets:'SubnetId',sgs:'GroupId',rts:'RouteTableId',vpcs:'VpcId',s3bk:'Name',lambdaFns:'FunctionName',
  ecsServices:'serviceName',ecacheClusters:'CacheClusterId',redshiftClusters:'ClusterIdentifier',
  cfDistributions:'Id',peerings:'VpcPeeringConnectionId',wafAcls:'Id',albs:'LoadBalancerName'
};
function resourceId(collection, owner, control) {
  if (control === 'WAF-3') return owner.LoadBalancerArn;
  return owner[identities[collection]] || owner.WebACLId || owner.ARN || '';
}
function framework(control) {
  for (const group of ['WAF','ARCH','SOC2','PCI']) if (control.startsWith(group+'-')) return group;
  return 'CIS';
}
function scopeFor(owner,source) {
  return {_accountId:source?.accountId || owner._accountId || owner.OwnerId || '',
    _region:source?.region || owner._region || owner.Region || ''};
}
function result(control, resource, verdict, scope, message) {
  return {control,framework:framework(control),resource,status:verdict,...scope,...(message ? {message} : {})};
}
function addResourceRows(output,rule,ctx,source) {
  const scope = scopeFor({},source);
  const owners = related(ctx,rule.collection,scope) || [];
  const known = hasCollectionEvidence(ctx,rule.collection,scope);
  if (!owners.length) {
    const verdict = known && !(source?.counts[rule.collection] > 0) ? 'N/A' : 'UNKNOWN';
    for (const id of rule.ids) output.push(result(id,'',verdict,scope,verdict === 'UNKNOWN' ?
      'No usable '+rule.collection+' inventory for this scope.' : 'No applicable resources in this collection.'));
    return;
  }
  for (const owner of owners) {
    for (const id of rule.ids) {
      const resource = resourceId(rule.collection,owner,id);
      const verdict = resource ? state(rule.evaluate(owner,ctx,id)) : 'UNKNOWN';
      const inventoryKey = resourceOverrideKey(owner,inventoryTypes[rule.collection],resource);
      output.push(result(id,resource,verdict,{...scopeFor(owner,source),inventoryKey}));
    }
  }
}
function combineTags(rows,source) {
  const tags = rows.filter(row => row.control === 'SOC2-CC8.1');
  const states = new Set(tags.map(row => row.status));
  const verdict = ['FAIL','UNKNOWN','PASS','N/A'].find(s => states.has(s));
  const missing = tags.filter(r => r.status === 'FAIL').length;
  return result('SOC2-CC8.1','Multiple',verdict,scopeFor(tags[0] || {},source),
    missing ? missing+' resource(s) missing Name tags' : undefined);
}
function routeEvidenceForPeering(ctx) {
  return ctx.peeringRouteInventory || {rts:ctx.rts, _postureSources:ctx._postureSources};
}
function rowsForSource(ctx,source) {
  const rows = [];
  const scoped = source ? {...ctx,_postureSources:[source],peeringRouteInventory:routeEvidenceForPeering(ctx)} : ctx;
  for (const rule of rules) addResourceRows(rows,rule,scoped,source);
  return [...rows.filter(r => r.control !== 'SOC2-CC8.1'),combineTags(rows,source)];
}
export function assessNetworkRules(context) {
  const ctx = withFlowVerdicts(context);
  const scopes = context._postureSources?.length ? context._postureSources : [null];
  return scopes.flatMap(source => rowsForSource(ctx,source));
}

function indexMany(rows, keys) {
  const index = Object.create(null);
  for (const row of rows) for (const id of keys(row)) if (id) (index[id] ||= []).push(row);
  return index;
}
function routeIndexes(ctx) {
  const subRT = Object.create(null), pubSubs = new Set(), main = new Map();
  for (const rt of ctx.rts) for (const a of rt.Associations || []) {
    if (a.Main) main.set(rt.VpcId,rt);
    if (a.SubnetId) subRT[a.SubnetId] = rt;
  }
  for (const s of ctx.subnets) {
    const rt = subRT[s.SubnetId] ||= main.get(s.VpcId);
    if (rt?.Routes?.some(r => r.GatewayId?.startsWith('igw-') && r.State !== 'blackhole')) pubSubs.add(s.SubnetId);
  }
  return {subRT,pubSubs};
}
function networkScope(ctx,source) {
  const local = {...ctx,_postureSources:[source],peeringRouteInventory:routeEvidenceForPeering(ctx)};
  const scope = scopeFor({},source);
  const services = new Set([...Object.keys(identities),'kmsKeys','flowLogs','nats','vpces','snapshots']);
  for (const service of services) local[service] = related(local,service,scope) || [];
  return Object.assign(local,routeIndexes(local),{
    snapByVol:indexMany(local.snapshots,s => [s.VolumeId]),
    instBySub:indexMany(local.instances,i => [i.SubnetId]),
    lambdaBySub:indexMany(local.lambdaFns,f => f.VpcConfig?.SubnetIds || []),
    ecsBySub:indexMany(local.ecsServices,s => s.networkConfiguration?.awsvpcConfiguration?.subnets || [])
  });
}
export function getNetworkFindings(ctx,runChecks) {
  if (!ctx._postureSources?.length) return runChecks(ctx);
  const scoped = ctx._postureSources.length > 1 ? ctx._postureSources.map(source => networkScope(ctx,source)) : [ctx];
  return scoped.flatMap(source => confirmedNetworkFindings(source,runChecks(source)));
}
function confirmedNetworkFindings(ctx,findings) {
  const index = new Map();
  for (const f of findings) {
    const key = JSON.stringify([f.control,f.resource]);
    if (!index.has(key)) index.set(key,[]);
    index.get(key).push(f);
  }
  const emitted = new Set(), confirmed = [];
  for (const r of assessNetworkRules(ctx)) {
    if (r.status !== 'FAIL') continue;
    const key = JSON.stringify([r.control,r.resource]);
    const matches = (index.get(key) || []).filter(f => sameResourceScope(f,r));
    for (const f of matches) {
      const scopedKey = JSON.stringify([key,r._accountId,r._region,f.message]);
      if (emitted.has(scopedKey)) continue;
      emitted.add(scopedKey);
      confirmed.push({...f,_accountId:r._accountId,_region:r._region,
        ...(r.control === 'SOC2-CC8.1' ? {message:r.message,resourceName:r.message.split(' ')[0]+' resources'} : {})});
    }
  }
  return confirmed;
}
