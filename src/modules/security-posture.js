import {getFlowLogPosture, getKeyRotation, getRotationPosture, scopedPosture} from './posture-evidence.js';

export const POSTURE_GROUPS = [
  ['posture-detection','Detection & Monitoring'],
  ['posture-configuration','Configuration & Compliance'],
  ['posture-encryption','Encryption & Secrets']
];

const checked = value => value === true ? 'PASS' : value === false ? 'FAIL' : 'UNKNOWN';
function combined(values, empty = 'FAIL') {
  if (!values.length) return empty;
  return values.every(v=>v===values[0]) ? values[0] : 'PARTIAL';
}
function result(status,details) { return {status, details}; }
function trails(items) {
  const configured = t => t.IsMultiRegionTrail && t.LogFileValidationEnabled && t.KmsKeyId && t.CloudWatchLogsLogGroupArn;
  const running = items.filter(t=>t.IsLogging===true).length;
  const stopped = items.filter(t=>t.IsLogging===false).length;
  const unknown = items.length-running-stopped;
  const states=items.map(t=>t.IsLogging===false?'FAIL':t.IsLogging!==true?'UNKNOWN':configured(t)?'PASS':'PARTIAL');
  const details=items.length+' trail(s); '+items.filter(configured).length+' with multi-region, validation, KMS and CloudWatch configured; '+
    running+' logging, '+stopped+' stopped'+(unknown?', '+unknown+' logging status unknown':'');
  return result(combined(states),items.length?details:'No trails');
}
function guardDuty(items) {
  const disabled=items.flatMap(d=>d.Features||[]).filter(f=>f.Status==='DISABLED').length;
  const states=items.map(d=>d.Status==='ENABLED'?'PASS':d.Status==='DISABLED'?'FAIL':'UNKNOWN');
  return result(combined(states),items.length?items.length+' detector(s)'+(disabled?', '+disabled+' feature(s) disabled':''):'No detectors');
}
function standards(items) {
  const states = items.map(s => s.StandardsStatus === 'READY' ? 'PASS' :
    s.StandardsStatus === 'INCOMPLETE' ? 'PARTIAL' : 'UNKNOWN');
  const ready = states.filter(s => s === 'PASS').length;
  return result(combined(states),items.length ? ready+' of '+items.length+' standards ready' : 'No enabled standards returned');
}
function alarms(items) {
  const ok=items.filter(a=>a.StateValue==='OK').length;
  const alert=items.filter(a=>a.StateValue==='ALARM').length;
  const states=items.map(a=>a.StateValue==='OK'?'PASS':a.StateValue==='ALARM'?'PARTIAL':'UNKNOWN');
  const other = items.length-ok-alert;
  const details = items.length+' alarm(s): '+ok+' OK, '+alert+' ALARM'+(other?', '+other+' insufficient data or unknown':'');
  return result(combined(states,'N/A'),items.length?details:'No alarms');
}
function recorders(items) {
  const states=items.map(r=>{
    const g=r.recordingGroup||{};
    if(g.allSupported===true || g.recordingStrategy?.useOnly==='ALL_SUPPORTED_RESOURCE_TYPES')return 'PASS';
    if(g.resourceTypes?.length || g.exclusionByResourceTypes?.resourceTypes?.length)return 'PARTIAL';
    return checked(g.allSupported);
  });
  const status=combined(states);
  return result(status,items.length?items.length+' recorder(s)'+(status==='PASS'?', all-supported':''):'No recorder');
}
function kms(items) {
  const candidates=items.filter(k=>(!k.KeyManager || k.KeyManager==='CUSTOMER') && (!k.KeyState || k.KeyState==='Enabled'));
  return getRotationPosture(candidates.map(k=>k.KeyManager&&k.KeyState?getKeyRotation(k):undefined),'No eligible keys in this inventory');
}
function repositories(items) {
  const scan=items.filter(r=>r.imageScanningConfiguration?.scanOnPush===true).length;
  const immutable=items.filter(r=>r.imageTagMutability==='IMMUTABLE').length;
  return result(combined(items.map(r=>combined([checked(r.imageScanningConfiguration?.scanOnPush),
    r.imageTagMutability==='IMMUTABLE'?'PASS':r.imageTagMutability==='MUTABLE'?'FAIL':r.imageTagMutability?'PARTIAL':'UNKNOWN'])),'N/A'),
    items.length?items.length+' repo(s): '+scan+' scan, '+immutable+' immutable':'No repos');
}

