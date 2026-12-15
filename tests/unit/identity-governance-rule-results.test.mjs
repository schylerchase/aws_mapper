import assert from 'node:assert/strict';
import {test} from 'node:test';
import cases from '../support/rule-truth-identity.cjs';
import {assessIdentityGovernanceRules} from '../../src/modules/identity-governance-rule-results.js';
import {getScopedIamFindings} from '../../src/modules/iam-rule-results.js';
import {capturePostureSource} from '../../src/modules/posture-evidence.js';
import {runGovernanceChecks} from '../../src/modules/compliance-engine.js';

const inputs={vpcs:['in_vpcs','Vpcs'],flowLogs:['in_flowlogs','FlowLogs'],cloudtrailTrails:['in_cloudtrail','trailList'],
  guarddutyDetectors:['in_guardduty','Detectors'],configRecorders:['in_configrecorders','ConfigurationRecorders'],
  configRules:['in_configrules','ConfigRules'],securityHubStds:['in_securityhub','StandardsSubscriptions'],
  accessAnalyzers:['in_accessanalyzer','analyzers'],kmsKeys:['in_kmskeys','Keys'],logGroups:['in_loggroups','logGroups'],
  ecrRepos:['in_ecr','repositories'],secrets:['in_secrets','SecretList'],apiGateways:['in_apigw','items']};

function context(textareas,collectionIssues={}) {
  const source=capturePostureSource('111111111111','us-east-1',id=>textareas[id]);
  source.collectionIssues=collectionIssues;
  const ctx={_postureSources:[source]};
  for (const [key,[id,path]] of Object.entries(inputs)) ctx[key]=textareas[id]?.[path] || [];
  return ctx;
}
function evaluate(ctx) {
  const findings=[...runGovernanceChecks(ctx),...getScopedIamFindings(ctx._postureSources)];
  return {findings,results:assessIdentityGovernanceRules(ctx,findings)};
}

for (const fixture of cases) test(fixture.name,()=>{
  const {results,findings}=evaluate(context(fixture.textareas));
  for (const {control,status,resource} of fixture.expected) {
    const scoped=results.filter(r=>r.control===control && r.resource===resource);
    assert.deepEqual(scoped.map(r=>r.status),[status],control+' '+resource);
    assert.equal(findings.some(f=>f.control===control && f.resource===resource),status==='FAIL',control+' '+resource);
  }
});

test('collection failure overrides stale IAM, CloudTrail and flow log payloads',()=>{
  const ctx=context(cases[1].textareas,{in_iam:'ERROR',in_cloudtrail:'ERROR',in_flowlogs:'ERROR'});
  const {results,findings}=evaluate(ctx);
  for (const control of ['IAM-3','IAM-5','IAM-13','CIS-2.1','CIS-2.7']) {
    assert.deepEqual([...new Set(results.filter(r=>r.control===control).map(r=>r.status))],['UNKNOWN'],control);
    assert.ok(!findings.some(f=>f.control===control),control);
  }
});

test('a missing managed policy cannot borrow an admin document from another policy with the same name',()=>{
  const ref={PolicyArn:'arn:aws:iam::aws:policy/FixtureAudit',PolicyName:'FixtureAudit'};
  const policy={Arn:'arn:aws:iam::111111111111:policy/FixtureAudit',PolicyName:ref.PolicyName,
    PolicyVersionList:[{IsDefaultVersion:true,Document:{Statement:[{Action:'*',Resource:'*',Effect:'Allow'}]}}]};
  const {results,findings}=evaluate(context({in_iam:{RoleDetailList:[{RoleName:'reader',
    RolePolicyList:[],AttachedManagedPolicies:[ref]}],UserDetailList:[],Policies:[policy]}}));
  assert.equal(results.find(r=>r.control==='IAM-1' && r.resource==='reader')?.status,'UNKNOWN');
  assert.ok(!findings.some(f=>f.control==='IAM-1'));
});

test('authorization details alone cannot establish MFA, access key age, console login or unused role',()=>{
  const {results,findings}=evaluate(context({in_iam:{
    RoleDetailList:[{RoleName:'reader'}],UserDetailList:[{UserName:'user'}],PasswordPolicy:{}}}));
  for (const [control,resource] of [['IAM-3','user'],['IAM-5','reader'],['IAM-9','user'],['IAM-11','user'],['IAM-13','AccountPasswordPolicy']]) {
    assert.equal(results.find(r=>r.control===control && r.resource===resource)?.status,'UNKNOWN');
    assert.ok(!findings.some(f=>f.control===control && f.resource===resource));
  }
});
