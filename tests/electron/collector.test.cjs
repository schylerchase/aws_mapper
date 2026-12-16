const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const vm = require('node:vm');
const path = require('node:path');
const os = require('node:os');
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const account = '111111111111';
const vpc = 'vpc-00000000000000042';

async function scanEnvironment(dir) {
  const system32 = path.join(process.env.SystemRoot, 'System32');
  const where = path.join(system32, 'where.exe');
  const pwsh = execFileSync(where, ['pwsh.exe'], { encoding: 'utf8' }).trim().split(/\r?\n/)[0];
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => !/^aws_|^path$|^temp$|^tmp$/i.test(key)));
  await fs.writeFile(path.join(dir, 'aws.cmd'), '@echo off\r\n"' + process.execPath +
    '" "' + path.join(dir, 'fixture.cjs') + '" %*\r\n');
  await fs.writeFile(path.join(dir, 'fixture.cjs'), mockCli());
  return { ...env, PATH: [dir, path.dirname(pwsh), system32].join(';'), TEMP: dir, TMP: dir,
    AWS_CONFIG_FILE: path.join(dir, 'empty-config'), AWS_SHARED_CREDENTIALS_FILE: path.join(dir, 'empty-creds'),
    AWS_EC2_METADATA_DISABLED: 'true', AWS_ENDPOINT_URL: 'http://127.0.0.1:9' };
}

function mockCli() {
  return [
    "const args = process.argv.slice(2);",
    "if (process.env.AWS_DEFAULT_OUTPUT !== 'json') process.exit(3);",
    "if (args.includes('describe-subnets') && require('fs').existsSync(require('path').join(__dirname, 'partial'))) { console.error('AccessDenied for synthetic subnet list'); process.exit(1); }",
    "if (!args.includes('synthetic.readonly') && !args.includes('--version')) { console.error('The config profile missing-config could not be found'); process.exit(3); }",
    "if (args.includes('get-caller-identity')) console.log(JSON.stringify({Account:'111111111111',Arn:'arn:aws:iam::111111111111:user/Fixture'}));",
    "else if (args.includes('describe-vpcs')) console.log(JSON.stringify({ Vpcs: [{VpcId:'" + vpc +
      "',OwnerId:'" + account + "',CidrBlock:'10.42.0.0/16',Tags:[{Key:'Name',Value:'CLI fixture'}]}] }));",
    "else if (args.includes('describe-subnets')) console.log(JSON.stringify({ Subnets: [{SubnetId:'subnet-00000042'," +
      "VpcId:'" + vpc + "',OwnerId:'" + account + "',CidrBlock:'10.42.1.0/24',AvailabilityZone:'us-west-2a'}] }));",
    "else console.log('{}');"
  ].join('\n');
}

async function sourceScan(env) {
  const handlers = new Map();
  const mainRequire = createRequire(path.join(root, 'main.js'));
  const requireModule = name => {
    if (name === 'electron') return { app: { isPackaged: false, setName() {}, on() {},
      commandLine: {appendSwitch() {}}, whenReady() { return { then() {} }; } },
      ipcMain: { handle: (name, fn) => handlers.set(name, fn), on() {} } };
    if (name === 'os') return { ...os, tmpdir: () => env.TEMP };
    if (name === 'electron-updater') return { autoUpdater: {} };
    return mainRequire(name);
  };
  const proc = { platform: process.platform, env, resourcesPath: root };
  const context = { __dirname: root, process: proc, require: requireModule, URL, console, setTimeout, Buffer, ArrayBuffer };
  vm.runInNewContext(await fs.readFile(path.join(root, 'main.js'), 'utf8'), context);
  assert.equal(await handlers.get('aws:check-cli')(), true, 'synthetic AWS CLI detected on Windows');
  const result = new Promise((resolve, reject) => {
    const sender = { isDestroyed: () => false, send(channel, data) {
      if (channel === 'aws:scan:complete') resolve(data);
      if (channel === 'aws:scan:error') reject(new Error(data));
    } };
    handlers.get('aws:scan')({ sender }, { profile: 'synthetic.readonly', region: 'us-west-2' }).catch(reject);
  });
  const { files } = await result;
  assert.equal(JSON.parse(files['vpcs.json']).Vpcs[0].VpcId, vpc);
  assert.equal(JSON.parse(files['subnets.json']).Subnets[0].AvailabilityZone, 'us-west-2a');
}

