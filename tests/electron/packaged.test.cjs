const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { _electron, expect } = require('@playwright/test');
const JSZip = require('../../libs/jszip.min.js');
const {verifyNativeDemo,verifyNativeTerraform}=require('./demo-exports.cjs');

const exe = process.env.AWS_MAPPER_ELECTRON_EXE;
const account = '111111111111';
const vpc = 'vpc-00000000000000042';

async function readWorkbook(file) {
  const source = await fs.readFile(require.resolve('../../libs/xlsx.bundle.min.js'), 'utf8');
  const xlsx = vm.runInNewContext(source + '\nXLSX');
  const book = xlsx.read(await fs.readFile(file), { type: 'buffer' });
  return Object.fromEntries(book.SheetNames.map(name => [name, xlsx.utils.sheet_to_json(book.Sheets[name], { header: 1 })]));
}

async function createInventory(root) {
  const dir = path.join(root, 'inventory', 'us-west-2');
  await fs.mkdir(dir, { recursive: true });
  const files = {
    'vpcs.json': { Vpcs: [{ VpcId: vpc, OwnerId: account, CidrBlock: '10.42.0.0/16', Tags: [{ Key: 'Name', Value: 'Desktop fixture' }] }] },
    'subnets.json': { Subnets: [{ SubnetId: 'subnet-00000000000000042', OwnerId: account, VpcId: vpc,
      CidrBlock: '10.42.1.0/24', AvailabilityZone: 'us-west-2a' }] },
    'rds.json': { DBInstances: [{ DBInstanceIdentifier: 'fixture-db', Engine: 'postgres', MultiAZ: false,
      BackupRetentionPeriod: 0, DBInstanceClass: 'db.t3.micro', DBInstanceStatus: 'available',
      DBSubnetGroup: { VpcId: vpc, Subnets: [{ SubnetIdentifier: 'subnet-00000000000000042' }] } }] }
  };
  await Promise.all(Object.entries(files).map(([name, value]) => fs.writeFile(path.join(dir, name), JSON.stringify(value))));
  return path.dirname(dir);
}

async function setDialogPath(app, kind, value) {
  await app.evaluate(({ dialog }, {kind, value}) => {
    if (kind === 'open') dialog.showOpenDialog = async () => ({ canceled: !value, filePaths: value ? [value] : [] });
    else {
      globalThis.mapperSaveResult = 'pending';
      dialog.showSaveDialog = async () => {
        globalThis.mapperSaveResult = value ? 'chosen' : 'cancelled';
        return { canceled: !value, filePath: value };
      };
    }
  }, {kind, value});
}

async function writtenFile(root, app, page, selector, file) {
  const fullPath = path.join(root, file);
  await setDialogPath(app, 'save', fullPath);
  await page.locator(selector).evaluate(button => button.click());
  await expect.poll(async () => (await fs.stat(fullPath).catch(() => ({ size: 0 }))).size,
    { message: 'Native file export: ' + file, timeout: 10000 }).toBeGreaterThan(0);
  if (selector === '#saveProjectBtn') {
    await expect(page.getByText('Saved ' + file, {exact: true})).toBeVisible();
  } else if (['#rptExportDOCX', '#rptExportXLSX'].includes(selector)) {
    await expect(page.locator(selector)).toBeEnabled();
  } else if (selector === '#budrExportXLSX') {
    await expect(page.getByText('Saved: ' + fullPath, {exact: true})).toBeVisible();
  } else {
    await expect(page.getByText('Exported: ' + file, {exact: true})).toBeVisible();
  }
  return fullPath;
}

