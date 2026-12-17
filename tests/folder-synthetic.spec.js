const { test, expect } = require('./support/browser-test');
const fs = require('node:fs/promises');
const path = require('node:path');
const { BASE, openDashTab } = require('./helpers');

const owner = '111111111111';
const east = 'vpc-00000000000000001';
const west = 'vpc-00000000000000002';
const snapshotId = 'snap-00000000000000007';

const network = (id, name) => ({
  VpcId: id, OwnerId: owner, State: 'available', CidrBlock: '10.0.0.0/16',
  Tags: [{ Key: 'Name', Value: name }]
});

async function uploadDirectory(page, testInfo, files, trigger = '#ctaImportFolder') {
  const root = testInfo.outputPath('aws-export');
  for (const [relativePath, data] of Object.entries(files)) {
    const target = path.join(root, relativePath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, JSON.stringify(data));
  }
  const selected = page.waitForEvent('filechooser');
  await page.locator(page.archived&&trigger==='#ctaImportFolder'?'#kitChooseFolder':trigger).click();
  await (await selected).setFiles(root);
  await expect(page.locator('#sidebarToggle')).toHaveAttribute('aria-expanded', 'false');
}

async function getReportInventory(page) {
  await openDashTab(page, 'reports');
  const result = page.waitForEvent('download');
  await page.locator('#rptExportHTML').click();
  const file = await result;
  const text = await fs.readFile(await file.path(), 'utf8');
  return page.evaluate(html => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return JSON.parse(doc.querySelector('#rpt-embedded-data').textContent).inventoryData;
  }, text);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('aws_mapper_onboarded', '1');
    Object.defineProperty(window, 'showDirectoryPicker', {
      value: () => Promise.reject(new DOMException('Picker blocked by the host', 'SecurityError'))
    });
  });
  await page.goto(BASE);
});

test('real directory upload preserves region evidence with empty optional subnet results', async ({ page }, testInfo) => {
  await uploadDirectory(page, testInfo, {
    'prod/us-east-1/vpcs.json': { Vpcs: [network(east, 'East VPC')] },
    'prod/us-east-1/subnets.json': { Subnets: [{ VpcId: east, OwnerId: owner, SubnetId: 'subnet-00000000000000001',
      AvailabilityZone: 'us-east-1a', CidrBlock: '10.0.1.0/24' }] },
    'prod/us-west-2/vpcs.json': { Vpcs: [network(west, 'West VPC')] },
    'prod/us-west-2/subnets.json': { Subnets: [] }
  });
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(2);
  await expect(page.locator('#mapSvg .subnet-node')).toHaveCount(1);
  const expected = [[east, 'us-east-1'], [west, 'us-west-2']];
  const regionRows = data => data.filter(r => r.type === 'VPC').map(r => [r.id, r.region]).sort();
  expect(regionRows(await getReportInventory(page))).toEqual(expected);
  const saving = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  const project = await fs.readFile(await (await saving).path());
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({
    name: 'restored.awsmap', mimeType: 'application/json', buffer: project
  });
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(2);
  expect(regionRows(await getReportInventory(page))).toEqual(expected);
});

test('regional resources survive a directory import when their region has no VPC', async ({ page }, testInfo) => {
  await uploadDirectory(page, testInfo, {
    'us-east-1/vpcs.json': { Vpcs: [network(east, 'East VPC')] },
    'us-west-2/vpcs.json': { Vpcs: [] },
    'us-west-2/snapshots.json': { Snapshots: [{ SnapshotId: snapshotId, OwnerId: owner,
      Description: 'Invoice backup', State: 'completed', VolumeSize: 12 }] }
  });
  await expect(page.locator(`#mapSvg .vpc-group[data-vpc-id="${east}"]`)).toBeVisible();
  const inventory = await getReportInventory(page);
  expect(inventory.find(row => row.id === snapshotId)).toMatchObject({ name: 'Invoice backup', region: 'us-west-2' });
});

