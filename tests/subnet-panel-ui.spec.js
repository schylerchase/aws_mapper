const { test, expect } = require('./support/browser-test');
const { BASE, clickSubnet } = require('./helpers');

const vpcId = 'vpc-00000000000000011';
const subnetId = 'subnet-00000000000000021';
const gatewayId = 'tgw-00000000000000031';
const subnetName = 'Synthetic-application-private-segment-with-long-identity';

function syntheticProject() {
  const vpc = { VpcId: vpcId, OwnerId: '111111111111', CidrBlock: '10.27.0.0/16' };
  const subnet = { SubnetId: subnetId, VpcId: vpcId, AvailabilityZone: 'us-east-1a',
    CidrBlock: '10.27.1.0/24', AvailableIpAddressCount:251, Tags: [{ Key: 'Name', Value: subnetName }] };
  const route = { RouteTableId: 'rtb-00000000000000041', VpcId: vpcId, Associations: [{ SubnetId: subnetId }],
    Routes: [{ DestinationCidrBlock: '10.27.0.0/16', GatewayId: 'local' },
      { DestinationCidrBlock: '10.42.0.0/16', TransitGatewayId: gatewayId }] };
  const acl = { NetworkAclId: 'acl-00000000000000051', VpcId: vpcId, Associations: [{ SubnetId: subnetId }],
    Entries: [{ CidrBlock: '0.0.0.0/0', PortRange: { From: 3389, To: 3389 },
      Protocol: '6', RuleAction: 'allow', RuleNumber: 100, Egress: false }] };
  return { _format: 'awsmap', textareas: { in_vpcs: { Vpcs: [vpc] }, in_subnets: { Subnets: [subnet] },
    in_rts: { RouteTables: [route] }, in_nacls: { NetworkAcls: [acl] } } };
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded', '1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({
    name: 'ui-example.awsmap', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(syntheticProject()))
  });
  await expect(page.locator('#mapSvg .subnet-node')).toHaveCount(1);
  await clickSubnet(page);
});

function fontSize(locator) {
  return locator.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
}

test('subnet capacity, findings and breadcrumbs have readable defaults and resize with Text +', async ({ page }) => {
  const panel = page.locator('#detailPanel');
  const capacity = panel.getByText('IP Capacity', { exact: true });
  const note = panel.getByText(/256 total.*5 AWS reserved.*251 usable/);
  const finding = panel.getByText(/NACL allows RDP.*3389/).first();
  const remediation = panel.getByText(/Restrict NACL ingress/i).first();
  const crumb = panel.locator('#dpBreadcrumbs .dp-crumb-current');
  for (const [label, min] of [[capacity,13],[note,12],[finding,14],[remediation,13],[crumb,13]]) {
    await expect(label).toBeVisible();
    expect.soft(await fontSize(label)).toBeGreaterThanOrEqual(min);
  }
  const original = await fontSize(crumb);
  await page.locator('#dpSizeUp').click();
  expect(await fontSize(crumb)).toBeGreaterThan(original);
  await page.locator('#dpSizeReset').click();
  expect(await fontSize(crumb)).toBe(original);
});

test('route direction and subnet identity stay intact in a narrow drawer', async ({ page }) => {
  const arrowRow = page.locator('#detailPanel .fw-edit-row').filter({ hasText: '10.42.0.0/16' });
  await expect(arrowRow).toContainText('→');
  const handle = await page.locator('#dpResizeHandle').boundingBox();
  await page.mouse.move(handle.x + 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 150, handle.y + handle.height / 2);
  await page.mouse.up();
  const usage = page.locator('#dpSub').getByText('251/251 IPv4 available', { exact: true });
  const lines = await usage.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size;
  });
  expect(lines).toBe(1);
  await expect(page.locator('#dpTitle')).toContainText(subnetName);
  await expect(page.locator('#dpSub .copyable')).toHaveAttribute('data-copy', subnetId);
  await expect(arrowRow.getByText(gatewayId, {exact:false})).toBeVisible();
  await arrowRow.getByRole('button', { name: 'Edit route', exact: true }).click();
  await expect(page.locator('#dpBody [data-fw-form="route"] [data-field="dest"]')).toHaveValue('10.42.0.0/16');
  await page.locator('#dpBody [data-fw-action="cancel-edit"]').click();
  await expect(page.locator('#dpBody [data-fw-form="route"]')).toHaveCount(0);
});
