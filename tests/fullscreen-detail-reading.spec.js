const { test, expect } = require('./support/browser-test');
const { BASE, clickSubnet } = require('./helpers');

const owner = '111111111111';
const vpc = 'vpc-00000000000000110';
const subnet = 'subnet-00000000000000220';
const instance = 'i-00000000000000330';
const group = 'sg-00000000000000440';
const databaseHost = 'long-synthetic-application-database-identifier.example.invalid';

function networkInputs() {
  return {
    in_vpcs: { Vpcs: [{ OwnerId: owner, VpcId: vpc, CidrBlock: '10.18.0.0/16' }] },
    in_subnets: { Subnets: [{ OwnerId: owner, VpcId: vpc, SubnetId: subnet, CidrBlock: '10.18.1.0/24',
      AvailabilityZone: 'us-east-1a', Tags: [{ Key: 'Name', Value: 'Example private application subnet' }] }] },
    in_rts: { RouteTables: [{ VpcId: vpc, RouteTableId: 'rtb-00000000000000550', Associations: [{ SubnetId: subnet }],
      Routes: [{ DestinationCidrBlock: '10.18.0.0/16', GatewayId: 'local' }] }] },
    in_sgs: { SecurityGroups: [{ OwnerId: owner, VpcId: vpc, GroupId: group, GroupName: 'Example database clients',
      Description: 'Synthetic rule group description', IpPermissions: [{ IpProtocol: 'tcp', FromPort: 5432,
        ToPort: 5432, IpRanges: [{ CidrIp: '10.18.1.0/24' }] }], IpPermissionsEgress: [] }] },
    in_nacls: { NetworkAcls: [{ VpcId: vpc, NetworkAclId: 'acl-00000000000000660', Associations: [{ SubnetId: subnet }],
      Entries: [{ RuleNumber: 100, Protocol: '6', Egress: false, RuleAction: 'allow', CidrBlock: '0.0.0.0/0', PortRange: { From: 3389, To: 3389 } }] }] }
  };
}

function computeInputs() {
  return {
    in_ec2: { Reservations: [{ OwnerId: owner, Instances: [{ InstanceId: instance, VpcId: vpc, SubnetId: subnet,
      InstanceType: 't3.small', State: { Name: 'running' }, PrivateIpAddress: '10.18.1.21',
      Tags: [{ Key: 'Name', Value: 'Example application worker' }] }] }] },
    in_vols: { Volumes: [{ VolumeId: 'vol-00000000000000770', Size: 16, VolumeType: 'gp3',
      State: 'in-use', Attachments: [{ InstanceId: instance }] }] },
    in_enis: { NetworkInterfaces: [{ NetworkInterfaceId: 'eni-00000000000000880', VpcId: vpc, SubnetId: subnet,
      PrivateIpAddress: '10.18.1.21', InterfaceType: 'interface', Status: 'in-use', Attachment: { InstanceId: instance },
      Groups: [{ GroupName: 'Example database clients', GroupId: group }] }] },
    in_rds: { DBInstances: [{ DBInstanceIdentifier: 'example-database', Engine: 'postgres', DBInstanceClass: 'db.t3.small',
      DBInstanceStatus: 'available', DBSubnetGroup: { VpcId: vpc, Subnets: [{ SubnetIdentifier: subnet }] },
      Endpoint: { Address: databaseHost, Port: 5432 }, AllocatedStorage: 20 }] }
  };
}

async function openSubnet(page) {
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded', '1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({ name: 'fixture.awsmap', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ _format: 'awsmap', textareas: { ...networkInputs(), ...computeInputs() } })) });
  await expect(page.locator('.subnet-node')).toHaveCount(1);
  await clickSubnet(page);
  return page.locator('#detailPanel');
}

const font = el => parseFloat(getComputedStyle(el).fontSize);

test('fullscreen subnet fields use a readable scale and bounded columns at 2508px', async ({ page }) => {
  await page.setViewportSize({ width: 2508, height: 1253 });
  const panel = await openSubnet(page);
  const value = panel.locator('.dp-props .v').first();
  const compactFont = await value.evaluate(font);
  await panel.locator('#dpFullscreen').click();
  await panel.locator('#dpExpandAll').click();
  const samples = [
    [value, 16], [panel.locator('.dp-props .k').first(), 14], [panel.locator('.dp-row > .i').first(), 16],
    [panel.locator('.dp-sub-item').first(), 16], [panel.locator('.dp-sub-title').first(), 14],
    [panel.getByText(databaseHost + ':5432', { exact: true }), 16],
    [panel.getByText('Synthetic rule group description', {exact:true}), 14],
    [panel.locator('.fw-route-destination').first(), 16], [panel.locator('.dp-finding-message').first(), 16],
    [panel.locator('.dp-capacity p').first(), 14], [panel.locator('.dp-crumb-current'), 14]
  ];
  for (const [label,min] of samples) {
    await expect(label).toBeVisible();
    expect.soft(await label.evaluate(font), (await label.innerText()).slice(0,48)).toBeGreaterThanOrEqual(min);
  }
  expect((await panel.locator('.dp-grid').boundingBox()).width).toBeLessThanOrEqual(1680);
  const original = await value.evaluate(font);
  await panel.locator('#dpSizeUp').click();
  expect(await value.evaluate(font)).toBeGreaterThan(original);
  await panel.locator('#dpSizeReset').click();
  expect(await value.evaluate(font)).toBe(original);
  await page.keyboard.press('Control+=');
  expect(await value.evaluate(font)).toBeGreaterThan(original);
  await page.keyboard.press('Control+0');
  expect(await value.evaluate(font)).toBe(original);
  await panel.locator('#dpFullscreen').click();
  expect(await value.evaluate(font)).toBe(compactFont);
});

test('narrow fullscreen stacks the sections without clipping the database endpoint', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 850 });
  const panel = await openSubnet(page);
  await panel.locator('#dpFullscreen').click();
  await panel.locator('#dpExpandAll').click();
  await page.setViewportSize({ width: 430, height: 850 });
  const sections = await panel.locator('.resource-detail-sections > *:visible').all();
  expect(sections.length).toBeGreaterThan(1);
  let previousBottom = 0;
  for (const section of sections) {
    const box = await section.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(previousBottom - 1);
    previousBottom = box.y + box.height;
  }
  await panel.locator('#dpSizeUp').click();
  await expect(panel.getByText(databaseHost + ':5432', { exact: true })).toBeVisible();
  expect(await panel.locator('#dpBody').evaluate(el => el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
});
