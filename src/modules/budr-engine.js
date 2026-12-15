import { sameResourceScope } from './posture-evidence.js';
import { recoveryInventory } from './recovery-rules.js';
// Backup, Uptime & Disaster Recovery (BUDR) assessment engine
// Evaluates backup coverage, HA configuration, and DR readiness
// Extracted from index.html for modularization

import { resourceOverrideKey } from './utils.js';

// --- Transitional window references ---
// _classificationData and runClassificationEngine live in the governance region
// of index.html and have not been extracted to a module yet. During this
// transition period we access them via window globals. Once the governance
// module is extracted, replace these with proper imports.
function _getClassificationData() { return window._classificationData || []; }
function _runClassificationEngine(ctx) { if (typeof window.runClassificationEngine === 'function') window.runClassificationEngine(ctx); }

// === BUDR: BACKUP, UPTIME, DISASTER RECOVERY ===
const _BUDR_STRATEGY={hot:'Hot',warm:'Warm',pilot:'Pilot Light',cold:'Cold'};
const _BUDR_STRATEGY_ORDER={hot:0,warm:1,pilot:2,cold:3};
const _BUDR_STRATEGY_LEGEND=[
  {k:'critical',label:'Critical (Hot)',color:'#ef4444',icon:'🔴',desc:'Active-active - full replica running at all times. Near-zero RTO & RPO.'},
  {k:'high',label:'High (Warm)',color:'#f59e0b',icon:'🟡',desc:'Scaled-down replica running. Scale up on failover. Minutes to recover.'},
  {k:'medium',label:'Medium (Pilot Light)',color:'#6366f1',icon:'🟣',desc:'Data replicated continuously, compute stopped. Spin up on failover. ~10-30 min.'},
  {k:'low',label:'Low (Cold)',color:'#64748b',icon:'⚪',desc:'Backups only, no standby. Rebuild from scratch. Hours to recover.'}
];
const _BUDR_RTO_RPO={
  unknown:{rto:'Unknown',rpo:'Unknown',tier:'unknown',strategy:'unknown'},
  rds_multi_az:{rto:'~5 min',rpo:'~1 min',tier:'protected',strategy:'warm'},
  rds_single_backup:{rto:'~30 min',rpo:'~24 hr',tier:'partial',strategy:'pilot'},
  rds_no_backup:{rto:'~8 hr',rpo:'total loss',tier:'at_risk',strategy:'cold'},
  rds_aurora:{rto:'<30 sec',rpo:'~5 min (PITR)',tier:'protected',strategy:'hot'},
  ec2_asg:{rto:'~3 min',rpo:'0 (stateless)',tier:'protected',strategy:'warm'},
  ec2_ami_snap:{rto:'~15 min',rpo:'~7 days',tier:'partial',strategy:'pilot'},
  ec2_standalone:{rto:'~8 hr',rpo:'total loss',tier:'at_risk',strategy:'cold'},
  ecs_multi:{rto:'~1 min',rpo:'0 (stateless)',tier:'protected',strategy:'hot'},
  ecs_single:{rto:'~5 min',rpo:'0 (stateless)',tier:'partial',strategy:'warm'},
  lambda:{rto:'0 (managed)',rpo:'0 (stateless)',tier:'protected',strategy:'hot'},
  ecache_multi:{rto:'~2 min',rpo:'~seconds',tier:'protected',strategy:'warm'},
  ecache_single:{rto:'~15 min',rpo:'~7 days',tier:'partial',strategy:'pilot'},
  ecache_no_snap:{rto:'~15 min',rpo:'total loss',tier:'at_risk',strategy:'cold'},
  redshift_snap:{rto:'~30 min',rpo:'~8 hr',tier:'partial',strategy:'pilot'},
  redshift_multi:{rto:'~15 min',rpo:'~5 min',tier:'protected',strategy:'warm'},
  redshift_none:{rto:'~8 hr',rpo:'total loss',tier:'at_risk',strategy:'cold'},
  alb_multi_az:{rto:'0 (managed)',rpo:'N/A',tier:'protected',strategy:'hot'},
  alb_single_az:{rto:'~5 min',rpo:'N/A',tier:'partial',strategy:'warm'},
  s3:{rto:'0 (managed)',rpo:'0 (durable)',tier:'protected',strategy:'hot'},
  s3_versioned:{rto:'0 (managed)',rpo:'0 (versioned)',tier:'protected',strategy:'hot'},
  s3_unversioned:{rto:'0 (managed)',rpo:'total loss',tier:'at_risk',strategy:'cold'},
  s3_mfa_delete:{rto:'0 (managed)',rpo:'0 (immutable)',tier:'protected',strategy:'hot'},
  ebs_snap:{rto:'~15 min',rpo:'~7 days',tier:'partial',strategy:'pilot'},
  ebs_no_snap:{rto:'~8 hr',rpo:'total loss',tier:'at_risk',strategy:'cold'}
};
// Estimated minutes for each BUDR profile (for tier compliance comparison)
// rtoWhy/rpoWhy: justification for estimated values
const _BUDR_EST_MINUTES={
  rds_multi_az:{rto:5,rpo:1,rtoWhy:'Multi-AZ automatic failover completes in 1-2 min; DNS propagation adds ~3 min',rpoWhy:'Synchronous replication to standby - data loss limited to in-flight transactions (~seconds)'},
  rds_single_backup:{rto:30,rpo:1440,rtoWhy:'Restore from automated snapshot requires instance provisioning + data load (~20-30 min)',rpoWhy:'Automated backups run daily - worst case RPO is 24 hours since last backup window'},
  rds_no_backup:{rto:480,rpo:Infinity,rtoWhy:'No backups - requires manual rebuild from application layer or external source',rpoWhy:'No backup mechanism configured - all data since creation is unrecoverable'},
  rds_aurora:{rto:0.5,rpo:5,rtoWhy:'Aurora automatic failover promotes read replica in <30 sec; DNS TTL is 5 sec',rpoWhy:'Aurora replicates 6 copies across 3 AZs - RPO limited to last committed transaction (~seconds)'},
  ec2_asg:{rto:3,rpo:0,rtoWhy:'ASG detects failure via health check (1-2 min) and launches replacement from AMI (~1-2 min)',rpoWhy:'Stateless compute - no persistent data on instance; state lives in external stores'},
  ec2_ami_snap:{rto:15,rpo:10080,rtoWhy:'Manual AMI launch + EBS restore from snapshot (~10-15 min depending on volume size)',rpoWhy:'Snapshot frequency is typically weekly - worst case RPO is 7 days since last snapshot'},
  ec2_standalone:{rto:480,rpo:Infinity,rtoWhy:'No AMI/snapshot - requires full OS install, config, and application deployment from scratch',rpoWhy:'No backup mechanism - local EBS data is unrecoverable if instance or volume is lost'},
  ecs_multi:{rto:1,rpo:0,rtoWhy:'ECS service scheduler replaces failed tasks in ~30-60 sec from container image',rpoWhy:'Stateless containers - no persistent data; state lives in external stores (RDS, S3, etc.)'},
  ecs_single:{rto:5,rpo:0,rtoWhy:'Single task replacement takes ~2-5 min including image pull and health check',rpoWhy:'Stateless containers - no persistent data; state lives in external stores'},
  lambda:{rto:0,rpo:0,rtoWhy:'Fully managed - AWS handles all availability; cold start adds <1 sec latency',rpoWhy:'Stateless execution - no persistent data; code stored in S3 with versioning'},
  ecache_multi:{rto:2,rpo:0.1,rtoWhy:'Multi-AZ auto-failover promotes replica in 1-2 min; DNS endpoint updates automatically',rpoWhy:'Async replication lag is typically <100ms - data loss limited to replication lag'},
  ecache_single:{rto:15,rpo:10080,rtoWhy:'Restore from snapshot requires new cluster provisioning + data load (~10-15 min)',rpoWhy:'Snapshot frequency is typically daily/weekly - worst case RPO equals snapshot interval'},
  ecache_no_snap:{rto:15,rpo:Infinity,rtoWhy:'New cluster provisioning takes ~10-15 min but cache starts cold (empty)',rpoWhy:'No snapshots - entire cache contents are lost; must be rebuilt from source of truth'},
  redshift_snap:{rto:30,rpo:1440,rtoWhy:'Restore from snapshot creates new cluster (~20-30 min depending on data size)',rpoWhy:'Automated snapshots run every 8 hours by default - worst case RPO is snapshot interval'},
  redshift_multi:{rto:15,rpo:5,rtoWhy:'Multi-node cluster redistributes work to surviving nodes (~10-15 min recovery)',rpoWhy:'Synchronous replication across nodes - RPO limited to in-flight queries (~minutes)'},
  redshift_none:{rto:480,rpo:Infinity,rtoWhy:'No snapshots - requires full data reload from S3/source systems (hours to days)',rpoWhy:'No backup mechanism - all warehouse data is unrecoverable'},
  alb_multi_az:{rto:0,rpo:0,rtoWhy:'Fully managed multi-AZ - AWS handles node replacement transparently',rpoWhy:'Stateless load balancer - no data to lose; config stored in AWS control plane'},
  alb_single_az:{rto:5,rpo:0,rtoWhy:'Single-AZ ALB may need DNS failover if AZ goes down (~3-5 min)',rpoWhy:'Stateless load balancer - no data to lose'},
  s3:{rto:0,rpo:0,rtoWhy:'11 nines durability - service is always available across 3+ AZs',rpoWhy:'Objects replicated across multiple AZs automatically'},
  s3_versioned:{rto:0,rpo:0,rtoWhy:'Versioned objects can be restored to any previous version instantly',rpoWhy:'Every object change creates a new version - zero data loss possible'},
  s3_unversioned:{rto:0,rpo:Infinity,rtoWhy:'Bucket is always available, but deleted/overwritten objects cannot be recovered',rpoWhy:'No versioning - overwrites and deletes are permanent and unrecoverable'},
  s3_mfa_delete:{rto:0,rpo:0,rtoWhy:'MFA Delete prevents accidental deletion - objects recoverable from versions',rpoWhy:'Versioning + MFA Delete = immutable storage; data cannot be accidentally lost'},
  ebs_snap:{rto:15,rpo:10080,rtoWhy:'Create new volume from snapshot + attach to instance (~10-15 min)',rpoWhy:'Snapshot frequency is typically weekly - worst case RPO is 7 days since last snapshot'},
  ebs_no_snap:{rto:480,rpo:Infinity,rtoWhy:'No snapshots - volume data is unrecoverable if volume fails (rare but possible)',rpoWhy:'No backup mechanism - all volume data is permanently lost on failure'}
};
// Classification tier targets in minutes (from compliance policy)
const _TIER_TARGETS={
  critical:{rto:240,rpo:60,rtoLabel:'2-4 hours',rpoLabel:'Hourly'},
  high:{rto:480,rpo:360,rtoLabel:'4-8 hours',rpoLabel:'6 hours'},
  medium:{rto:720,rpo:1440,rtoLabel:'12 hours',rpoLabel:'Daily'},
  low:{rto:1440,rpo:10080,rtoLabel:'24 hours',rpoLabel:'Weekly'}
};
// Compare estimated restore capability vs tier target - returns compliance status
function _budrTierCompliance(profileKey,classTier){
  if(!profileKey||!classTier)return{status:'unknown',issues:[]};
  const est=_BUDR_EST_MINUTES[profileKey];const target=_TIER_TARGETS[classTier];
  if(!est||!target)return{status:'unknown',issues:[]};
  const issues=[];
  if(est.rpo===Infinity)issues.push({field:'RPO',severity:'critical',msg:'No backup - RPO unrecoverable (target: '+target.rpoLabel+')'});
  else if(est.rpo>target.rpo)issues.push({field:'RPO',severity:'warning',msg:'Est. RPO ~'+_fmtMin(est.rpo)+' exceeds '+classTier+' target of '+target.rpoLabel});
  if(est.rto>target.rto)issues.push({field:'RTO',severity:'warning',msg:'Est. RTO ~'+_fmtMin(est.rto)+' exceeds '+classTier+' target of '+target.rtoLabel});
  const status=issues.some(function(i){return i.severity==='critical'})?'fail':issues.length?'warn':'pass';
  return{status:status,issues:issues,estRto:est.rto,estRpo:est.rpo,targetRto:target.rto,targetRpo:target.rpo,rtoWhy:est.rtoWhy||'',rpoWhy:est.rpoWhy||''};
}
function _fmtMin(m){if(m===0)return '0';if(m===Infinity)return '∞';if(m<60)return Math.round(m)+' min';if(m<1440)return Math.round(m/60*10)/10+' hr';return Math.round(m/1440*10)/10+' days'}

