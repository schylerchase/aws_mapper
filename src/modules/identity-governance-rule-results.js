import {getVpcFlowLogStates,getKeyRotation,sameResourceScope} from './posture-evidence.js';
import {assessIamSource} from './iam-rule-results.js';

const flag = value=>value===true?'PASS':'UNKNOWN';
const active = (value,enabled)=>value===enabled?'PASS':'UNKNOWN';
const resourceId = (...keys)=>row=>keys.map(k=>row[k]).find(Boolean) || '';
const trail = resourceId('TrailARN','Name');
const detector = resourceId('DetectorId');
const repo = resourceId('repositoryArn','repositoryName');

function getFeatureState(row) {
  if (!Array.isArray(row.Features)) return 'UNKNOWN';
  if (!row.Features.length) return 'N/A';
  return flag(row.Features.every(f=>f?.Status==='ENABLED'));
}

function getKmsState(row) {
  if (row.KeyManager==='AWS' || (row.KeyState && row.KeyState!=='Enabled')) return 'N/A';
  return row.KeyManager==='CUSTOMER' && row.KeyState==='Enabled' ? flag(getKeyRotation(row)) : 'UNKNOWN';
}

const perResource = [
  ['CIS-2.1','cloudtrailTrails',trail,r=>flag(r.IsMultiRegionTrail)],
  ['CIS-2.2','cloudtrailTrails',trail,r=>flag(r.LogFileValidationEnabled)],
  ['CIS-2.3','cloudtrailTrails',trail,r=>flag(typeof r.KmsKeyId==='string' && !!r.KmsKeyId.trim())],
  ['CIS-2.4','cloudtrailTrails',trail,r=>flag(typeof r.CloudWatchLogsLogGroupArn==='string' && !!r.CloudWatchLogsLogGroupArn.trim())],
  ['GOV-GD1','guarddutyDetectors',detector,r=>active(r.Status,'ENABLED')],
  ['GOV-GD2','guarddutyDetectors',detector,getFeatureState],
  ['GOV-CFG1','configRecorders',resourceId('name'),r=>flag(r.recordingGroup?.allSupported)],
  ['GOV-KMS1','kmsKeys',resourceId('KeyId','KeyArn'),getKmsState],
  ['GOV-LOG1','logGroups',resourceId('arn','logGroupName'),r=>flag(Number.isInteger(r.retentionInDays) && r.retentionInDays>0)],
  ['GOV-ECR1','ecrRepos',repo,r=>active(r.imageTagMutability,'IMMUTABLE')],
  ['GOV-ECR2','ecrRepos',repo,r=>flag(r.imageScanningConfiguration?.scanOnPush)],
  ['GOV-SEC1','secrets',resourceId('ARN','Name'),r=>flag(r.RotationEnabled)],
  ['GOV-APIGW1','apiGateways',resourceId('id','name'),r=>flag(['TLS_1_2','TLS_1_3'].includes(r.endpointConfiguration?.securityPolicy || r.securityPolicy))]
];

const serviceInputs = {
  cloudtrailTrails:'in_cloudtrail',guarddutyDetectors:'in_guardduty',configRecorders:'in_configrecorders',
  kmsKeys:'in_kmskeys',logGroups:'in_loggroups',ecrRepos:'in_ecr',secrets:'in_secrets',apiGateways:'in_apigw',
  configRules:'in_configrules',securityHubStds:'in_securityhub',accessAnalyzers:'in_accessanalyzer',flowLogs:'in_flowlogs'
};

const controlInputs=new Map(perResource.map(([control,key])=>[control,[serviceInputs[key]]]));
controlInputs.set('CIS-2.7',['in_flowlogs','in_vpcs']);
controlInputs.set('GOV-CFG2',['in_configrules','in_configrecorders']);
controlInputs.set('GOV-AA1',['in_accessanalyzer']);
controlInputs.set('GOV-SH1',['in_securityhub']);

export function governanceCollectionSucceeded(ctx,finding) {
  return !(ctx._postureSources || []).some(source=>
    sameResourceScope(finding,{_accountId:source.accountId,_region:source.region}) &&
    controlInputs.get(finding.control)?.some(input=>source.collectionIssues?.[input]));
}

function scopeRows(ctx,source,service) {
  const scope={_accountId:source.accountId,_region:source.region};
  if (source.collectionIssues?.[serviceInputs[service]]) return null;
  const rows=(ctx[service] || []).filter(r=>sameResourceScope(r,scope));
  if (source.counts[service]===undefined || rows.length!==source.counts[service]) return null;
  return rows;
}

function getResourceStates(ctx,source) {
  return perResource.flatMap(([control,service,getId,getStatus])=>{
    const rows=scopeRows(ctx,source,service);
    if (!rows?.length) return [[control,'',rows?'N/A':'UNKNOWN']];
    return rows.map(row=>[control,getId(row),getStatus(row)]);
  });
}

function getAccountStates(ctx,source) {
  const recorders=scopeRows(ctx,source,'configRecorders'), rules=scopeRows(ctx,source,'configRules');
  const standards=scopeRows(ctx,source,'securityHubStds'), analyzers=scopeRows(ctx,source,'accessAnalyzers');
  return [
    ['GOV-CFG2','',!recorders ? 'UNKNOWN' : !recorders.length ? 'N/A' : flag(!!rules?.length)],
    ['GOV-SH1','',flag(standards?.some(s=>s.StandardsStatus==='READY'))],
    ['GOV-AA1','',flag(analyzers?.some(a=>a.status==='ACTIVE'))]
  ];
}

function getFlowStates(ctx,source,flowStates) {
  const scope={_accountId:source.accountId,_region:source.region};
  const rows=[...flowStates].filter(([vpc])=>sameResourceScope(vpc,scope));
  if (!rows.length) return [['CIS-2.7','',source.counts.vpcs===0?'N/A':'UNKNOWN']];
  const unavailable=source.collectionIssues?.in_flowlogs || source.collectionIssues?.in_vpcs;
  return rows.map(([vpc,state])=>['CIS-2.7',vpc.VpcId,unavailable?'UNKNOWN':state]);
}

function getSourceResults(ctx,source,findings,flowStates) {
  const scope={_accountId:source.accountId || '',_region:source.region || ''};
  const scopedFindings=findings.filter(f=>sameResourceScope(f,scope));
  const failIndex=new Map(scopedFindings.map(f=>[f.control+'\n'+f.resource,f]));
  const states=[...getResourceStates(ctx,source),...getAccountStates(ctx,source),...getFlowStates(ctx,source,flowStates)];
  const gov=states.map(([control,resource,verdict])=>{
    const fail=failIndex.get(control+'\n'+resource);
    return {...scope,control,framework:control.startsWith('CIS')?'CIS':'GOV',resource,
      status:fail?'FAIL':verdict,...(fail?{message:fail.message}:{})};
  });
  return [...gov,...assessIamSource(source,scopedFindings)];
}

export function assessIdentityGovernanceRules(ctx,findings) {
  const sources=ctx._postureSources || [{accountId:'',region:'',counts:{}}];
  const flowStates=getVpcFlowLogStates(ctx);
  return sources.flatMap(source=>getSourceResults(ctx,source,findings,flowStates));
}