test('legacy flat export keeps region unknown without location evidence', async ({ page }, testInfo) => {
  await uploadDirectory(page, testInfo, { 'vpcs.json': { Vpcs: [network(east, 'Legacy VPC')] } });
  await expect(page.locator(`#mapSvg .vpc-group[data-vpc-id="${east}"]`)).toBeVisible();
  const inventory = await getReportInventory(page);
  expect(inventory.find(row => row.id === east)).toMatchObject({ name: 'Legacy VPC', region: 'unknown' });
});

test('editing-state Import Folder opens a standard directory chooser', async ({ page }, testInfo) => {
  if(page.archived)await require('./rc/exe-inputs.cjs').openSidebar(page);
  else await page.locator('#ctaPasteJson').click();
  await uploadDirectory(page, testInfo, {
    'us-east-1/vpcs.json': { Vpcs: [network(east, 'Editing-state folder')] }
  }, (page.archived?'#importFolderBtn':'#importFolderBrowser'));
  await expect(page.locator('#folderImportDialog')).not.toBeVisible();
  await expect(page.locator('#mapSvg .vpc-group')).toContainText('Editing-state folder');
});

test('a real directory drop imports a regional export when the embedded picker is suppressed', async ({ page, browserName }, testInfo) => {
  test.skip(browserName !== 'chromium', 'Native directory drag injection uses the Chromium DevTools protocol.');
  const root = testInfo.outputPath('drop-export');
  const regional = path.join(root, 'us-west-2');
  await fs.mkdir(regional, { recursive: true });
  await fs.writeFile(path.join(regional, 'vpcs.json'), JSON.stringify({ Vpcs: [network(west, 'Dropped folder')] }));
  await page.evaluate(() => {
    document.querySelector('#folderImportFiles').click = () => {};
  });
  if(!page.archived){
    await page.locator('#ctaImportFolder').click();
    await expect(page.getByRole('dialog', { name: 'Import an export folder' })).toBeVisible();
  }
  const bounds = await page.locator(page.archived?'#landingDash':'#folderDropTarget').boundingBox();
  const cdp = await page.context().newCDPSession(page);
  try {
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await cdp.send('Input.dispatchDragEvent', {
        type, x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2,
        data: { items: [], files: [root], dragOperationsMask: 1 }
      });
    }
  } finally { await cdp.detach(); }
  await expect(page.locator('#folderImportDialog')).not.toBeVisible();
  await expect(page.locator('#sidebarToggle')).toHaveAttribute('aria-expanded', 'false');
  const inventory = await getReportInventory(page);
  expect(inventory.find(row => row.id === west)).toMatchObject({ name: 'Dropped folder', region: 'us-west-2' });
});

test('a common wrapper around a collector export preserves its account and region', async ({ page }, testInfo) => {
  await uploadDirectory(page, testInfo, {
    'unpacked/aws-export-multi-20261208/prod/us-west-2/vpcs.json': { Vpcs: [network(west, 'Wrapped export')] }
  });
  await expect(page.locator('#mapSvg .vpc-group')).toContainText('Wrapped export');
  const inventory = await getReportInventory(page);
  expect(inventory.find(row => row.id === west).region).toBe('us-west-2');
});

test('an unrecognized JSON folder keeps the map and gives an actionable message', async ({ page }, testInfo) => {
  await uploadDirectory(page, testInfo, { 'vpcs.json': { Vpcs: [network(east, 'Original map')] } });
  await expect(page.locator('#mapSvg .vpc-group')).toContainText('Original map');
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  const bad = testInfo.outputPath('wrong-folder');
  await fs.mkdir(bad, { recursive: true });
  await fs.writeFile(path.join(bad, 'notes.json'), '{"note":"not inventory"}');
  const chosen = page.waitForEvent('filechooser');
  await page.locator((page.archived?'#importFolderBtn':'#importFolderBrowser')).click();
  await (await chosen).setFiles(bad);
  if(page.archived)await expect(page.locator('#uploadStatus')).toContainText('vpcs.json');
  else{
    await expect(page.locator('#folderImportStatus')).toContainText('vpcs.json');
    await page.locator('#folderImportCancel').click();
  }
  await expect(page.locator('#folderImportDialog')).toBeHidden();
  await expect(page.locator('#sidebarToggle')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#mapSvg .vpc-group')).toContainText('Original map');
});