// --- Module state ---
// Exported as both underscore (backward compat with inline code) and clean names.
// Use setter functions to reassign from outside the module.
let budrFindings=[];
let budrAssessments=[];
let budrOverrides={};
function setBudrFindings(v) { budrFindings = v; }
function setBudrAssessments(v) { budrAssessments = v; }
function setBudrOverrides(v) { budrOverrides = v; }

let budrRuleResults = [];
let assessedContext;

function getRecoveryScope(ctx,raw,type,id,onlyOwner) {
  const overrideKey = resourceOverrideKey(raw,type,id);
  const [account,region] = JSON.parse(overrideKey);
  const subnetId = raw.SubnetId || raw.networkConfiguration?.awsvpcConfiguration?.subnets?.[0];
  let vpcId = raw.VpcId || raw.DBSubnetGroup?.VpcId || raw.VpcConfig?.VpcId || '';
  if (!vpcId && subnetId) {
    const matches = (ctx.subnets || []).filter(s => s.SubnetId === subnetId && sameResourceScope(raw,s));
    const vpcs = [...new Set(matches.map(s => s.VpcId).filter(Boolean))];
    if (vpcs.length === 1) vpcId = vpcs[0];
  }
  return { overrideKey, account: account || onlyOwner, region, vpcId };
}

