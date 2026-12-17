const { test, expect } = require('./ui-controls');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const JSZip = require('../libs/jszip.min.js');

const root = path.resolve(__dirname, '..');
const vpc = { Vpcs: [{ VpcId: 'vpc-a1234567', OwnerId: '111122223333', CidrBlock: '10.0.0.0/16' }] };
const subnets = { Subnets: [{ SubnetId: 'subnet-a1234567', VpcId: 'vpc-a1234567',
  CidrBlock: '10.0.1.0/24', AvailabilityZone: 'us-east-1a' }] };

const kitName='aws-mapper-export-kit.zip';
const archivedKit=()=>path.join(path.dirname(process.env.EXE),kitName);
const fileDigest=async file=>require('node:crypto').createHash('sha256').update(await fs.readFile(file)).digest('hex');

async function verifyEmbeddedKit(page){
  const link=page.locator('#downloadCollectionScripts');
  await expect(link).toBeVisible();
  expect(await link.evaluate(a=>a.href)).toBe(new URL('dist/'+kitName,page.url()).href);
  const embedded=await page.archived.main.evaluate(()=>{
    const req=process.mainModule.require.bind(process.mainModule);
    const file=req('node:path').join(req('electron').app.getAppPath(),'dist','aws-mapper-export-kit.zip');
    return req('node:crypto').createHash('sha256').update(req('node:fs').readFileSync(file)).digest('hex');
  });
  const file=archivedKit();
  expect(await fileDigest(file)).toBe(embedded);
  return file;
}

async function verifySavedKit(download){
  expect(await fileDigest(await download.path())).toBe(await fileDigest(archivedKit()));
}

async function openKit(page, info) {
  let kit=path.join(root,'dist',kitName);
  if(page.archived){
    await page.goto(BASE);
    page.archived.mode='artifact';
    kit=await verifyEmbeddedKit(page);
    const viewport=page.viewportSize();
    page=await page.context().newPage();
    await page.setViewportSize(viewport);
  }
  const zip=await JSZip.loadAsync(await fs.readFile(kit));
  const folder = info.outputPath('unpacked');
  for (const file of Object.values(zip.files)) {
    if (file.dir) continue;
    const target = path.resolve(folder, file.name);
    expect(target.startsWith(folder + path.sep)).toBe(true);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, await file.async('nodebuffer'));
  }
  const viewer = path.join(folder, 'AWS-Mapper.html');
  // WebKit's setOffline(true) also blocks local file URLs.
  await page.route(/^https?:/, route => route.abort());
  await page.goto(pathToFileURL(viewer).href);
  await expect(page.locator('#kitChooseFolder')).toBeVisible();
  await expect(page.locator('#downloadCollectionScripts')).toBeHidden();
  return page;
}

async function exportFolder(info, name) {
  if (process.env.MAPPER_KIT_FIXTURES) return path.join(process.env.MAPPER_KIT_FIXTURES, name);
  const dir = info.outputPath(name);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'vpcs.json'), JSON.stringify(vpc));
  await fs.writeFile(path.join(dir, 'subnets.json'), JSON.stringify(subnets));
  return dir;
}

async function dropFiles(page, files) {
  await page.locator('#landingDash').evaluate((landing, files) => {
    const dataTransfer = new DataTransfer();
    for (const [name, text] of files) dataTransfer.items.add(new File([text], name, { type: 'application/json' }));
    landing.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
  }, files);
}

async function checkMap(page) {
  await expect(page.locator('.vpc-group').first()).toBeVisible();
  expect(await page.evaluate(() => [_rlCtx.vpcs.map(v => v.VpcId),
    _rlCtx.subnets.map(s => s.SubnetId)])).toEqual([['vpc-a1234567'], ['subnet-a1234567']]);
}

const {BASE,loadDemo}=require('./helpers');

test('packaged welcome instructions import a folder',async({page},info)=>{
  if(page.archived)page=await openKit(page,info);
  else{
    const kit=await JSZip.loadAsync(await fs.readFile(path.join(root,'dist/aws-mapper-export-kit.zip')));
    const body=await kit.file('AWS-Mapper.html').async('string');
    await page.route(BASE,route=>route.fulfill({contentType:'text/html',body}));
    await page.goto(BASE);
  }
  await page.click('#kitWelcomeHelp');
  await expect(page.locator('#collectionGuide')).toBeVisible();
  await page.click('#collectionGuide summary');
  await expect(page.locator('#kitConfigure')).toBeVisible();
  const picker=page.waitForEvent('filechooser');
  await page.click('#kitImport');
  await (await picker).setFiles(await exportFolder(info,'powershell-output'));
  await checkMap(page);
});

// Covers: main.js preload.js src/modules/collection-kit.js
test('sidebar offers instructions and the collection archive',async({page})=>{
  await loadDemo(page);
  if(await page.getAttribute('#sidebarToggle','aria-expanded')==='false')await page.click('#sidebarToggle');
  await page.click('#dlExportScript');
  await page.click('#kitMenuHelp');
  await expect(page.locator('#collectionGuide')).toBeVisible();
  await page.click('#kitClose');
  await expect(page.locator('#collectionGuide')).toBeHidden();
  await page.click('#dlExportScript');
  const pending=page.waitForEvent('download');
  await page.click('#exportScriptMenu .kit-download');
  const download=await pending;
  expect(download.suggestedFilename()).toBe('aws-mapper-export-kit.zip');
  if(page.archived){
    await verifySavedKit(download);
    await expect(page.locator('#nativeFileStatus')).toHaveText('Saved aws-mapper-export-kit.zip');
  }
});

