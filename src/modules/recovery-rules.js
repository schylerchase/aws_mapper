import { getBucketVersioning, hasCollectionEvidence, sameResourceScope } from './posture-evidence.js';

const knownBool = value => typeof value === 'boolean' ? value : null;
const count = value => Number.isInteger(value) && value >= 0 ? value : null;
const positive = value => count(value) === null ? null : value > 0;
const atLeastTwo = value => count(value) === null ? null : value >= 2;
const statusOf = value => value === null ? 'UNKNOWN' : value ? 'PASS' : 'FAIL';

function result(control, value, severity, message, remediation, applies = true) {
  const status = applies === false ? 'N/A' : applies === null ? 'UNKNOWN' : statusOf(value);
  return { control: 'BUDR-' + control, status, severity,
    message: status === 'FAIL' ? message : status === 'UNKNOWN' ? 'Insufficient collection evidence.' : '',
    remediation: status === 'FAIL' ? remediation : '' };
}

function rds(db) {
  const multi = knownBool(db.MultiAZ), backup = positive(db.BackupRetentionPeriod);
  const nonMicro = db.DBInstanceClass ? !db.DBInstanceClass.includes('.micro') : null;
  const deleted = knownBool(db.DeletionProtection);
  let profile = 'unknown';
  if (backup === false) profile = 'rds_no_backup';
  if (backup && multi !== null) profile = multi ? 'rds_multi_az' : 'rds_single_backup';
  if (backup && multi && db.Engine?.startsWith('aurora')) {
    const restore = Date.parse(db.LatestRestorableTime);
    profile = db.ReadReplicaDBInstanceIdentifiers?.length && restore <= Date.now() ? 'rds_aurora' : 'unknown';
  }
  const replica=Boolean(db.ReadReplicaSourceDBInstanceIdentifier);
  if(replica && backup!==true)profile='unknown';
  const backupEvidence=replica && backup===false?null:backup;
  const appliesDR = replica || nonMicro === false || backup === false ? false : nonMicro === true && backup === true ? true : null;
  return { profile, signals: { Replica: replica, MultiAZ: multi, Backup: backup, Encrypted: knownBool(db.StorageEncrypted),
    DeletionProtection: deleted, ReadReplicas: db.ReadReplicaDBInstanceIdentifiers?.length, PITR: db.LatestRestorableTime ? true : backup===false ? false : null },
    rules: [
      result('HA-1',multi,'MEDIUM','RDS not Multi-AZ - single point of failure','Enable Multi-AZ for automatic failover'),
      result('BAK-1',backupEvidence,'CRITICAL','RDS has no automated backups (retention=0)','Set BackupRetentionPeriod to at least 7 days'),
      result('DR-1',multi,'HIGH','RDS single-AZ with backups only - extended RTO on AZ failure','Enable Multi-AZ or create cross-region read replica',appliesDR),
      result('DEL-1',deleted,'MEDIUM','RDS deletion protection disabled','Enable DeletionProtection to prevent accidental deletion',nonMicro)
    ] };
}

export function getVolumeBackupCoverage(ctx, resource, id) {
  if (!hasCollectionEvidence(ctx,'snapshots',resource)) return { covered: null };
  const snapshots = (ctx.snapByVol?.[id] || (ctx.snapshots || []).filter(s => s.VolumeId === id))
    .filter(s => sameResourceScope(resource,s));
  const completed = snapshots.filter(s => s.State === 'completed');
  if (!completed.length) {
    const unknownState = snapshots.some(s => !['pending','error','recoverable','recovering'].includes(s.State));
    const unassigned = ctx.snapshots?.some(s => !s.VolumeId && sameResourceScope(resource,s));
    return { covered: unknownState || unassigned ? null : false };
  }
  const times = completed.map(s => Date.parse(s.StartTime)).filter(t => Number.isFinite(t) && t <= Date.now());
  return { covered: true, time: times.length === completed.length ? Math.max(...times) : null };
}

