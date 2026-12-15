function accountId(resource) {
  return resource.AccountId || resource.OwnerId ||
    (resource._accountId !== 'default' ? resource._accountId : undefined);
}

function region(resource) {
  return resource.Region || (resource._region !== 'unknown' ? resource._region : undefined);
}

function sameOrUnspecified(left, right) {
  return !left || !right || left === right;
}

function isUsableFlowLog(log) {
  return (!log.FlowLogStatus || log.FlowLogStatus === 'ACTIVE') &&
    (!log.DeliverLogsStatus || log.DeliverLogsStatus === 'SUCCESS');
}

export function getCoveredFlowLogVpcs(vpcs, flowLogs) {
  return new Set([...getVpcFlowLogStates({vpcs,flowLogs})].filter(([,state])=>state==='PASS').map(([vpc])=>vpc));
}

export function getBucketVersioning(bucket) {
  const data = bucket.Versioning ?? bucket.VersioningConfiguration;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (data.Status === 'Enabled') return true;
  // get-bucket-versioning returns an empty object for a never-versioned bucket.
  return Object.keys(data).length === 0 || ['Disabled','Suspended'].includes(data.Status) ? false : null;
}

export function getBucketLogging(bucket) {
  const data = bucket.LoggingConfiguration ?? bucket.LoggingEnabled;
  if (typeof data === 'boolean') return data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (data.TargetBucket || data.DestinationBucketName || data.LoggingEnabled?.TargetBucket) return true;
  return Object.keys(data).length === 0 ? false : null;
}

export function getKeyRotation(key) {
  return Object.hasOwn(key, 'KeyRotationEnabled') ? key.KeyRotationEnabled : key.RotationEnabled;
}

export function getRotationPosture(values, emptyDetails) {
  if (!values.length) return { status: 'N/A', details: emptyDetails };
  const enabled = values.filter(value => value === true).length;
  const unknown = values.filter(value => typeof value !== 'boolean').length;
  let status = 'FAIL';
  if (enabled === values.length) status = 'PASS';
  else if (unknown === values.length) status = 'UNKNOWN';
  else if (enabled || unknown) status = 'PARTIAL';
  const details = enabled + ' of ' + values.length + ' with rotation';
  return { status, details: unknown ? details + '; ' + unknown + ' unknown' : details };
}

const postureInputs = {
  cloudtrailTrails: ['in_cloudtrail', 'trailList'], guarddutyDetectors: ['in_guardduty', 'Detectors'],
  flowLogs: ['in_flowlogs', 'FlowLogs'], cwAlarms: ['in_cwalarms', 'MetricAlarms','CompositeAlarms'],
  configRecorders: ['in_configrecorders', 'ConfigurationRecorders'], configRules: ['in_configrules', 'ConfigRules'],
  securityHubStds: ['in_securityhub', 'StandardsSubscriptions'], accessAnalyzers: ['in_accessanalyzer', 'analyzers'],
  kmsKeys: ['in_kmskeys', 'Keys'], secrets: ['in_secrets', 'SecretList'], ssmParams: ['in_ssmparams', 'Parameters'],
  ecrRepos: ['in_ecr', 'repositories'], logGroups: ['in_loggroups', 'logGroups'],
  apiGateways: ['in_apigw','items'],
  vpcs: ['in_vpcs','Vpcs'], subnets: ['in_subnets','Subnets'], sgs: ['in_sgs','SecurityGroups'],
  enis:['in_enis','NetworkInterfaces'], tgs:['in_tgs','TargetGroups'], vpns:['in_vpn','VpnConnections'],
  zones:['in_r53','HostedZones'], igws:['in_igws','InternetGateways'],
  instances: ['in_ec2','Reservations'], volumes: ['in_vols','Volumes'], rdsInstances: ['in_rds','DBInstances'],
  albs: ['in_albs','LoadBalancers'], s3bk: ['in_s3','Buckets'], lambdaFns: ['in_lambda','Functions'],
  ecsServices: ['in_ecs','services','Services'], ecacheClusters: ['in_elasticache','CacheClusters'],
  redshiftClusters: ['in_redshift','Clusters'], cfDistributions: ['in_cf','Items','Distributions'],
  nats: ['in_nats','NatGateways'], vpces: ['in_vpces','VpcEndpoints','Endpoints'], peerings: ['in_peer','VpcPeeringConnections'],
  snapshots: ['in_snaps', 'Snapshots'], wafAcls: ['in_waf', 'WebACLs'],
  nacls: ['in_nacls', 'NetworkAcls'], rts: ['in_rts', 'RouteTables']
};

export function collectionInput(service){return postureInputs[service]?.[0];}

function collectionSize(service, properties, page) {
  if (!page || typeof page !== 'object') return null;
  if (service === 'cfDistributions') {
    page = page.DistributionList ?? page;
    if (page.Quantity === 0 && !Object.hasOwn(page,'Items')) return 0;
  }
  if (service === 'instances') {
    const reservations = page.Reservations;
    if (!Array.isArray(reservations) || !reservations.every(r => Array.isArray(r?.Instances))) return null;
    return reservations.reduce((total,r) => total + r.Instances.length, 0);
  }
  const arrays = properties.filter(key => Object.hasOwn(page,key)).map(key => page[key]);
  return arrays.length && arrays.every(Array.isArray) ? arrays.reduce((sum,rows)=>sum+rows.length,0) : null;
}