function recordRecoveryRule(rule,resource,resourceName,scope,findings) {
  const row = {...rule, framework:'BUDR', resource, resourceName,
    resourceType:scope.type,_accountId:scope.account, _region:scope.region, _vpcId:scope.vpcId || ''};
  budrRuleResults.push(row);
  if (rule.status === 'FAIL') findings.push(row);
}

function recordInventoryCoverage(ctx,findings) {
  for (const source of ctx._postureSources || []) {
    const scope = { account:source.accountId, region:source.region };
    const rules = new Map(), assessable = [];
    for (const [service,type,,,controls] of recoveryInventory) {
      const count = source.counts?.[service];
      const status = count == null ? 'UNKNOWN' : count === 0 ? 'N/A' : 'PRESENT';
      if (type !== 'EBS') assessable.push(status);
      if (status !== 'PRESENT') for (const id of controls) rules.set(id,status);
    }
    const incomplete = assessable.includes('UNKNOWN'), empty = assessable.every(s => s === 'N/A');
    if (incomplete || empty) for (const id of ['TIER-RTO','TIER-RPO']) rules.set(id,incomplete ? 'UNKNOWN' : 'N/A');
    for (const [id,status] of rules) {
      const message = status === 'UNKNOWN' ? 'Resource inventory was not collected for this scope.' : 'Inventory returned no resources.';
      recordRecoveryRule({control:'BUDR-'+id,status,message},'','',scope,findings);
    }
  }
}