function instanceCoverage(ctx, inst) {
  const mappings = Array.isArray(inst.BlockDeviceMappings) ? inst.BlockDeviceMappings : [];
  const disks = mappings.filter(b => !b?.VirtualName || b.Ebs);
  const ids = disks.map(b => b?.Ebs?.VolumeId).filter(id => typeof id==='string' && id.trim());
  const incomplete = disks.length !== ids.length;
  const coverage = ids.map(id => getVolumeBackupCoverage(ctx,inst,id));
  let covered = null;
  if (coverage.some(v => v.covered === false)) covered = false;
  else if (!incomplete && coverage.length && coverage.every(v => v.covered === true)) covered = true;
  else if (!disks.length && !ctx._postureSources && Array.isArray(inst.BlockDeviceMappings)) covered = false;
  const time = covered && coverage.every(v => v.time != null) ? Math.min(...coverage.map(v => v.time)) : null;
  const elapsed = time == null ? null : Date.now() - time;
  const age = elapsed == null ? null : Math.floor(elapsed / 864e5);
  const fresh = elapsed == null ? null : elapsed <= 7 * 864e5;
  const attached = (ctx.volumes || []).filter(v => ids.includes(v.VolumeId) && sameResourceScope(inst,v));
  const encrypted=attached.some(v=>v.Encrypted===false)?false:
    !incomplete && ids.length && ids.every(id=>attached.some(v=>v.VolumeId===id && v.Encrypted===true))?true:null;
  const minutes=elapsed==null?null:elapsed/60000;
  return {covered,age,fresh,minutes,encrypted};
}

function ec2(inst, ctx) {
  const asg = (inst.Tags || []).some(t => t.Key === 'aws:autoscaling:groupName' && t.Value);
  const { covered, age, minutes, fresh, encrypted } = instanceCoverage(ctx,inst);
  const dr = asg || covered;
  const profile = covered === null ? 'unknown' : !covered ?
    (asg ? 'ec2_asg_uncovered' : 'ec2_standalone') : asg ? 'ec2_asg' : 'ec2_ami_snap';
  return { profile, signals: { ASG: asg, Snapshots: covered, SnapAgeDays: age, SnapAgeMinutes: minutes, Encrypted: encrypted }, rules: [
    result('AGE-1',fresh,'MEDIUM','At least one volume has no completed snapshot within the last 7 days','Configure AWS Backup or DLM to take snapshots at least weekly',covered),
    result('HA-2',asg,'LOW','EC2 not in Auto Scaling group - manual recovery required','Place behind ASG or create AMI + launch template for quick recovery',asg || covered),
    result('BAK-2',covered,'HIGH','EC2 lacks completed snapshots for every attached EBS volume - incomplete recovery coverage','Create regular EBS snapshots via AWS Backup or DLM; consider ASG'),
    result('DR-2',dr,'MEDIUM','EC2 has no disaster recovery strategy','Create AMI, configure ASG with multi-AZ, or use EBS snapshots')
  ] };
}

function ecs(svc) {
  const desired = count(svc.desiredCount), running = count(svc.runningCount);
  const applies = desired === null ? null : desired > 0;
  const known = applies && running !== null;
  const multi = known ? desired >= 2 && running >= 2 : null;
  const profile = !known ? 'unknown' : !running ? 'ecs_down' : multi ? 'ecs_multi' : 'ecs_single';
  return { profile, signals: { DesiredCount: desired, RunningCount: running, MultiTask: multi }, rules: [
    result('HA-3',multi,'LOW','ECS service has '+running+' running and '+desired+' desired tasks - no sustained redundancy',
      'Maintain at least two running tasks across multiple AZs',applies)
  ] };
}

function cache(ec) {
  const engine = ec.Engine?.toLowerCase(), memcached = engine === 'memcached';
  const redis = ['redis','valkey'].includes(engine), multi = atLeastTwo(ec.NumCacheNodes);
  const backup = positive(ec.SnapshotRetentionLimit);
  const failover=ec.AutomaticFailover==='enabled'?true:ec.AutomaticFailover==='disabled'?false:null;
  const standalone=multi===false && !ec.ReplicationGroupId;
  const ha=memcached?false:redis?(failover??(standalone?false:null)):null;
  let profile = 'unknown';
  if (memcached) profile = 'ecache_no_snap';
  else if (redis && backup===false) profile = 'ecache_no_snap';
  else if (redis && ha===true && backup) profile = 'ecache_multi';
  else if (redis && ha===false && backup !== null) profile = backup ? 'ecache_single' : 'ecache_no_snap';
  return { profile, signals: { MultiNode: multi, Snapshots: backup, AutoFailover: failover }, rules: [
    result('HA-4',ha,memcached ? 'HIGH' : 'MEDIUM',memcached ?
      'Memcached nodes partition data without replication or snapshot recovery' : 'ElastiCache has no automatic failover',
      memcached ? 'Keep durable data outside the cache and plan cache rebuilding after node loss' : 'Add replicas or enable cluster mode for automatic failover'),
    result('BAK-3',backup,'HIGH','ElastiCache with no snapshots - data loss risk','Enable automatic snapshots and add read replicas',
      memcached ? false : redis ? true : null)
  ] };
}

