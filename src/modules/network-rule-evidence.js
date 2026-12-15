import { getBucketLogging, getBucketVersioning, getVpcFlowLogStates, sameResourceScope, hasCollectionEvidence } from './posture-evidence.js';
import { EOL_RUNTIMES } from './constants.js';

export const NA = 'N/A';
export const state = value => value === true ? 'PASS' : value === false ? 'FAIL' : value === NA ? NA : 'UNKNOWN';
export const all = values => values.includes(false) ? false : values.some(v => v == null) ? null : true;
export const predicate = (value, test) => value == null ? null : test(value);
const bool = value => typeof value === 'boolean' ? value : null;
const number = (value, test) => Number.isFinite(value) && value >= 0 ? test(value) : null;
const choice = (value, good, bad) => good.includes(value) ? true : bad.includes(value) ? false : null;
export const list = (rows, test) => Array.isArray(rows) ? all(rows.map(row => row ? test(row) : null)) : null;
export function related(ctx,service,owner) {
  const rows = (ctx[service] || []).filter(row => {
    if (!row || typeof row !== 'object') return false;
    if (service === 'cfDistributions' && row._region === 'global')
      return sameResourceScope({...row,_region:undefined},owner);
    return sameResourceScope(row,owner);
  });
  if (hasCollectionEvidence(ctx,service,owner)) return rows;
  // Older saved contexts tracked completeness only for posture inputs. Retain their actual rows.
  return rows.length && ctx._postureSources?.every(s => !Object.hasOwn(s,'collectionIssues')) ? rows : null;
}

const ranges = [['IpRanges','CidrIp'],['Ipv6Ranges','CidrIpv6'],['UserIdGroupPairs','GroupId'],['PrefixListIds','PrefixListId']];
function safeSources(p) {
  if (Array.isArray(p.IpRanges) && p.IpRanges.some(r => r?.CidrIp === '0.0.0.0/0') ||
      Array.isArray(p.Ipv6Ranges) && p.Ipv6Ranges.some(r => r?.CidrIpv6 === '::/0')) return false;
  const supplied = ranges.filter(([field]) => Object.hasOwn(p,field));
  return supplied.length && supplied.every(([field,id]) => Array.isArray(p[field]) && p[field].every(r => typeof r?.[id] === 'string' && r[id].length)) ? true : null;
}
function safePermission(p, ports) {
  if (p.IpProtocol == null) return null;
  const proto = String(p.IpProtocol);
  if (proto !== '-1') {
    if (!ports || !['6','17','tcp','udp'].includes(proto)) return true;
    if (!Number.isFinite(p.FromPort) || !Number.isFinite(p.ToPort)) return null;
    if (!ports.some(port => p.FromPort <= port && port <= p.ToPort)) return true;
  }
  return safeSources(p);
}

export const ingress = (sg, ports) => list(sg.IpPermissions, p => safePermission(p, ports));
export const egress = sg => list(sg.IpPermissionsEgress, p => safePermission(p));
function safeAclEntry(e) {
  if (e.Egress === true || e.RuleAction === 'deny') return true;
  if (e.Egress !== false || e.RuleAction !== 'allow' || !e.Protocol || !(e.CidrBlock || e.Ipv6CidrBlock)) return null;
  if (e.CidrBlock !== '0.0.0.0/0' && e.Ipv6CidrBlock !== '::/0') return true;
  if (String(e.Protocol) === '-1') return false;
  if (!['6','17'].includes(String(e.Protocol))) return true;
  if (!Number.isFinite(e.PortRange?.From) || !Number.isFinite(e.PortRange?.To)) return null;
  return ![22,3389].some(port => e.PortRange.From <= port && e.PortRange.To >= port);
}

export function noBroadPeering(r) {
  const dest = r.DestinationCidrBlock || r.DestinationIpv6CidrBlock || r.DestinationPrefixListId;
  if (!dest) return null;
  if (!['0.0.0.0/0','::/0'].includes(dest)) return true;
  if (r.VpcPeeringConnectionId) return false;
  return Object.keys(r).some(key => key !== 'DestinationPrefixListId' && key.endsWith('Id') && r[key]) ? true : null;
}

