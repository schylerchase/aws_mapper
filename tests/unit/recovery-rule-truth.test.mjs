import test from 'node:test';
import assert from 'node:assert/strict';
import cases from '../support/rule-truth-recovery.cjs';

globalThis.window = {};
globalThis.document = {getElementById:() => null};
globalThis.localStorage = {getItem:() => null,setItem:() => {}};
const governance = await import('../../src/modules/governance.js');
const {assessRecoveryRules,runBUDRChecks} = await import('../../src/modules/budr-engine.js');
window.runClassificationEngine = governance.runClassificationEngine;

const sources = {
  vpcs:['in_vpcs','Vpcs'],subnets:['in_subnets','Subnets'],instances:['in_ec2','Reservations'],
  rdsInstances:['in_rds','DBInstances'],albs:['in_albs','LoadBalancers'],redshiftClusters:['in_redshift','Clusters'],
  ecacheClusters:['in_elasticache','CacheClusters'],volumes:['in_vols','Volumes'],s3bk:['in_s3','Buckets'],
  snapshots:['in_snaps','Snapshots'],lambdaFns:['in_lambda','Functions'],ecsServices:['in_ecs','services']
};

function makeContext(inputs) {
  const counts = {}, accountId = '111111111111', region = 'us-east-1';
  const ctx = {_postureSources:[{accountId,region,counts}]};
  for (const [name,[id,key]] of Object.entries(sources)) {
    const raw = inputs[id]?.[key];
    if (!raw) continue;
    counts[name] = raw.length;
    const rows = name === 'instances' ? raw.flatMap(r => r.Instances) : raw;
    ctx[name] = rows.map(r => ({...r,_accountId:accountId,_region:region}));
  }
  return ctx;
}

for (const fixture of cases) {
  test(fixture.name+' matches the hand-labelled recovery evidence', () => {
    const ctx = makeContext(fixture.textareas);
    const findings = runBUDRChecks(ctx);
    const rules = assessRecoveryRules(ctx,findings);
    for (const {control,resource,status} of fixture.expected) {
      const rows = rules.filter(r => r.resource === resource && r.control === control);
      assert.deepEqual(rows.map(r => r.status),[status],control+' '+resource);
      assert.equal(findings.some(r => r.resource === resource && r.control === control),status === 'FAIL',control+' '+resource);
    }
  });
}

test('each executable recovery control has a labelled pass, fail and unknown case', () => {
  const rules = cases.flatMap(f => f.expected);
  assert.equal(new Set(rules.map(r=>r.control)).size,18);
  for (const control of new Set(rules.map(r=>r.control))) {
    const statuses = new Set(rules.filter(r => r.control === control).map(r => r.status));
    assert.ok(['PASS','FAIL','UNKNOWN'].every(s => statuses.has(s)),control);
  }
});