function redshift(rs) {
  const multi = atLeastTwo(rs.NumberOfNodes), backup = positive(rs.AutomatedSnapshotRetentionPeriod);
  const profile = backup === false ? 'redshift_none' : backup && multi !== null ?
    (multi ? 'redshift_multi' : 'redshift_snap') : 'unknown';
  return { profile, signals: { MultiNode: multi, Snapshots: backup }, rules: [
    result('HA-5',multi,'MEDIUM','Redshift single-node cluster - no compute redundancy','Resize to multi-node cluster for HA'),
    result('BAK-4',backup,'HIGH','Redshift with no automated snapshots - data loss risk','Enable automated snapshots with ≥7 day retention')
  ] };
}

function alb(lb) {
  const zones = lb.AvailabilityZones;
  const known = Array.isArray(zones) && zones.every(z => typeof z?.ZoneName === 'string' && z.ZoneName);
  const n = known ? new Set(zones.map(z => z.ZoneName)).size : null, multi = atLeastTwo(n);
  return { profile: multi === null ? 'unknown' : multi ? 'alb_multi_az' : 'alb_single_az',
    signals: { AZCount: n }, rules: [
      result('HA-6',multi,'MEDIUM','Load balancer in fewer than two AZs - no zonal failover','Register subnets in at least 2 AZs')
    ] };
}

function ebs(vol, ctx) {
  const active = vol.State == null ? null : vol.State === 'in-use';
  return { rules: [result('BAK-5',getVolumeBackupCoverage(ctx,vol,vol.VolumeId).covered,'MEDIUM',
    'In-use EBS volume has no completed snapshots','Create snapshot schedule via AWS Backup or DLM lifecycle policy',active)] };
}

function bucket(bk) {
  const versioned = getBucketVersioning(bk), mfa = (bk.Versioning ?? bk.VersioningConfiguration)?.MFADelete;
  const mfaDelete = mfa == null ? null : mfa === 'Enabled';
  const profile = versioned === null ? 'unknown' : !versioned ? 's3_unversioned' : mfaDelete ? 's3_mfa_delete' : 's3_versioned';
  return { profile, signals: { Versioned: versioned, MFADelete: mfaDelete }, rules: [
    result('S3-1',versioned,'HIGH','S3 bucket versioning is disabled','Enable versioning to protect against accidental deletes and overwrites')
  ] };
}

export const recoveryInventory = [
  ['rdsInstances','RDS',r => r.DBInstanceIdentifier,rds,['HA-1','BAK-1','DR-1','DEL-1']],
  ['instances','EC2',r => r.InstanceId,ec2,['HA-2','BAK-2','DR-2','AGE-1']],
  ['ecsServices','ECS',r => r.serviceName || r.serviceArn,ecs,['HA-3']],
  ['lambdaFns','Lambda',r => r.FunctionName,() => ({ profile: 'lambda', signals: { Managed: true }, rules: [] }),[]],
  ['ecacheClusters','ElastiCache',r => r.CacheClusterId,cache,['HA-4','BAK-3']],
  ['redshiftClusters','Redshift',r => r.ClusterIdentifier,redshift,['HA-5','BAK-4']],
  ['albs','ALB',r => r.LoadBalancerName || r.LoadBalancerArn,alb,['HA-6']],
  ['volumes','EBS',r => r.VolumeId,ebs,['BAK-5']],
  ['s3bk','S3',r => r.Name,bucket,['S3-1']]
];
