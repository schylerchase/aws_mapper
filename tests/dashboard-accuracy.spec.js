const fs = require('node:fs');
const vm = require('node:vm');
const { test, expect } = require('./ui-controls');
const { loadDemo } = require('./helpers');

// Use the same browser build as Mapper. Its CommonJS entry expects an optional codepage module.
const box = {};
vm.runInNewContext(fs.readFileSync(require.resolve('../libs/xlsx.bundle.min.js'), 'utf8'), box);
const { XLSX } = box;
const accounts = [
  { index: 0, account: '', findings: 4287, resources: 3208, backups: 682 },
  { index: 1, account: '111122223333', findings: 2923, resources: 2112, backups: 452 },
  { index: 2, account: '444455556666', findings: 1364, resources: 1096, backups: 230 },
];

async function download(page, selector) {
  const pending = page.waitForEvent('download');
  await page.locator(selector).click();
  return fs.readFileSync(await (await pending).path());
}

function checkRows(rows, count, account) {
  expect(rows).toHaveLength(count);
  if (account) expect(rows.every(row => String(row.Account).includes(account))).toBe(true);
}

function readSheets(data) {
  const wb = XLSX.read(data.toString('base64'), { type: 'base64', raw: true });
  return name => XLSX.utils.sheet_to_json(wb.Sheets[name || wb.SheetNames[0]]);
}

function tab(page, name) {
  return page.locator('#udashTabs').getByRole('button', { name, exact: true }).click();
}

function selectAccount(page, index) {
  return page.locator('#udashAcctBar button').nth(index).click();
}

async function exportCompliance(page, format, count) {
  await page.locator('#compExportBtn').click();
  await page.locator('#compExpFormat').selectOption(format);
  await expect(page.locator('#compExpPreview')).toHaveText(count + ' findings will be exported');
  return download(page, '#compExpDownload');
}

test.beforeEach(async ({ page }) => {
  await loadDemo(page);
  await page.locator('#inventoryBtn').click();
});

test('west region S3 findings match each suspended bucket exactly once', async ({page})=>{
  const {expected,actual}=await page.evaluate(id=>({
    expected:_rlCtx.s3bk.filter(b=>b._accountId===id && b.BucketRegion==='us-west-2' &&
      b.Versioning?.Status==='Suspended').map(b=>b.Name).sort(),
    actual:_complianceFindings.filter(f=>f._accountId===id && f.control==='CKV_AWS_21')
      .map(f=>f.resource).sort()
  }),accounts[2].account);
  expect(expected).toHaveLength(7);
  expect(actual).toEqual(expected);
});

for (const { index, account, findings, resources, backups } of accounts) {
  test('Compliance downloads match ' + (account || 'all accounts'), async ({ page }) => {
    test.setTimeout(90000);
    await tab(page, 'Compliance');
    await selectAccount(page, index);
    await expect(page.locator('#compSevPills')).toContainText('All (' + findings + ')');
    const csv = readSheets(await exportCompliance(page, 'csv', findings));
    checkRows(csv(), findings, account);
    const html = (await exportCompliance(page, 'html', findings)).toString();
    expect(html.match(/class="finding-row"/g)).toHaveLength(findings);
    expect(html).toContain(findings + ' findings across');
    if (account) {
      expect(html).toContain(account);
      expect(html).not.toContain(accounts[3 - index].account);
    }
    const sheet = readSheets(await exportCompliance(page, 'xlsx', findings));
    checkRows(sheet('Compliance'), findings, account);
    checkRows(sheet('Action Plan'), findings, account);
  });

  test('Account switch scopes inventory, posture, backups and reports ' + index, async ({ page }) => {
    test.setTimeout(60000);
    await selectAccount(page, index);
    await expect(page.locator('#udashFooter')).toContainText(resources+' of '+resources+' resources');
    const flat = JSON.parse(await download(page, '#invExportJSON'));
    checkRows(flat.map(r => ({ Account: r.account })), resources, account);
    const buckets = flat.filter(r => r.id === 'prod-assets-62188');
    expect(buckets.map(r => r.complianceFail)).toEqual(index === 2 ? [] : [3]);
    checkRows(readSheets(await download(page, '#invExportCSV'))(), resources, account);
    await page.locator('#invViewTree').click();
    const tree = JSON.parse(await download(page, '#invExportJSON'));
    expect(tree).toHaveLength(resources);
    if (account) expect(tree.every(r => r.account.includes(account))).toBe(true);
    await tab(page, 'Security Posture');
    const cards = page.locator('.posture-card');
    await expect(cards.filter({ hasText: 'VPC Flow Logs' })).toContainText('of ' + (index ? 6 : 12) + ' VPCs');
    await expect(cards.filter({ hasText: 'SSM Parameters' })).toContainText(
      index ? '2 param(s): 1 SecureString' : '4 param(s): 2 SecureString');
    await tab(page, 'BUDR');
    if(!index)await expect(page.locator('.budr-card.unknown .bc-rto')).toHaveText('<1% of resources');
    const { assessments } = JSON.parse(await download(page, '#budrExportJSON'));
    expect(assessments).toHaveLength(backups);
    if (account) expect(assessments.every(a => a.account === account)).toBe(true);
    await tab(page, 'Reports');
    await expect(page.locator('#rptFooterStats')).toHaveText(
      findings + ' findings | ' + resources + ' resources | ' + findings + ' action items');
    if (!account) {
      const sheet = readSheets(await download(page, '#rptExportXLSX'));
      checkRows(sheet('Action Plan'), findings, account);
    }
  });
}