function bucketCrypto(b) {
  const evidence = b.ServerSideEncryption ?? b.BucketEncryption ?? b.ServerSideEncryptionConfiguration;
  if (typeof evidence === 'boolean') return evidence;
  const rules = evidence?.Rules ?? evidence?.ServerSideEncryptionConfiguration ?? evidence;
  if (!Array.isArray(rules) || !rules.length) return null;
  return rules.some(r => ['AES256','aws:kms','aws:kms:dsse'].includes(
    (r.ApplyServerSideEncryptionByDefault ?? r.ServerSideEncryptionByDefault)?.SSEAlgorithm)) ? true : null;
}

function runtime(fn) {
  if (fn.PackageType === 'Image') return NA;
  return typeof fn.Runtime === 'string' && fn.Runtime.length ? !EOL_RUNTIMES.has(fn.Runtime) : null;
}
function rdsHa(db) {
  if (db.DBInstanceClass?.includes('.micro')) return NA;
  if (!db.DBInstanceClass && db.MultiAZ !== true) return null;
  return bool(db.MultiAZ);
}
function wafRule(r) { return r.Type === 'RATE_BASED' || !!r.Statement?.RateBasedStatement; }
function wafRate(acl) {
  if (!Array.isArray(acl.Rules)) return null;
  if (!acl.Rules.length) return NA;
  if (acl.Rules.some(r => r && wafRule(r))) return true;
  return acl.Rules.every(r => r && (r.Type || r.Statement && Object.keys(r.Statement).length)) ? false : null;
}
function tls(alb) {
  if (!alb.Scheme) return null;
  if (alb.Scheme !== 'internet-facing' || alb.Type && alb.Type !== 'application') return NA;
  if (!Array.isArray(alb.Listeners)) return null;
  if (alb.Listeners.some(l => l?.Protocol === 'HTTPS')) return true;
  return alb.Listeners.every(l => ['HTTP','HTTPS','TCP','TLS','UDP','TCP_UDP'].includes(l?.Protocol)) ? false : null;
}
function keyOwner(db, ctx) {
  if (db.StorageEncrypted === false) return NA;
  if (db.StorageEncrypted !== true || !db.KmsKeyId) return null;
  if (/(^|[:/])alias\/aws\/rds$/.test(db.KmsKeyId)) return false;
  const key = related(ctx,'kmsKeys',db)?.find(k => [k.KeyId,k.KeyArn,k.Arn].some(id => id && id === db.KmsKeyId));
  return choice(key?.KeyManager, ['CUSTOMER'], ['AWS']);
}
const controls = [];
export function declare(collection, ids, evaluate) {
  controls.push({collection, ids:ids.split('|'), evaluate});
}
export const directRules = controls;
const boolean = (service, ids, field, good = true) =>
  declare(service, ids, r => bool(r[field]) === null ? null : r[field] === good);
const dbPorts = [3306,5432,1433,1521,6379,27017];

declare('sgs','CIS 5.2',r => ingress(r,[22]));
declare('sgs','CIS 5.3',r => ingress(r,[3389]));
declare('sgs','SOC2-CC6.1',r => ingress(r,[22,3389,...dbPorts]));
declare('sgs','PCI-1.3.1',r => ingress(r,[...dbPorts,5439]));
declare('sgs','NET-2',r => ingress(r));
declare('sgs','PCI-7.2.1',r => !r.GroupName ? null : r.GroupName === 'default' ? NA : ingress(r));
declare('sgs','CIS 5.4',r => !r.GroupName ? null : r.GroupName !== 'default' ? NA :
  all([list(r.IpPermissions,()=>false),list(r.IpPermissionsEgress,()=>false)]));
