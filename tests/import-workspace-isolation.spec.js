const fs = require('node:fs/promises');
const path = require('node:path');
const {test, expect} = require('./support/browser-test');
const {BASE} = require('./helpers');

const ownerA = '711111111111', ownerB = '722222222222';
const vpcA = 'vpc-0000000000000007a', vpcB = 'vpc-0000000000000007b';
const map = '#mapSvg .vpc-group';

test.beforeEach(async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
});

async function folder(page, info, name, owner, id, profile) {
  const root = info.outputPath(name);
  const dir = path.join(root, profile, 'us-east-1');
  await fs.mkdir(dir, {recursive:true});
  const vpc = {OwnerId:owner, VpcId:id, CidrBlock:'10.72.0.0/16', Tags:[{Key:'Name',Value:name}]};
  await fs.writeFile(path.join(dir,'vpcs.json'), JSON.stringify({Vpcs:[vpc]}));
  await fs.writeFile(path.join(dir,'_export-log.json'), JSON.stringify([{file:'vpcs.json',status:'OK',count:1}]));
  const sidebar = page.getByRole('button',{name:'Expand sidebar',exact:true});
  if (await sidebar.isVisible()) await sidebar.click();
  const chooser = page.waitForEvent('filechooser');
  const initial = page.locator((page.archived?'#kitChooseFolder':'#ctaImportFolder'));
  await (await initial.isVisible() ? initial : page.locator((page.archived?'#importFolderBtn':'#importFolderBrowser'))).click();
  await (await chooser).setFiles(root);
  await expect(page.locator('#sidebarToggle')).toHaveAttribute('aria-expanded','false');
}

async function savedProject(page) {
  const download = page.waitForEvent('download');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  return JSON.parse(await fs.readFile(await (await download).path(), 'utf8'));
}

async function expectVpcs(page, expected) {
  await expect.poll(() => page.locator(map).evaluateAll(cards => cards.map(c=>c.dataset.vpcId).sort()))
    .toEqual(expected.slice().sort());
}

test('first collector folder after Explore Demo contains only imported accounts, VPCs and notes', async ({page},info) => {
  await page.getByRole('button',{name:'Explore Demo',exact:true}).click();
  await expect(page.locator(map)).toHaveCount(12);
  await folder(page,info,'first-customer',ownerA,vpcA,'production');
  await expectVpcs(page,[vpcA]);
  const saved = await savedProject(page);
  expect(saved.accounts.map(account=>account.id)).toEqual([ownerA]);
  expect(saved.annotations).toEqual({});
  expect(saved.textareas.in_vpcs.Vpcs.map(v=>v.VpcId)).toEqual([vpcA]);
});

test('snapshots with the same profile and region preserve two distinct AWS accounts', async ({page},info) => {
  await folder(page,info,'first-owner',ownerA,vpcA,'production');
  await expectVpcs(page,[vpcA]);
  await folder(page,info,'second-owner',ownerB,vpcB,'production');
  await expectVpcs(page,[vpcA,vpcB]);
  const chips = page.locator('#mergeAcctChips .acct-name');
  await expect(chips).toHaveText([
    `production / us-east-1 (${ownerA})`,
    `production / us-east-1 (${ownerB})`
  ]);
  const saved = await savedProject(page);
  expect(saved.accounts.map(account=>account.id).sort()).toEqual([ownerA,ownerB]);
});

test('refreshing a hidden account keeps it hidden while saving its updated inventory', async ({page},info) => {
  await folder(page,info,'first',ownerA,vpcA,'network-a');
  await folder(page,info,'second',ownerB,vpcB,'network-b');
  await expectVpcs(page,[vpcA,vpcB]);
  const chip = page.locator('#mergeAcctChips .merge-acct-chip').filter({hasText:'network-b'});
  await chip.click();
  await expectVpcs(page,[vpcA]);
  const replacement = 'vpc-0000000000000007c';
  await folder(page,info,'refreshed',ownerB,replacement,'network-b');
  await expect(chip).toHaveClass(/hidden-chip/);
  await expectVpcs(page,[vpcA]);
  const saved = await savedProject(page);
  const account = saved.accounts.find(a=>a.id===ownerB);
  expect(account.visible).toBe(false);
  expect(account.textareas.in_vpcs.Vpcs.map(v=>v.VpcId)).toEqual([replacement]);
});