async function verifySaveFeedback(root, app, page) {
  await page.evaluate(() => openUnifiedDash('reports'));
  for (const selector of ['#rptExportDOCX','#rptExportXLSX']) {
    await app.evaluate(({dialog}) => {
      dialog.showSaveDialog = () => new Promise(resolve => { globalThis.cancelTestSave = resolve; });
    });
    await page.locator(selector).evaluate(button => button.click());
    await expect.poll(() => app.evaluate(() => typeof globalThis.cancelTestSave)).toBe('function');
    const wasBusy = await page.locator(selector).isDisabled();
    await app.evaluate(() => {
      globalThis.cancelTestSave({canceled: true});
      delete globalThis.cancelTestSave;
    });
    assert.equal(wasBusy, true, 'export stays busy until native save returns');
    await expect(page.getByText('Export cancelled', { exact: true })).toBeVisible();
    await expect(page.locator(selector)).toBeEnabled();
  }
  await setDialogPath(app, 'save', path.join(root, 'absent-directory', 'report.docx'));
  await page.locator('#rptExportDOCX').evaluate(button => button.click());
  await expect(page.getByText(/^Export failed:.*ENOENT/)).toBeVisible();
}

async function verifyScanTextSize(modal) {
  const measurements = await modal.evaluate(dialog => {
    const root = document.documentElement;
    const original = root.style.getPropertyValue('--txt-scale');
    try {
      return [1, 1.45, 2.5].map(scale => {
        root.style.setProperty('--txt-scale', String(scale));
        const text = [...dialog.querySelectorAll('h2, label, input, button, #scanStatus, #scanLog')];
        const fontSizes = text.map(el => parseFloat(getComputedStyle(el).fontSize));
        const bounds = dialog.getBoundingClientRect();
        const fits = dialog.scrollWidth <= dialog.clientWidth + 1
          && bounds.width <= innerWidth && bounds.height <= innerHeight;
        return {scale, fontSizes, fits};
      });
    } finally {
      if (original) root.style.setProperty('--txt-scale', original);
      else root.style.removeProperty('--txt-scale');
    }
  });
  for (const {scale, fontSizes, fits} of measurements) {
    assert.ok(fits, 'Scan dialog fits at ' + scale);
    fontSizes.forEach((size, i) => assert.ok(
      Math.abs(size - measurements[0].fontSizes[i] * scale) < 0.1, 'Scan text scales at ' + scale
    ));
  }
}

async function verifyScanRecovery(page) {
  await page.locator('#scanAwsBtn').evaluate(button => button.click());
  const modal = page.locator('#scanModal');
  await verifyScanTextSize(modal);
  await expect(page.locator('#scanMethod')).toBeFocused();
  await expect(page.getByLabel('Region', {exact:true})).toBeVisible();
  await page.locator('#scanStart').focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('#scanMethod')).toBeFocused();
  const appearance = await modal.evaluate(dialog => {
    const root = document.documentElement;
    const oldTheme = root.getAttribute('data-theme');
    const backgrounds = ['dark','light'].map(theme => {
      root.setAttribute('data-theme', theme);
      return getComputedStyle(dialog).backgroundColor;
    });
    if (oldTheme === null) root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', oldTheme);
    const bounds = dialog.getBoundingClientRect();
    return { backgrounds, fits: bounds.left >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight };
  });
  assert.notEqual(appearance.backgrounds[0], appearance.backgrounds[1]);
  assert.equal(appearance.fits, true);
  await page.locator('#scanMethod').selectOption('profile');
  await page.locator('#scanProfile').fill('missing-profile');
  await page.locator('#scanRegion').fill('us-east-1');
  await page.locator('#scanStart').click();
  await expect(page.locator('#scanIdentity')).toContainText('AWS CLI not found');
  await expect(page.locator('#scanAbort')).toBeHidden();
  await expect(modal).toHaveAccessibleName('Scan AWS account');
  await expect(page.locator('#scanProfile')).toHaveValue('missing-profile');
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveText(/Desktop fixture/);
}