declare('sgs','SOC2-CC6.3',r => !r.GroupName ? null : r.GroupName !== 'default' ? NA : list(r.IpPermissions,()=>false));
declare('nacls','CIS 5.1',r => list(r.Entries,safeAclEntry));
declare('rts','CIS 5.5',r => list(r.Routes,noBroadPeering));
declare('instances','CKV_AWS_79',r => choice(r.MetadataOptions?.HttpTokens,['required'],['optional']));
declare('s3bk','CKV_AWS_21',getBucketVersioning);
declare('s3bk','CKV_AWS_18',getBucketLogging);
declare('rdsInstances','CKV_AWS_26',r => number(r.BackupRetentionPeriod,v => v >= 7));
declare('lambdaFns','CKV_AWS_45',r => {
  if (!r.Environment?.Variables || typeof r.Environment.Variables !== 'object') return null;
  if (!Object.keys(r.Environment.Variables).length) return NA;
  return Object.hasOwn(r,'KMSKeyArn') ? !!r.KMSKeyArn : null;
});
declare('lambdaFns','CKV_AWS_50',r => choice(r.TracingConfig?.Mode,['Active'],['PassThrough']));
declare('wafAcls','WAF-1',r => Array.isArray(r.Rules) ? r.Rules.length > 0 : null);
declare('wafAcls','WAF-2',wafRate);
declare('wafAcls','WAF-4',r => r.DefaultAction?.Allow ? false : r.DefaultAction?.Block ? true :
  choice(r.DefaultAction?.Type,['BLOCK'],['ALLOW']));
boolean('rdsInstances','ARCH-D1|PCI-11.3.1','PubliclyAccessible',false);
declare('rdsInstances','ARCH-D2|SOC2-A1.2',rdsHa);
boolean('rdsInstances','ARCH-D3|PCI-3.4.1','StorageEncrypted');
declare('ecacheClusters','ARCH-D4',r => r.CacheNodeType?.includes('.micro') ? NA :
  number(r.NumCacheNodes,v => v > 1 ? true : v === 1 && r.CacheNodeType ? false : null));
boolean('ecacheClusters','ARCH-D6|PCI-3.4.1','AtRestEncryptionEnabled');
boolean('ecacheClusters','SOC2-C1.3|PCI-2.3.1','TransitEncryptionEnabled');
boolean('redshiftClusters','ARCH-D5','Encrypted');
boolean('redshiftClusters','ARCH-D7|PCI-11.3.1','PubliclyAccessible',false);
declare('s3bk','ARCH-S1|SOC2-C1.1|PCI-3.4.1',bucketCrypto);
declare('lambdaFns','ARCH-C4|SOC2-CC6.10|PCI-6.3.1',runtime);
declare('lambdaFns','ARCH-C5',r => number(r.Timeout,v => v <= 300 ? true :
  r.DeadLetterConfig && typeof r.DeadLetterConfig === 'object' && !Array.isArray(r.DeadLetterConfig) ? !!r.DeadLetterConfig.TargetArn : null));
declare('cfDistributions','ARCH-E2|SOC2-CC7.3|PCI-4.2.1',r => choice(r.DefaultCacheBehavior?.ViewerProtocolPolicy,
  ['redirect-to-https','https-only'],['allow-all']));
declare('ecsServices','ARCH-C6',r => number(r.desiredCount,v => v === 0 ? NA : number(r.runningCount,n => n > 0)));
declare('ecsServices','SOC2-A1.4',r => number(r.desiredCount,v => v === 0 ? NA : number(r.runningCount,n => n >= v)));
declare('albs','PCI-4.2.1|SOC2-CC6.7',tls);
declare('volumes','SOC2-C1.2|PCI-3.4.1',r => r.State === 'in-use' ? bool(r.Encrypted) : r.State ? NA : null);
declare('rdsInstances','PCI-3.5.1',keyOwner);
declare('vpcs','CKV_AWS_126|SOC2-CC7.2|PCI-10.2.1',(v,ctx) => {
  const verdict = ctx.flowVerdicts.get(v);
  return verdict === 'PASS' ? true : verdict === 'FAIL' ? false : null;
});

export function withFlowVerdicts(ctx) {
  return {...ctx, flowVerdicts:getVpcFlowLogStates(ctx)};
}