function runBUDRChecks(ctx) {
  const findings = [], assessments = [];
  const owners = new Set((ctx.vpcs || []).map(v => v._accountId || v.OwnerId).filter(id => id && id !== 'default'));
  const onlyOwner = owners.size === 1 ? [...owners][0] : '';
  budrRuleResults = [];
  for (const [service,type,getId,evaluate] of recoveryInventory) {
    for (const raw of ctx[service] || []) {
      if (!raw || !getId(raw) || (type === 'RDS' && raw.ReadReplicaSourceDBInstanceIdentifier)) continue;
      const id = getId(raw), scope = getRecoveryScope(ctx,raw,type,id,onlyOwner);
      scope.type=type;
      const name = (raw.Tags || raw.tags || []).find(t => t.Key === 'Name')?.Value || id;
      const {profile,signals,rules} = evaluate(raw,ctx);
      for (const rule of rules) recordRecoveryRule(rule,id,name,scope,findings);
      if (profile) assessments.push({type,id,name,...scope,profile:_BUDR_RTO_RPO[profile],signals});
    }
  }
  budrFindings = findings;
  budrAssessments = assessments;
  _enrichBudrWithClassification(ctx,findings);
  recordInventoryCoverage(ctx,findings);
  assessedContext = ctx;
  return findings;
}

