const { test, expect } = require('./support/browser-test');
const { BASE, openDashTab } = require('./helpers');
const fs = require('node:fs/promises');

const owners = ['111111111111', '222222222222'];
const vpcId = 'vpc-00000042';
const vpcs = owners.map((OwnerId, i) => ({
  VpcId: vpcId, OwnerId, CidrBlock: '10.' + i + '.0.0/16',
  Tags: [{ Key: 'Name', Value: 'Synthetic network ' + i }]
}));

function project() {
  return { _format: 'awsmap', _version: '1.0', layout: 'grid', textareas: {
    in_vpcs: { Vpcs: vpcs },
    in_subnets: { Subnets: owners.map((OwnerId, i) => ({
      OwnerId, VpcId: vpcId, SubnetId: 'subnet-0000000' + i,
      AvailabilityZone: 'us-east-1a', CidrBlock: '10.' + i + '.1.0/24'
    })) },
    in_flowlogs: { FlowLogs: owners.map((AccountId, i) => ({
      AccountId, ResourceId: vpcId, FlowLogStatus: 'ACTIVE',
      DeliverLogsStatus: i === 0 ? 'FAILED' : 'SUCCESS'
    })) },
    in_secrets: { SecretList: [] },
    in_kmskeys: { Keys: [true, null].map((KeyRotationEnabled, i) => ({
      KeyId: 'key-' + i, KeyManager: 'CUSTOMER', KeyState: 'Enabled', KeyRotationEnabled
    })) }
  } };
}

async function loadProject(page, data) {
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded', '1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({
    name: 'posture.awsmap', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data))
  });
  await expect(page.locator('#mapSvg .vpc-group').first()).toBeVisible();
}

test('collector data produces scoped flow-log findings and evidence-based rotation cards', async ({ page }) => {
  await loadProject(page, project());
  await openDashTab(page, 'posture');
  const card = name => page.locator('.posture-card').filter({ has: page.getByText(name, {exact: false}) });
  await expect(card('VPC Flow Logs')).toContainText('PARTIAL');
  await expect(card('VPC Flow Logs')).toContainText('1 of 2 VPCs covered');
  await expect(card('KMS Keys')).toContainText('PARTIAL');
  await expect(card('KMS Keys')).toContainText('1 of 2 with rotation; 1 unknown');
  await expect(card('Secrets Manager')).toContainText('N/A');
  await openDashTab(page, 'compliance');
  await page.locator('#compSearch').fill('CIS-2.7');
  const dashboard = page.locator('#udashBody');
  await expect(dashboard.getByText(owners[0], { exact: true })).toBeVisible();
  await expect(dashboard.getByText(owners[1], { exact: true })).toHaveCount(0);
});

test('same-length edits in the middle of collector JSON refresh posture and compliance', async ({ page }) => {
  const input = project();
  input.textareas.in_kmskeys.Keys = [{ KeyManager: 'CUSTOMER', KeyState: 'Enabled', KeyId: 'test',
    Description: 'prefix'.repeat(20), KeyRotationEnabled: false, Tags: [{ TagKey: 'note', TagValue: 'suffix'.repeat(20) }] }];
  await loadProject(page, input);
  const keys = page.locator('.posture-card').filter({ hasText: 'KMS Keys' });
  const disabledKeys = () => page.evaluate(() => window._complianceFindings
    .filter(f => f.control === 'GOV-KMS1').map(f => f.resource));
  expect(await disabledKeys()).toEqual(['test']);
  const field = page.locator('#in_kmskeys');
  const before = await field.inputValue();
  const after = before.replace('false', 'true ');
  expect(after).not.toBe(before);
  expect([after.length, after.slice(0, 64), after.slice(-64)])
    .toEqual([before.length, before.slice(0, 64), before.slice(-64)]);
  await field.evaluate((element, value) => {
    element.value = value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }, after);
  await page.locator('#renderBtn').evaluate(button => button.click());
  await expect(page.locator('#mapSvg')).not.toHaveClass(/map-rendering/);
  await openDashTab(page, 'posture');
  await expect(keys).toContainText('PASS');
  expect(await disabledKeys()).toEqual([]);
});

function monitoringAccount(owner, inputs = {}) {
  return { id: owner, label: owner, textareas: {
    in_vpcs: { Vpcs: [{ VpcId: 'vpc-' + owner.slice(0, 8), OwnerId: owner, CidrBlock: '10.0.0.0/16' }] },
    ...inputs
  } };
}

async function downloadedPosture(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#rptExportHTML').click()]);
  const html = await fs.readFile(await download.path(), 'utf8');
  return page.evaluate(text => {
    const doc = new DOMParser().parseFromString(text, 'text/html');
    return Object.fromEntries(Array.from(doc.querySelectorAll('#s-security-posture tbody tr'), row =>
      [row.cells[0].textContent, row.cells[1].textContent]));
  }, html);
}

test('missing monitoring exports stay unknown in live cards and downloaded reports', async ({ page }) => {
  const data = { _format: 'awsmap', _version: '1.0', textareas: monitoringAccount(owners[0]).textareas };
  await loadProject(page, data);
  await openDashTab(page, 'posture');
  await expect(page.locator('.posture-card .posture-badge')).toHaveText(Array(13).fill('UNKNOWN'));
  const findings = await page.evaluate(() => window._complianceFindings.map(f => f.control));
  expect(findings).not.toContain('CIS-2.7');
  expect(findings).not.toContain('GOV-SH1');
  await openDashTab(page, 'reports');
  const rows = await downloadedPosture(page);
  expect(Object.values(rows)).toEqual(Array(13).fill('UNKNOWN'));
});

test('merged monitoring exports distinguish collected empty from a missing account', async ({ page }) => {
  const inputs = { in_cloudtrail: { trailList: [] }, in_guardduty: { Detectors: [] },
    in_secrets: { SecretList: [] }, in_flowlogs: { FlowLogs: [] }, in_securityhub: { StandardsSubscriptions: [] } };
  const accounts = [monitoringAccount(owners[0], inputs), monitoringAccount(owners[1], {in_loggroups: {message: 'unavailable'}})];
  await loadProject(page, { _format: 'awsmap', _version: '2.0', multiViewMode: true, accounts, textareas: {} });
  await openDashTab(page, 'reports');
  for (const [account, status] of [[owners[0], 'FAIL'], [owners[1], 'UNKNOWN'], ['all', 'PARTIAL']]) {
    await page.locator('#rptAccountFilter').selectOption(account);
    const rows = await downloadedPosture(page);
    for (const service of ['CloudTrail', 'GuardDuty', 'VPC Flow Logs', 'Security Hub']) expect(rows[service]).toBe(status);
    expect(rows['Secrets Manager']).toBe(account === owners[0] ? 'N/A' : status);
    expect(rows['Log Groups']).toBe('UNKNOWN');
  }
  const controls = await page.evaluate(() => window._complianceFindings
    .filter(f => ['CIS-2.7', 'GOV-SH1'].includes(f.control)).map(f => [f.control, f._accountId]));
  expect(controls).toEqual([['CIS-2.7', owners[0]], ['GOV-SH1', owners[0]]]);
});