const services=[
  ['cloudtrailTrails',0,'CloudTrail','CloudTrail',trails],
  ['guarddutyDetectors',0,'GuardDuty','GuardDuty',guardDuty],
  ['flowLogs',0,'Flow Logs','VPC Flow Logs',(_,ctx,vpcs)=>getFlowLogPosture(ctx,vpcs)],
  ['cwAlarms',0,'CloudWatch Alarms','CloudWatch Alarms',alarms],
  ['configRecorders',1,'Config','AWS Config',recorders],
  ['securityHubStds',1,'Security Hub','Security Hub',standards],
  ['accessAnalyzers',1,'Access Analyzer','IAM Access Analyzer',a=>result(combined(a.map(r=>r.status==='ACTIVE'?'PASS':r.status?'FAIL':'UNKNOWN')),a.length?a.length+' analyzer(s)':'Not configured')],
  ['configRules',1,'Config Rules','Config Rules',a=>result(a.length?'PASS':'FAIL',a.length?a.length+' rule(s)':'No rules')],
  ['kmsKeys',2,'KMS','KMS Keys',kms],
  ['secrets',2,'Secrets Manager','Secrets Manager',a=>getRotationPosture(a.map(r=>r.RotationEnabled),'No secrets in this inventory')],
  ['ssmParams',2,'SSM Parameters','SSM Parameters',a=>result(combined(a.map(r=>r.Type?'PASS':'UNKNOWN'),'N/A'),
    a.length?a.length+' param(s): '+a.filter(r=>r.Type==='SecureString').length+' SecureString':'No parameters')],
  ['ecrRepos',2,'ECR','ECR Repositories',repositories],
  ['logGroups',2,'CloudWatch Logs','Log Groups',a=>{
    const kept=a.filter(r=>r.retentionInDays>0).length;
    return result(combined(a.map(r=>r.retentionInDays>0?'PASS':'FAIL'),'N/A'),kept+' of '+a.length+' with retention policy');
  }]
];

function assess(ctx,account,read) {
  const vpcs=read('vpcs');
  return services.map(([key,group,type,label,evaluate])=>{
    const {status,details}=evaluate(read(key),ctx,vpcs);
    return {key,group,type,label,...scopedPosture(ctx,key,account,status,details)};
  });
}

// Evaluate independently in each known source, so a configured service in one
// account/region cannot supply a passing outcome for a different source.
export function getPostureRows(ctx,account,filter) {
  const read=key=>filter(ctx[key]||[],account);
  const rows=assess(ctx,account,read);
  const sources=(ctx._postureSources||[]).filter(s=>account==='all'||s.accountId===account);
  if(sources.length<2)return rows;
  const scoped=sources.map(source=>{
    const sibling=sources.some(s=>s!==source && s.accountId===source.accountId && s.region!==source.region);
    const local=key=>filter(ctx[key]||[],source.accountId||'all').filter(record=>{
      const region=record._region||record.Region;
      return !source.region || region===source.region || ((!region || region==='unknown' || region==='global') && !sibling);
    });
    return assess({...ctx,_postureSources:[source]},source.accountId||'all',local);
  });
  return rows.map((row,i)=>({...row,status:combined(scoped.map(scope=>scope[i].status),'UNKNOWN')}));
}

export function unpackPostureRows(snapshot) {
  const values=new Map((snapshot?.rows||[]).map(r=>[r.key,r]));
  return services.filter(([key])=>values.has(key)).map(([key,group,type,label])=>({
    key,group,type,label,status:values.get(key).status,details:values.get(key).details
  }));
}
export function validPostureSnapshots(snapshots) {
  const keys=new Set(services.map(s=>s[0]));
  const statuses=new Set(['PASS','FAIL','UNKNOWN','PARTIAL','N/A']);
  if(!Array.isArray(snapshots))return false;
  const accounts=new Set();
  return snapshots.every(s=>{
    if(!s || typeof s.account!=='string' || !s.account || accounts.has(s.account) || !Array.isArray(s.rows) || !s.rows.length)return false;
    accounts.add(s.account);
    const ids=new Set();
    return s.rows.every(r=>{
      if(!r || !keys.has(r.key) || ids.has(r.key) || !statuses.has(r.status) || typeof r.details!=='string')return false;
      ids.add(r.key);return true;
    });
  });
}
export function legacyPostureSnapshots(document,contexts) {
  const named=new Map(services.map(s=>[s[3],s[0]]));
  const rows=[];
  for(const tr of document.querySelectorAll('#s-security-posture tbody tr')){
    const [label,status,details]=Array.from(tr.cells||[],td=>td.textContent.trim());
    if(named.has(label))rows.push({key:named.get(label),status,details});
  }
  const snapshots=[{account:'all',rows}];
  if(contexts?.length===1 && contexts[0]?.accountId)snapshots.push({account:contexts[0].accountId,rows});
  return validPostureSnapshots(snapshots)?snapshots:undefined;
}