export function assessRecoveryRules(ctx) {
  if (ctx !== assessedContext) runBUDRChecks(ctx);
  return budrRuleResults;
}

function _enrichBudrWithClassification(ctx,findings){
  // Run classification if not already done
  // NOTE: _classificationData and runClassificationEngine are from the governance
  // region (not yet extracted). Access via window globals during transition.
  if(ctx) _runClassificationEngine(ctx);
  const classData = _getClassificationData();
  // Build lookup by resource id/name (type-qualified keys take priority to avoid cross-type collisions)
  const classMap=new Map();
  classData.forEach(function(c){classMap.set(c.overrideKey||resourceOverrideKey(c,c.type,c.id),c)});
  // Enrich each BUDR assessment
  budrAssessments.forEach(function(a){
    const cls=classMap.get(a.overrideKey||resourceOverrideKey(a,a.type,a.id));
    a.classTier=cls?cls.tier:'low';
    a.classVpcName=cls?cls.vpcName:'';
    // Find which profile key this assessment uses
    let profileKey=null;
    for(let k in _BUDR_RTO_RPO){if(_BUDR_RTO_RPO[k]===a.profile){profileKey=k;break}}
    a.profileKey=profileKey;
    a.compliance=_budrTierCompliance(profileKey,a.classTier);
    for (const field of ['RTO','RPO']) {
      const issue = a.compliance.issues.find(i => i.field === field);
      const unknown = a.compliance.status === 'unknown';
      const na = field === 'RPO' && a.profile.rpo === 'N/A';
      const status = na ? 'N/A' : unknown ? 'UNKNOWN' : issue ? 'FAIL' : 'PASS';
      const message = issue ? issue.msg+' ['+a.classTier+' tier]' : unknown ? 'Recovery time or target could not be assessed.' : '';
      const remediation = !issue ? '' : field === 'RPO' ? 'Configure automated backups to meet '+a.classTier+' RPO target' :
        'Improve HA/DR strategy to meet '+a.classTier+' RTO target';
      recordRecoveryRule({control:'BUDR-TIER-'+field,status,message,remediation,
        severity:issue?.severity === 'critical' ? 'CRITICAL' : 'HIGH'},a.id,a.name,a,findings);
    }
    // Apply manual override if present
    const ov=_budrOverrideFor(a);
    if(ov){
      a.overridden=true;
      a.autoProfile={strategy:a.profile.strategy,rto:a.profile.rto,rpo:a.profile.rpo,tier:a.profile.tier};
      a.profile=Object.assign({},a.profile);
      if(ov.strategy){
        a.profile=Object.assign({},a.profile);
        const sm={critical:'hot',high:'warm',medium:'pilot',low:'cold'};
        const tm={critical:'protected',high:'protected',medium:'partial',low:'at_risk'};
        a.profile.strategy=sm[ov.strategy]||ov.strategy;
        a.profile.tier=tm[ov.strategy]||a.profile.tier;
      }
      if(ov.rto) a.profile.rto=ov.rto;
      if(ov.rpo) a.profile.rpo=ov.rpo;
    }
  });
}
function _budrOverrideFor(a) {
  const own=Object.prototype.hasOwnProperty;
  const key=a.overrideKey||resourceOverrideKey(a,a.type,a.id);
  const unique=new Set(budrAssessments.filter(r=>r.id===a.id).map(r=>r.overrideKey||resourceOverrideKey(r,r.type,r.id))).size===1;
  const value=own.call(budrOverrides,key)?budrOverrides[key]:unique&&own.call(budrOverrides,a.id)?budrOverrides[a.id]:null;
  return value&&typeof value==='object'&&!Array.isArray(value)&&(!value.strategy||['critical','high','medium','low','hot','warm','pilot','cold'].includes(value.strategy))?value:null;
}
export function resetBUDROverride(overrideKey) {
  delete budrOverrides[overrideKey];
  const row=budrAssessments.find(r=>(r.overrideKey||resourceOverrideKey(r,r.type,r.id))===overrideKey);
  if(row&&new Set(budrAssessments.filter(r=>r.id===row.id).map(r=>r.overrideKey||resourceOverrideKey(r,r.type,r.id))).size===1)
    delete budrOverrides[row.id];
  _reapplyBUDROverrides();
}
function _reapplyBUDROverrides(){
  budrAssessments.forEach(function(a){
    // Restore auto values first
    if(a.autoProfile){
      a.profile=Object.assign({},a.profile);
      a.profile.strategy=a.autoProfile.strategy;
      a.profile.rto=a.autoProfile.rto;
      a.profile.rpo=a.autoProfile.rpo;
      a.profile.tier=a.autoProfile.tier;
      a.overridden=false;
    }
    const ov=_budrOverrideFor(a);
    if(ov){
      a.overridden=true;
      if(!a.autoProfile)a.autoProfile={strategy:a.profile.strategy,rto:a.profile.rto,rpo:a.profile.rpo,tier:a.profile.tier};
      a.profile=Object.assign({},a.profile);
      if(ov.strategy){
        const sm={critical:'hot',high:'warm',medium:'pilot',low:'cold'};
        const tm={critical:'protected',high:'protected',medium:'partial',low:'at_risk'};
        a.profile.strategy=sm[ov.strategy]||ov.strategy;
        a.profile.tier=tm[ov.strategy]||a.profile.tier;
      }
      if(ov.rto)a.profile.rto=ov.rto;
      if(ov.rpo)a.profile.rpo=ov.rpo;
    }
  });
}
function _getBUDRTierCounts(){
  const counts={protected:0,partial:0,at_risk:0};
  budrAssessments.forEach(a=>{
    if(a.profile)counts[a.profile.tier]=(counts[a.profile.tier]||0)+1;
  });
  return counts;
}
function _getBudrComplianceCounts(){
  const counts={pass:0,warn:0,fail:0,unknown:0};
  budrAssessments.forEach(function(a){
    const s=a.compliance?a.compliance.status:'unknown';
    counts[s]=(counts[s]||0)+1;
  });
  return counts;
}