// Covers: main.js preload.js src/modules/collection-kit.js
test('download includes both collectors and a guided offline viewer', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded', '1'));
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto(process.env.AWS_MAPPER_TEST_URL);
  const sidebar = await page.locator('.sidebar').boundingBox();
  const demo = await page.locator('#landingDemo').boundingBox();
  if(page.archived){
    expect(sidebar).toBeNull();
    expect(demo.x).toBeGreaterThanOrEqual(0);
    await expect(page.locator('#kitChooseFolder')).toBeInViewport();
  }else expect(demo.x).toBeGreaterThanOrEqual(sidebar.x + sidebar.width);
  const pending = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download collection scripts' }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('aws-mapper-export-kit.zip');
  if(page.archived)await verifySavedKit(download);
  const zip = await JSZip.loadAsync(await fs.readFile(await download.path()));
  expect(await zip.file('START-HERE.txt').async('string')).toContain('get-caller-identity');
  for (const filename of ['export-aws-data.sh', 'export-aws-data.ps1']) {
    expect(await zip.file(filename).async('string')).toBe(await fs.readFile(path.join(root,'scripts',filename),'utf8'));
  }
  expect(zip.file('AWS-Mapper.html')).toBeTruthy();
  expect((await zip.file('AWS-Mapper.html').async('string'))).toContain('kitChooseFolder');
  expect(Object.keys(zip.files).filter(name => name.endsWith('.json'))).toEqual([]);
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.locator('#kitShell').selectOption('bash');
  await page.locator('#kitProfile').fill('--help');
  await expect(page.locator('#kitCommands')).toBeHidden();
  await page.locator('#kitProfile').fill('team-read');
  await expect(page.locator('#kitConfigure')).toHaveText('aws configure sso --profile team-read');
  await page.locator('#kitRegion').fill('us-west-2');
  await expect(page.locator('#kitVerify')).toHaveText('aws sts get-caller-identity --profile team-read --region us-west-2');
  await expect(page.locator('#kitRun')).toHaveText('bash ./export-aws-data.sh -p team-read -r us-west-2');
  await page.locator('#kitShell').selectOption('pwsh');
  await expect(page.locator('#kitRun')).toContainText('-Profile team-read -Region us-west-2');
  await page.locator('#kitProfile').fill('invalid profile;');
  await expect(page.locator('#kitCommands')).toBeHidden();
  await expect(page.locator('#kitError')).toBeVisible();
});

test('offline folder picker renders PowerShell output', async ({ page }, info) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  page=await openKit(page, info);
  const sidebar = await page.locator('.sidebar').boundingBox();
  const welcome = await page.locator('.kit-welcome').boundingBox();
  expect(welcome.x).toBeGreaterThanOrEqual(sidebar.x + sidebar.width);
  await page.getByRole('button', { name: 'Collection instructions' }).click();
  const picker = page.waitForEvent('filechooser');
  await page.locator('#kitImport').click();
  await (await picker).setFiles(await exportFolder(info, 'powershell-output'));
  await checkMap(page);
});

test('offline drop renders Bash output and surfaces incomplete collections', async ({ page }, info) => {
  page=await openKit(page, info);
  await dropFiles(page, [['vpcs.json', '{']]);
  await expect(page.locator('#folderImportStatus')).toContainText('Invalid JSON');
  await page.locator('#folderImportCancel').click();
  const folder = await exportFolder(info, 'bash-output');
  const files = await Promise.all(['vpcs.json','subnets.json'].map(async name =>
    [name, await fs.readFile(path.join(folder, name), 'utf8')]));
  files.push(['_export-log.json', JSON.stringify([
    { file: 'vpcs.json', count: 1, status: 'OK' },
    { file: 'subnets.json', count: 1, status: 'OK' },
    { file: 'route-tables.json', status: 'ERROR' }
  ])]);
  await dropFiles(page, files);
  await checkMap(page);
  await expect(page.locator('#collectionWarning')).toContainText('Incomplete export');
});

test('offline folder drop reads every directory batch', async ({ page }, info) => {
  page=await openKit(page, info);
  await page.locator('#landingDash').evaluate((landing, { vpc, subnets }) => {
    const file = (name, json) => ({
      name, isFile: true, file: ok => ok(new File([JSON.stringify(json)], name))
    });
    const batches = [[file('vpcs.json', vpc)], [file('subnets.json', subnets)], []];
    const folder = { isDirectory: true, createReader: () => ({
      readEntries: ok => ok(batches.shift())
    }) };
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: {
      items: [{ webkitGetAsEntry: () => folder }]
    } });
    landing.dispatchEvent(event);
  }, { vpc, subnets });
  await checkMap(page);
});

