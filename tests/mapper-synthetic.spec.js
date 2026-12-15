const { test, expect } = require('./support/browser-test');
const { BASE, openDashTab } = require('./helpers');

const ACCOUNT_A = '111111111111';
const ACCOUNT_B = '222222222222';
const nameTag = value => [{ Key: 'Name', Value: value }];

function network(index, region = 'us-east-1', owner = ACCOUNT_A) {
  const vpcId = 'vpc-' + String(index).padStart(8, '0');
  const subnetId = 'subnet-' + String(index).padStart(8, '0');
  return {
    vpc: { VpcId: vpcId, OwnerId: owner, CidrBlock: `10.${index}.0.0/16`, Tags: nameTag('Network ' + index) },
    subnet: { SubnetId: subnetId, VpcId: vpcId, OwnerId: owner, AvailabilityZone: region + 'a',
      CidrBlock: `10.${index}.1.0/24`, Tags: nameTag('Segment ' + index) }
  };
}

function project(networks, extra = {}) {
  return { _format: 'awsmap', _version: '1.0', layout: 'grid', textareas: {
    in_vpcs: { Vpcs: networks.map(n => n.vpc) }, in_subnets: { Subnets: networks.map(n => n.subnet) }, ...extra
  } };
}

function peering(a, b, code, name) {
  return { VpcPeeringConnectionId: 'pcx-' + code, Status: { Code: code }, Tags: nameTag(name),
    RequesterVpcInfo: { VpcId: a.vpc.VpcId, CidrBlock: a.vpc.CidrBlock, OwnerId: a.vpc.OwnerId },
    AccepterVpcInfo: { VpcId: b.vpc.VpcId, CidrBlock: b.vpc.CidrBlock, OwnerId: b.vpc.OwnerId } };
}

async function upload(page, data) {
  await page.locator('#loadProjectInput').setInputFiles({
    name: 'synthetic.awsmap', mimeType: 'application/json',
    buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data))
  });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded', '1'));
  await page.goto(BASE);
  await page.waitForFunction(() => typeof _loadProjectData === 'function');
  await expect(page.locator('#landingDash')).toBeVisible();
});

test('file import places labeled VPCs and subnets and draws only active peering', async ({ page }) => {
  const a = network(1), b = network(2);
  await upload(page, project([a, b], { in_peer: { VpcPeeringConnections: [
    peering(a, b, 'active', 'Live connection'), peering(a, b, 'deleted', 'Retired connection')
  ] } }));
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(2);
  await expect(page.locator('#mapSvg .subnet-node')).toHaveCount(2);
  for (const [index, n] of [a, b].entries()) {
    await expect(page.locator(`#mapSvg .vpc-group[data-vpc-id="${n.vpc.VpcId}"]`)).toContainText('Network ' + (index + 1));
    const subnet = page.locator(`#mapSvg .subnet-node[data-subnet-id="${n.subnet.SubnetId}"]`);
    await expect(subnet).toContainText('Segment ' + (index + 1));
    const inside = await subnet.evaluate((node, id) => {
      const parent = document.querySelector(`.vpc-group[data-vpc-id="${id}"] rect`).getBBox();
      const child = node.querySelector('rect').getBBox();
      return child.x >= parent.x && child.y >= parent.y &&
        child.x + child.width <= parent.x + parent.width && child.y + child.height <= parent.y + parent.height;
    }, n.vpc.VpcId);
    expect(inside).toBe(true);
  }
  await expect(page.locator('#mapSvg .peering-line')).toHaveCount(1);
  await expect(page.locator('#mapSvg .peering-label-g text')).toHaveText(['Live connection']);
  await expect(page.locator('#mapSvg')).not.toContainText('Retired connection');
  const links = page.locator('#mapSvg .peering-line');
  const endpoints = await links.evaluateAll(paths => paths.map(path => {
    const boxes = [...document.querySelectorAll('.vpc-group')].map(group => ({
      id: group.dataset.vpcId, rect: group.querySelector('rect').getBBox()
    }));
    return [0, path.getTotalLength()].map(distance => {
      const point = path.getPointAtLength(distance);
      return boxes.find(({ rect }) => point.x >= rect.x && point.x <= rect.x + rect.width &&
        point.y >= rect.y - 0.01 && point.y <= rect.y + rect.height + 0.01)?.id;
    }).sort();
  }));
  for (const ids of endpoints) expect(ids).toEqual([a.vpc.VpcId, b.vpc.VpcId]);
});

test('compliance table identifies exactly the missing and failed flow logs', async ({ page }) => {
  const [good, missing, failed] = [1, 2, 3].map(i => network(i));
  const log = (n, delivery) => ({ ResourceId: n.vpc.VpcId, FlowLogId: 'fl-' + n.vpc.VpcId.slice(4),
    FlowLogStatus: 'ACTIVE', DeliverLogsStatus: delivery, TrafficType: 'ALL' });
  await upload(page, project([good, missing, failed], { in_flowlogs: { FlowLogs: [
    log(good, 'SUCCESS'), log(failed, 'FAILED')
  ] } }));
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(3);
  await openDashTab(page, 'compliance');
  await page.locator('#compViewToggle [data-view="table"]').click();
  await page.locator('#compSearch').fill('CIS-2.7');
  const rows = page.locator('#compTbody tr').filter({ hasText: 'CIS-2.7' });
  await expect(rows).toHaveCount(2);
  const resources = await rows.locator('.comp-jump-btn').evaluateAll(buttons => buttons.map(b => b.dataset.rid).sort());
  expect(resources).toEqual([missing.vpc.VpcId, failed.vpc.VpcId]);
});

test('invalid input preserves the map and a new single project replaces both merged accounts', async ({ page }) => {
  const a = network(1), b = network(2, 'us-west-2', ACCOUNT_B), next = network(3);
  const accounts = [a, b].map(n => ({ id: n.vpc.OwnerId, label: 'Synthetic ' + n.vpc.OwnerId,
    textareas: project([n]).textareas }));
  await upload(page, { _format: 'awsmap', _version: '2.0', layout: 'grid', multiViewMode: true, textareas: {}, accounts });
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(2);
  await upload(page, '{broken json');
  await expect(page.getByText(/^Failed to load:/)).toBeVisible();
  await expect(page.locator(`#mapSvg .vpc-group[data-vpc-id="${b.vpc.VpcId}"]`)).toBeVisible();
  await upload(page, project([next]));
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  await expect(page.locator(`#mapSvg .vpc-group[data-vpc-id="${next.vpc.VpcId}"]`)).toBeVisible();
  await expect(page.locator('#mapSvg .subnet-node')).toHaveCount(1);
  await expect(page.locator('#mapSvg')).not.toContainText('Network 1');
});

test('a wrong-shaped project cannot replace a valid inventory', async ({ page }) => {
  const original = network(1);
  await upload(page, project([original]));
  const vpc = page.locator(`#mapSvg .vpc-group[data-vpc-id="${original.vpc.VpcId}"]`);
  await expect(vpc).toBeVisible();
  await upload(page, { _format: 'awsmap', textareas: ['not an inventory'] });
  await expect(page.getByText('Invalid project file', { exact: true })).toBeVisible();
  await expect(vpc).toBeVisible();
});