// === Exports ===
// Constants
export {
  _BUDR_STRATEGY,
  _BUDR_STRATEGY_ORDER,
  _BUDR_STRATEGY_LEGEND,
  _BUDR_RTO_RPO,
  _BUDR_EST_MINUTES,
  _TIER_TARGETS
};

// Functions
export {
  runBUDRChecks,
  _budrTierCompliance,
  _fmtMin,
  _enrichBudrWithClassification,
  _reapplyBUDROverrides,
  _getBUDRTierCounts,
  _getBudrComplianceCounts
};

// State - clean names + setters
export {
  budrFindings,
  budrAssessments,
  budrOverrides,
  setBudrFindings,
  setBudrAssessments,
  setBudrOverrides
};

// Backward-compat aliases for inline code that references underscore names.
// ES module `export let` bindings are live, so these getters stay current.
export {
  budrFindings as _budrFindings,
  budrAssessments as _budrAssessments,
  budrOverrides as _budrOverrides
};

// Window bridge: expose mutable state to app-core.js via live bindings
if (typeof window !== 'undefined') {
  Object.defineProperty(window, '_budrFindings', {
    get() { return budrFindings; },
    set(v) { budrFindings = v; },
    configurable: true
  });
  Object.defineProperty(window, '_budrAssessments', {
    get() { return budrAssessments; },
    set(v) { budrAssessments = v; },
    configurable: true
  });
  Object.defineProperty(window, '_budrOverrides', {
    get() { return budrOverrides; },
    set(v) { budrOverrides = v; },
    configurable: true
  });
}