export function capturePostureSource(accountId, region, read) {
  const counts = {};
  for (const [service, [input, ...properties]] of Object.entries(postureInputs)) {
    const data = read(input);
    const responses = Array.isArray(data) ? data : [data];
    const sizes = responses.map(page => collectionSize(service,properties,page));
    if (sizes.length && sizes.every(size=>size!==null)) counts[service]=sizes.reduce((a,b)=>a+b,0);
  }
  const iamRaw = read('in_iam');
  return {accountId, region, counts, ...(iamRaw ? {iamRaw} : {})};
}

function sourcesInScope(ctx, account, region) {
  return ctx._postureSources.filter(s =>
    (!account || account === 'all' || !s.accountId || s.accountId === account) &&
    (!region || region === 'unknown' || !s.region || s.region === region));
}

export function hasCollectionEvidence(ctx, service, resource) {
  if (!ctx._postureSources) {
    if (service === 'snapshots' && ctx.snapByVol) return true;
    return Array.isArray(ctx[service]);
  }
  const targetRegion = service === 'cfDistributions' && region(resource) === 'global' ? '' : region(resource);
  const sources = sourcesInScope(ctx, accountId(resource), targetRegion);
  return sources.length > 0 && sources.every(s => s.counts[service] !== undefined);
}

export function sameResourceScope(left, right) {
  return sameOrUnspecified(accountId(left), accountId(right)) &&
    sameOrUnspecified(region(left), region(right));
}

function flowLogState(log, legacy) {
  if (!isUsableFlowLog(log)) return 'FAIL';
  if (legacy || log.FlowLogStatus === 'ACTIVE' || log.DeliverLogsStatus === 'SUCCESS') return 'PASS';
  return 'UNKNOWN';
}

export function getVpcFlowLogStates(ctx) {
  const byId = new Map(), states = new Map();
  for (const vpc of ctx.vpcs || []) {
    if (!vpc?.VpcId) continue;
    if (!byId.has(vpc.VpcId)) byId.set(vpc.VpcId, []);
    byId.get(vpc.VpcId).push(vpc);
    states.set(vpc, hasCollectionEvidence(ctx, 'flowLogs', vpc) ? 'FAIL' : 'UNKNOWN');
    // Embedded VPC enrichments predate separate collection inventories.
    if (!ctx._postureSources && !Array.isArray(ctx.flowLogs) && Array.isArray(vpc.FlowLogs)) {
      states.set(vpc, vpc.FlowLogs.some(log => log && isUsableFlowLog(log)) ? 'PASS' : 'FAIL');
    }
  }
  for (const log of ctx.flowLogs || []) {
    const matches = (byId.get(log?.ResourceId) || []).filter(vpc => sameResourceScope(vpc, log));
    for (const vpc of matches) {
      if (!hasCollectionEvidence(ctx, 'flowLogs', vpc) || states.get(vpc) === 'PASS') continue;
      const status = flowLogState(log, !ctx._postureSources);
      if (matches.length === 1 && status === 'PASS') states.set(vpc, 'PASS');
      else if (status !== 'FAIL' && ctx._postureSources) states.set(vpc, 'UNKNOWN');
    }
  }
  return states;
}

export function getFlowLogPosture(ctx, selectedVpcs) {
  const states = getVpcFlowLogStates(ctx);
  const count = state => selectedVpcs.filter(vpc => states.get(vpc) === state).length;
  const total = selectedVpcs.length, covered = count('PASS'), unknown = count('UNKNOWN');
  const status = !total ? 'N/A' : unknown === total ? 'UNKNOWN' : covered === total ? 'PASS'
    : unknown || covered ? 'PARTIAL' : 'FAIL';
  const details = covered + ' of ' + total + ' VPCs';
  return {status, details: unknown ? details + '; ' + unknown + ' unknown' : details};
}

const presenceControls = new Set(['cloudtrailTrails', 'guarddutyDetectors', 'securityHubStds', 'configRecorders', 'configRules', 'accessAnalyzers']);
const optionalResources = new Set(['cwAlarms', 'kmsKeys', 'secrets', 'ssmParams', 'ecrRepos', 'logGroups']);

function collectionIssueDetail(sources,key) {
  const input=postureInputs[key]?.[0];
  const issues=new Set(sources.map(source=>source.collectionIssues?.[input]).filter(Boolean));
  if (issues.has('ERROR')) return 'Collection failed or was incomplete.';
  if (issues.has('INVALID')) return 'The payload is invalid or conflicts with the collection log.';
  if (issues.has('MISSING')) return 'The payload named by the collection log is missing.';
  return '';
}

export function scopedPosture(ctx, key, account, status, details) {
  // Older normalized contexts retain their existing interpretation.
  if (!ctx._postureSources) return {status, details};
  const sources = sourcesInScope(ctx, account);
  const counts = sources.map(source => source.counts[key]);
  const collected = counts.filter(count => count !== undefined);
  const issue = collectionIssueDetail(sources, key);
  if (!collected.length) return {status:'UNKNOWN', details:issue || 'No usable export supplied for this scope.'};
  if (collected.length < sources.length) {
    const coverage = ' Export supplied for ' + collected.length + ' of ' + sources.length + ' sources.';
    return {status:'PARTIAL', details:details + '.' + coverage + (issue ? ' '+issue : '')};
  }
  if (collected.every(count => count === 0) && optionalResources.has(key)) return {status: 'N/A', details};
  if (presenceControls.has(key) && collected.some(count => count === 0)) {
    return {status: collected.every(count => count === 0) ? 'FAIL' : 'PARTIAL', details};
  }
  return {status, details};
}