test('account backup exports partition all findings including volume-only controls', async ({page})=>{
  await tab(page,'BUDR');
  const sets=[];
  for(const index of [0,1,2]){
    await selectAccount(page,index);
    const {findings,assessments,summary}=JSON.parse(await download(page,'#budrExportJSON'));
    for(const [tier,count] of Object.entries(summary))
      expect(count).toBe(assessments.filter(a=>a.profile.tier===tier).length);
    if(index)expect(findings.every(f=>f._accountId===accounts[index].account)).toBe(true);
    expect(findings.some(f=>f.control==='BUDR-BAK-5')).toBe(true);
    sets.push(findings.map(f=>JSON.stringify([f._accountId,f._region,f.resourceType,f.resource,f.control,f.message])));
  }
  expect([...sets[1],...sets[2]].sort()).toEqual(sets[0].sort());
});

test('Empty exports stay empty and reopening clears the account', async ({ page }) => {
  await tab(page, 'Compliance');
  await selectAccount(page, 1);
  await page.locator('#compExportBtn').click();
  await page.locator('#compExpScopeFull').check();
  await expect(page.locator('#compExpPreview')).toContainText('all accounts');
  await page.locator('#compExpScopeComp').check();
  for (const box of await page.locator('[data-comp-sev]').all()) await box.uncheck();
  await expect(page.locator('#compExpPreview')).toHaveText('0 findings will be exported');
  await expect(page.locator('#compExpDownload')).toBeDisabled();
  await page.locator('#compExpCancel').click();
  await page.locator('#udashClose').click();
  await page.locator('#inventoryBtn').click();
  await tab(page, 'Compliance');
  await expect(page.locator('#udashAcctBar .active')).toHaveText('All');
  await expect(page.locator('#compSevPills')).toContainText(`All (${accounts[0].findings})`);
  await expect(page.locator('.comp-tier-header').first()).toContainText('2286 findings across 602 resources');
  await expect(page.locator('.comp-action-card .ac-count').first()).toHaveText('604');
  await tab(page, 'BUDR');
  await page.locator('#budrSearch').click();
  await page.keyboard.type('test');
  await expect(page.locator('#budrSearch')).toHaveValue('test');
  await expect(page.locator('#budrSearch')).toBeFocused();
});

test('Reports keep extra backups and consume only matching copies', async ({ page }) => {
  const result = await page.evaluate(() => {
    const a = { resource: 'db', control: 'backup', severity: 'HIGH', message: 'one',
      _accountId: 'A', _region: 'east', framework: 'BUDR' };
    const b = { ...a, message: 'additional' };
    window._complianceFindings = [a, { ...a }];
    window._budrFindings = [{ ...a }, b, { ...a, _accountId: 'B' }];
    return { all: _rptFilterByAccount(_rptConfirmedFindings(), 'all').length, a: _rptFilterByAccount(_rptConfirmedFindings(), 'A').map(f => f.message) };
  });
  expect(result).toEqual({ all: 4, a: ['one', 'one', 'additional'] });
});

test('Repeated names remain separate across owners, regions and types', async ({ page }) => {
  const result = await page.evaluate(() => {
    const base = { resource: 'shared-db', control: 'one', severity: 'HIGH',
      _accountId: 'A', _region: 'east', resourceType: 'RDS' };
    const rows = [base, { ...base, _accountId: 'B' }, { ...base, _region: 'west' },
      { ...base, resourceType: 'EC2' }];
    const cards = _buildComplianceView({ findings: rows }).sevGroups.HIGH;
    _toggleMute(base);
    return { cards: cards.length, top: _aggregateTopResources(rows, 8).length,
      muted: rows.map(_isMuted), empty: _buildComplianceView({ findings: [] }).filtered.length };
  });
  expect(result).toEqual({ cards: 4, top: 4, muted: [true, false, false, false], empty: 0 });
});

