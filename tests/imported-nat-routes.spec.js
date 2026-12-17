const fs = require('node:fs/promises');
const path = require('node:path');
const {test, expect} = require('./support/browser-test');
const {BASE} = require('./helpers');

const owner = '111122223333';
const region = 'us-east-1';
const vpc = 'vpc-00000000000000002';
const hub = 'vpc-00000000000000001', hubSubnet = 'subnet-00000000000000005';
const hubNat = 'nat-00000000000000003';
const activeNat = 'nat-00000000000000001';
const spareNat = 'nat-00000000000000002';
const subnetIds = [1, 2, 3, 4].map(n => 'subnet-' + n.toString().padStart(17, '0'));
const defaultCidr = '0.0.0.0/0', privateCidr = '192.0.2.0/24', staleCidr = '198.51.100.0/24';
const tags = name => [{Key:'Name', Value:name}];

function table(number, subnetId, routes) {
  const RouteTableId = 'rtb-' + number.toString().padStart(17, '0');
  const association = {RouteTableId, Main:!subnetId, AssociationState:{State:'associated'}};
  if (subnetId) association.SubnetId = subnetId;
  return {OwnerId:owner, VpcId:vpc, RouteTableId, Associations:[association], Routes:routes};
}

function route(destination, gateway, State = 'active') {
  return {DestinationCidrBlock:destination, NatGatewayId:gateway, State, Origin:'CreateRoute'};
}

function collectorFiles() {
  const Vpcs = [
    {OwnerId:owner, VpcId:hub, CidrBlock:'10.20.0.0/16', Tags:tags('Network hub')},
    {OwnerId:owner, VpcId:vpc, CidrBlock:'10.21.0.0/16', Tags:tags('Application spoke')}
  ];
  const Subnets = subnetIds.map((SubnetId, i) => ({SubnetId, VpcId:vpc, OwnerId:owner,
    AvailabilityZone:region + 'a', CidrBlock:'10.21.' + i + '.0/24', State:'available',
    Tags:tags(['Gateway placement','Explicit consumer','Main consumer','Blackhole consumer'][i])}));
  Subnets.push({SubnetId:hubSubnet, VpcId:hub, OwnerId:owner, CidrBlock:'10.20.1.0/24', AvailabilityZone:region + 'a'});
  const NatGateways = [activeNat, spareNat].map(NatGatewayId => ({VpcId:vpc, SubnetId:subnetIds[0],
    NatGatewayId, ConnectivityType:'public', State:'available', AvailabilityMode:'zonal'}));
  NatGateways.push({NatGatewayId:hubNat, VpcId:hub, SubnetId:hubSubnet, State:'available', ConnectivityType:'private'});
  const RouteTables = [
    {...table(5, null, [route('203.0.113.0/24', hubNat)]), VpcId:hub},
    table(1, null, [route(privateCidr, activeNat)]),
    table(2, subnetIds[0], [{DestinationCidrBlock:'10.21.0.0/16', GatewayId:'local', State:'active'}]),
    table(3, subnetIds[1], [route(defaultCidr, activeNat)]),
    table(4, subnetIds[3], [route(staleCidr, activeNat, 'blackhole'), route(defaultCidr, spareNat, 'blackhole')])
  ];
  return {'vpcs.json':{Vpcs}, 'subnets.json':{Subnets}, 'nat-gateways.json':{NatGateways}, 'route-tables.json':{RouteTables}};
}

async function importCollector(page, info) {
  const root = info.outputPath('known-aws-export');
  const dir = path.join(root, 'development', region);
  await fs.mkdir(dir, {recursive:true});
  for (const [name, data] of Object.entries(collectorFiles()))
    await fs.writeFile(path.join(dir, name), JSON.stringify(data));
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.locator((page.archived?'#kitChooseFolder':'#ctaImportFolder')).click()]);
  await picker.setFiles(root);
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(2);
}

async function inspectRoutes(page, gateway, layout) {
  await gateway.hover();
  const tooltip = page.locator('#tooltip');
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText(defaultCidr);
  await expect(tooltip).toContainText(privateCidr);
  await expect(tooltip).not.toContainText(staleCidr);
  const caption = page.locator('.route-label-g.visible[data-gid="' + activeNat + '"]');
  await expect(caption).toBeVisible();
  await expect(caption).toContainText('2 destinations → NAT');
  if (layout === 'landingzone') {
    const branches = page.locator('.lz-overlay path[data-sid][data-gid="' + activeNat + '"]');
    await expect(branches).toHaveCount(2);
    expect((await branches.evaluateAll(paths => paths.map(edge => edge.dataset.sid))).sort()).toEqual(subnetIds.slice(1, 3));
  }
}

async function inspectDrawer(page, gateway) {
  await gateway.click();
  const panel = page.locator('#detailPanel.open');
  await expect(panel.locator('#dpSub')).toContainText(activeNat);
  await panel.getByRole('button', {name:/Connected Subnets/i}).click();
  const consumers = panel.locator('.record-relations [data-act="sub"]:visible');
  await expect(consumers).toHaveCount(2);
  expect((await consumers.evaluateAll(rows => rows.map(row => row.dataset.id))).sort()).toEqual(subnetIds.slice(1, 3));
}

async function inspectUnusedNat(page, svg, layout, gateway) {
  await gateway.hover();
  const tooltip = page.locator('#tooltip');
  await expect(tooltip).toContainText(spareNat);
  await expect(tooltip).toContainText('No active subnet route found in the imported data.');
  await expect(tooltip).not.toContainText(defaultCidr);
  await expect(tooltip).not.toContainText(privateCidr);
  await expect(svg.locator('.route-label-g.visible[data-gid="' + spareNat + '"]')).toHaveCount(0);
  if (layout === 'landingzone') {
    await expect(svg.locator('path.route-trunk[data-gid="' + spareNat + '"][data-vid="' + vpc + '"]')).toBeAttached();
    await expect(svg.locator('.lz-overlay path[data-sid][data-gid="' + spareNat + '"]')).toHaveCount(0);
  }
}

for (const layout of ['grid','landingzone']) {
  test('imported NAT shows only effective route destinations and consumer subnets in ' + layout, async ({page}, info) => {
    await importCollector(page, info);
    await page.locator('#zoomLayoutSel [data-layout="' + layout + '"]').click();
    await page.locator('#zoomFit').click();
    const svg = page.locator('#mapSvg');
    await expect(svg).not.toHaveClass(/map-moving|map-rendering/);
    const gateway = id => svg.locator('[data-map-action="open-gateway"][data-gwid="' + id + '"] > circle');
    const caption = id => svg.locator('.route-label-g.visible[data-gid="' + id + '"]');
    await inspectRoutes(page, gateway(activeNat), layout);
    await gateway(hubNat).hover();
    await expect(caption(hubNat)).toContainText('203.0.113.0/24 → NAT');
    await expect(page.locator('#tooltip')).not.toContainText(privateCidr);
    if (layout === 'grid') {
      await svg.locator('.subnet-node[data-subnet-id="' + subnetIds[2] + '"]').hover();
      await expect(caption(activeNat)).toContainText(privateCidr + ' → NAT');
    }
    await inspectUnusedNat(page, svg, layout, gateway(spareNat));
    await inspectDrawer(page, gateway(activeNat));
  });
}