async function packagedScan(env, dir, exe) {
  const profile = path.join(dir, 'profile');
  if (process.env.MAPPER_RC_SCAN === '1') {
    const {withPortable} = require('../rc/native.cjs');
    await withPortable(env, profile, session => exerciseScan(session.page, dir));
    console.log('Verified collector launcher', process.env.PORTABLE_SHA256);
    return;
  }
  const { _electron } = require('@playwright/test');
  const app = await _electron.launch({ executablePath: exe, env, args: ['--user-data-dir=' + profile] });
  try {
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    await exerciseScan(page, dir);
  } finally { await app.close(); }
}

async function exerciseScan(page, dir) {
  const {expect} = require('@playwright/test');
  await page.locator('#landingDemo').click();
  await expect(page.locator('#mapSvg .vpc-group').first()).toBeVisible();
  await page.locator('#scanAwsBtn').click();
  await page.locator('#scanMethod').selectOption('profile');
  await page.locator('#scanProfile').fill('missing-config');
  await page.locator('#scanRegion').fill('us-west-2');
  await page.locator('#scanStart').click();
  await expect(page.locator('#scanIdentity')).toContainText('Could not verify', { timeout: 15000 });
  await expect(page.getByLabel('AWS profile')).toHaveValue('missing-config');
  await page.locator('#scanProfile').fill('synthetic.readonly');
  await page.locator('#scanRegion').fill('us-west-2');
  await page.locator('#scanStart').click();
  await expect(page.locator('#scanIdentity')).toContainText(account, { timeout: 15000 });
  await page.locator('#scanStart').click();
  const vpcNodes = page.locator('#mapSvg .vpc-group');
  try {
    await expect(vpcNodes).toHaveCount(1, { timeout: 90000 });
    await expect(vpcNodes).toHaveText(/CLI fixture/);
  } catch (error) {
    throw new Error('Synthetic collector log: ' + await page.locator('#scanLog').textContent(), { cause: error });
  }
  await expect(page.locator('#mapSvg .subnet-node')).toHaveCount(1);
  await fs.writeFile(path.join(dir, 'partial'), '');
  await page.locator('#scanAwsBtn').click();
  await page.locator('#scanStart').click();
  await expect(page.locator('#scanIdentity')).toContainText(account, { timeout: 15000 });
  await page.locator('#scanStart').click();
  await expect(page.locator('#scanLog')).toContainText('current map was preserved', { timeout: 90000 });
  await expect(page.locator('#mapSvg .vpc-group')).toHaveText(/CLI fixture/);
  await page.getByRole('button', { name: 'Edit scan settings' }).click();
  await expect(page.getByLabel('AWS profile')).toHaveValue('synthetic.readonly');
  await page.locator('#scanStart').click();
  await expect(page.locator('#scanIdentity')).toContainText(account, { timeout: 15000 });
  await page.locator('#scanStart').click();
  await expect(page.getByRole('status', { name: 'Scan status' })).toHaveText('Scan in progress');
  await page.getByRole('button', { name: 'Stop scan' }).click();
  await expect(page.getByRole('status', { name: 'Scan status' })).toHaveText('Scan stopped');
  await page.locator('#scanModal').getByRole('button', { name: 'Close', exact: true }).click();
  await page.locator('#scanAwsBtn').click();
  await expect(page.locator('#scanMethod')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#scanModal')).toBeHidden();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveText(/CLI fixture/);
}

test('Windows desktop scan collects a synthetic VPC and subnet using PowerShell 7', {
  skip: process.platform !== 'win32', timeout: 360000
}, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aws-mapper-collector-fixture-'));
  try {
    const env = await scanEnvironment(dir);
    if (process.env.MAPPER_RC_SCAN === '1' || process.env.AWS_MAPPER_ELECTRON_EXE) {
      await packagedScan(env, dir, process.env.AWS_MAPPER_ELECTRON_EXE);
    } else {
      await sourceScan(env);
      await fs.writeFile(path.join(dir, 'partial'), '');
      await assert.rejects(sourceScan(env), /1 inventory call\(s\) failed/);
      const withoutPwsh = { ...env, PATH: [dir, path.join(process.env.SystemRoot, 'System32')].join(';') };
      await assert.rejects(sourceScan(withoutPwsh), /PowerShell 7 .* was not found/);
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});