// Covers: main.js
test('packaged Windows Electron workflows', {skip: !exe, timeout: 420000}, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'awsmapper-packaged-'));
  const inventory = await createInventory(root);
  const win = process.env.SystemRoot || 'C:\\Windows';
  const env = { ...process.env, PATH: [path.join(win, 'System32'), win].join(path.delimiter) };
  env.PORTABLE_EXECUTABLE_FILE = exe;
  const app = await _electron.launch({ executablePath: exe, timeout: 30000, env,
    args: ['--user-data-dir=' + path.join(root, 'profile'), '--disable-gpu', '--proxy-server=127.0.0.1:9'] });
  try {
    await t.test('portable Tools menu explains replacement without checking for updates', async () => {
      const result = await app.evaluate(async ({app, Menu, dialog}) => {
        const load = process.getBuiltinModule('node:module').createRequire(app.getAppPath() + '/package.json');
        const updater = load('electron-updater').autoUpdater;
        const messages = [];
        let checks = 0;
        const count = () => checks++;
        const original = dialog.showMessageBox;
        updater.on('checking-for-update', count);
        dialog.showMessageBox = async (_, options) => { messages.push(options.message); return {response:0}; };
        try {
          const tools = Menu.getApplicationMenu().items.find(item => item.label === 'Tools');
          tools.submenu.items.find(item => item.label === 'Check for Updates...').click();
          await new Promise(resolve => setTimeout(resolve, 6500));
          return {checks, messages};
        } finally {
          dialog.showMessageBox = original;
          updater.removeListener('checking-for-update', count);
        }
      });
      assert.equal(result.checks, 0);
      assert.equal(result.messages.length, 1);
      assert.match(result.messages[0], /portable copy.*replace the EXE/i);
    });
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    await page.evaluate(() => localStorage.setItem('aws_mapper_onboarded', '1'));
    await page.reload();
    await t.test('loads the packaged renderer, stylesheet and preload', async () => {
      assert.equal(await app.evaluate(({ app }) => app.isPackaged), true);
      assert.equal(await app.evaluate(({ app }) => app.getVersion()), require('../../package.json').version);
      await expect(page.locator('#landingDash')).toBeVisible();
      assert.equal(await page.evaluate(() => window.electronAPI?.isElectron), true);
      assert.ok(await page.evaluate(() =>
        Array.from(document.styleSheets).some(sheet => sheet.href?.includes('/src/styles/main.css') && sheet.cssRules.length > 20)));
    });
    await t.test('imports real regional JSON files through native folder IPC', async () => {
      await setDialogPath(app, 'open', inventory);
      await page.locator('#importFolderBtn').evaluate(button => button.click());
      await expect(page.locator('#mapSvg .vpc-group')).toHaveText(/Desktop fixture/);
      await expect(page.locator('#mapSvg .subnet-node')).toHaveCount(1);
    });
    await t.test('recovers from a missing CLI and returns focus without replacing data', () => verifyScanRecovery(page));
    await t.test('saves and reopens a project from disk, and handles native cancellation', async () => {
      const project = await writtenFile(root, app, page, '#saveProjectBtn', 'sample.awsmap');
      const saved = JSON.parse(await fs.readFile(project, 'utf8'));
      assert.match(JSON.stringify(saved.textareas) + JSON.stringify(saved.accounts), /Desktop fixture/);
      await page.locator('#clearBtn').evaluate(button => button.click());
      await setDialogPath(app, 'open', project);
      await page.locator('#loadProjectBtn').evaluate(button => button.click());
      await expect(page.locator('#mapSvg .vpc-group')).toHaveText(/Desktop fixture/);
      await setDialogPath(app, 'open', null);
      assert.equal(await page.evaluate(() => window.electronAPI.openFile()), null);
      await setDialogPath(app, 'save', null);
      await page.locator('#saveProjectBtn').click();
      await expect.poll(() => app.evaluate(() => globalThis.mapperSaveResult)).toBe('cancelled');
      assert.deepEqual(JSON.parse(await fs.readFile(project, 'utf8')), saved);
      const notice = page.locator('#nativeFileStatus');
      await expect(notice).toHaveText('Save cancelled');
      await expect(notice).toBeVisible();
      await setDialogPath(app, 'save', path.join(root, 'absent-directory', 'sample.awsmap'));
      await page.locator('#saveProjectBtn').click();
      await expect(page.getByText(/^Could not save project\..*ENOENT/)).toBeVisible();
      await expect(page.locator('#mapSvg .vpc-group')).toHaveText(/Desktop fixture/);
    });
    await t.test('reports cancelled and failed native exports accurately', () => verifySaveFeedback(root, app, page));
    await t.test('writes readable HTML, technical DOCX and XLSX from Report Builder', async () => {
      await page.evaluate(() => openUnifiedDash('reports'));
      const html = await fs.readFile(await writtenFile(root, app, page, '#rptExportHTML', 'report.html'), 'utf8');
      const rows = await page.evaluate(text => JSON.parse(new DOMParser().parseFromString(text, 'text/html')
        .querySelector('#rpt-embedded-data').textContent).inventoryData, html);
      assert.ok(rows.some(row => row.id === vpc && row.region === 'us-west-2'));
      await page.locator('#rptDocxTone').selectOption('technical');
      const word = await JSZip.loadAsync(await fs.readFile(await writtenFile(root, app, page, '#rptExportDOCX', 'report.docx')));
      assert.match(await word.file('word/document.xml').async('string'), /Desktop fixture/);
      const workbook = await readWorkbook(await writtenFile(root, app, page, '#rptExportXLSX', 'report.xlsx'));
      assert.ok(workbook.Inventory.some(row => row.includes(vpc) && row.includes('us-west-2')));
    });
    await t.test('writes a backup assessment workbook on Windows without an external Python install', async () => {
      await page.evaluate(() => openUnifiedDash('budr'));
      const workbook = await readWorkbook(await writtenFile(root, app, page, '#budrExportXLSX', 'recovery.xlsx'));
      for (const sheet of ['Summary', 'Assessments', 'Findings', 'Action Plan']) assert.ok(workbook[sheet], sheet);
      const assessment = workbook.Assessments.find(row => row.includes('fixture-db'));
      assert.ok(assessment, 'includes the synthetic RDS assessment');
      assert.deepEqual(Array.from(assessment).slice(3, 6), ['At Risk', '~8 hr', 'total loss']);
      const finding = workbook.Findings.find(row => row[5] === 'fixture-db');
      assert.ok(finding, 'includes the synthetic database finding');
      assert.ok(workbook['Action Plan'].some(row => row[0] === finding[0] && row[5] === 'fixture-db' && row[11] === 'Open'));
    });
    await t.test('Explore Demo saves and reopens all synthetic fields through native project IPC',
      ()=>verifyNativeDemo(root,app,page,setDialogPath));
    await t.test('writes scoped Terraform JSON and modular ZIP with matching resource references through native IPC',
      ()=>verifyNativeTerraform(root,app,page,setDialogPath));
    await t.test('native folder import and saved report files retain the labelled finding outcomes',()=>
      require('./finding-truth.cjs').verifyNativeFindingTruth(root,app,page,{setDialogPath,writtenFile,readWorkbook}));
    await t.test('map connections and native diagram exports match the synthetic network',()=>
      require('./map-truth.cjs').verifyNativeMaps(root,app,page,{setDialogPath,writtenFile}));
    await t.test('one open Windows project keeps map and exported report in the visible account scope',()=>
      require('./map-truth.cjs').verifyNativeAccountSwitch(root,app,page,{setDialogPath,writtenFile}));
    await t.test('all rule outcomes agree in the packaged app and saved files',()=>
      require('./rule-truth.cjs').verifyPackagedRules(root,app,page,{setDialogPath,writtenFile}));
  } finally {
    await app.close();
    const actual = await fs.realpath(root);
    assert.equal(path.dirname(actual), await fs.realpath(os.tmpdir()));
    assert.match(path.basename(actual), /^awsmapper-packaged-/);
    await fs.rm(actual, { recursive: true, force: true, maxRetries: 5 }).catch(error => console.warn('Fixture cleanup: ' + error.message));
  }
});
