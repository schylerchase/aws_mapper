import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runGovernanceChecks } from '../../src/modules/compliance-engine.js';

globalThis.window = { _loadedContexts: [] };
globalThis.document = { getElementById: () => null };
globalThis.localStorage = { getItem: () => null, setItem() {} };
const { _rptSecurityPosture } = await import('../../src/modules/report-html.js');

function postureRow(context, service) {
  const html = _rptSecurityPosture(context, {});
  const row = html.split('<tr><td>' + service + '</td>')[1].split('</tr>')[0];
  return row.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

const eastA = { _accountId: '111111111111', _region: 'us-east-1' };
const eastB = { _accountId: '222222222222', _region: 'us-east-1' };
const westA = { ...eastA, _region: 'us-west-2' };
const vpc = scope => ({ VpcId: 'vpc-shared', ...scope });
const log = scope => ({ ResourceId: 'vpc-shared', ...scope });
const flowFindings = ctx => runGovernanceChecks(ctx).filter(f => f.control === 'CIS-2.7');

test('flow log coverage follows VPC account, region and operational status', () => {
  const ctx = {
    vpcs: [vpc(eastA), vpc(eastB), vpc(westA)],
    flowLogs: [
      log({ ...eastA, FlowLogStatus: 'ACTIVE', DeliverLogsStatus: 'SUCCESS' }),
      log({ ...eastB, DeliverLogsStatus: 'FAILED' }),
      log({ ...westA, FlowLogStatus: 'DELETING' }),
      log({ _accountId: 'default', _region: 'unknown' })
    ]
  };
  assert.equal(postureRow(ctx, 'VPC Flow Logs'), 'PARTIAL 1 of 3 VPCs');
  const findings = flowFindings(ctx);
  assert.deepEqual(findings.map(f => [f._accountId, f._region]),
    [[eastB._accountId, eastB._region], [westA._accountId, westA._region]]);
});

test('a log without scope covers a unique legacy VPC but cannot cover ambiguous or foreign VPCs', () => {
  const ctx = { vpcs: [vpc(eastA), vpc(eastB)], flowLogs: [log({})] };
  assert.equal(postureRow(ctx, 'VPC Flow Logs'), 'FAIL 0 of 2 VPCs');
  ctx.vpcs.pop();
  assert.equal(postureRow(ctx, 'VPC Flow Logs'), 'PASS 1 of 1 VPCs');
  ctx.flowLogs = [log({ AccountId: eastB._accountId })];
  assert.equal(postureRow(ctx, 'VPC Flow Logs'), 'FAIL 0 of 1 VPCs');
});

test('selecting an account cannot make an otherwise ambiguous flow log unique', () => {
  const ctx = { vpcs: [vpc(eastA), vpc(eastB)], flowLogs: [log({})] };
  document.getElementById = () => ({value: eastA._accountId});
  try {
    assert.equal(postureRow(ctx, 'VPC Flow Logs'), 'FAIL 0 of 1 VPCs');
    ctx.flowLogs = [log({ AccountId: eastA._accountId })];
    assert.equal(postureRow(ctx, 'VPC Flow Logs'), 'PASS 1 of 1 VPCs');
  } finally { document.getElementById = () => null; }
});

const kmsKey = (id, fields) => ({ KeyId: id, KeyManager: 'CUSTOMER', KeyState: 'Enabled', ...fields });
test('KMS reports collector and legacy rotation fields and distinguishes unavailable evidence', () => {
  const ctx = { kmsKeys: [
    kmsKey('collected', { KeyRotationEnabled: true }), kmsKey('legacy', { RotationEnabled: true }),
    kmsKey('disabled', { KeyRotationEnabled: false }), kmsKey('unavailable', { KeyRotationEnabled: null })
  ] };
  assert.equal(postureRow(ctx, 'KMS Keys'), 'PARTIAL 2 of 4 with rotation; 1 unknown');
  const findings = runGovernanceChecks(ctx).filter(f => f.control === 'GOV-KMS1');
  assert.deepEqual(findings.map(f => f.resource), ['disabled']);
  assert.equal(postureRow({ kmsKeys: [ctx.kmsKeys[3]] }, 'KMS Keys'), 'UNKNOWN 0 of 1 with rotation; 1 unknown');
});

test('empty rotation inventories never earn a passing result', () => {
  for (const ctx of [{}, { kmsKeys: [], secrets: [] }]) {
    assert.equal(postureRow(ctx, 'KMS Keys'), 'N/A No eligible keys in this inventory');
    assert.equal(postureRow(ctx, 'Secrets Manager'), 'N/A No secrets in this inventory');
  }
});
