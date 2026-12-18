const { test, expect } = require('./support/browser-test');
const fs = require('node:fs/promises');
const vm = require('node:vm');
const xlsxSource = require('node:fs').readFileSync(require.resolve('../libs/xlsx.bundle.min.js'), 'utf8');
const XLSX = vm.runInNewContext(xlsxSource + '\nXLSX');
const JSZip = require('../libs/jszip.min.js');
const { BASE, loadDemo } = require('./helpers');

const accounts = ['111111111111', '222222222222'];
const identity = (i) => i === 0 ? 'a' : 'b';

test.beforeEach(async ({ page }) => {
  if(page.archived){
    expect(new URL(page.url()).protocol).toBe('file:');
    return;
  }
  const headers = Object.fromEntries(require('../vercel.json').headers[0].headers.map(h => [h.key, h.value]));
  await page.route('**/index.html', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), ...headers } });
  });
});

function reportData() {
  return {
    _rptFormat: 'awsmapper-report', title: 'Synthetic & Scoped',
    date: '2026-11-02', enabledModules: ['exec-summary', 'inventory', 'iam-review'],
    contexts: accounts.map(accountId => ({ accountId, accountLabel: accountId })),
    inventoryData: accounts.map((account, i) => ({
      account, region: i ? 'us-west-2' : 'us-east-1', type: 'VPC',
      id: 'vpc-' + identity(i), name: 'Network ' + identity(i), config: '10.0.0.0/16'
    })),
    iamReviewData: accounts.map((_accountId, i) => ({
      _accountId, type: 'Role', name: 'Owner ' + identity(i), isAdmin: true,
      lastUsed: '2026-10-11', policies: 0, findings: [], crossAccounts: []
    }))
  };
}

async function importReport(page, data) {
  const html = '<script type="application/json" id="rpt-embedded-data">' + JSON.stringify(data) + '</script>';
  await page.locator('#importReportInput').setInputFiles({
    name: 'synthetic.html', mimeType: 'text/html', buffer: Buffer.from(html)
  });
  await expect(page.locator('#rptExportHTML')).toBeVisible();
  await page.locator('#rptAccountFilter').selectOption(accounts[0]);
}

async function download(page, selector) {
  const button = page.locator(selector);
  await expect(button).toBeVisible();
  await expect(button).toBeEnabled();
  const [file] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }), button.click()
  ]);
  expect(await file.failure(), selector + ' download').toBeNull();
  return fs.readFile(await file.path());
}

async function openImportedReport(page) {
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded', '1'));
  await page.goto(BASE);
  await importReport(page, reportData());
}

// Covers: src/modules/report-html.js
test('downloaded recovery table opens in strategy order within a tier before sorting',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const data=reportData();
  data.enabledModules=['budr'];
  data.budrAssessments=['cold','warm','hot','pilot'].map(strategy=>({
    account:accounts[0],type:'EC2',id:'i-'+strategy,name:'example-'+strategy,
    profile:{tier:'protected',strategy,rto:'4h',rpo:'1h'}
  }));
  await importReport(page,data);
  const html=(await download(page,'#rptExportHTML')).toString();
  const rows=await page.evaluate(text=>{
    const doc=new DOMParser().parseFromString(text,'text/html');
    return Array.from(doc.querySelectorAll('#rpt-tbl-budr tbody tr'),row=>row.dataset.strategy);
  },html);
  expect(rows).toEqual(['hot','warm','pilot','cold']);
});

async function openCriticalApplication(page){
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const vpc={VpcId:'vpc-ledger',OwnerId:accounts[0],CidrBlock:'10.0.0.0/16',
    Tags:[{Key:'Name',Value:'Ledger network'},{Key:'Application',Value:'Ledger'}]};
  const data={_format:'awsmap',layout:'grid',classificationOverrides:{'vpc-ledger':'critical'},
    textareas:{in_vpcs:{Vpcs:[vpc]}}};
  await page.locator('#loadProjectInput').setInputFiles({name:'critical.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(data))});
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  await expect(page.locator('#loadingOverlay')).toBeHidden();
  await page.locator('#reportsBtn').click();
  await page.locator('#rpt-section-app-summary').check();
}

async function wordSummary(page,tone){
  await page.locator('#rptDocxTone').selectOption(tone);
  const zip=await JSZip.loadAsync(await download(page,'#rptExportDOCX'));
  return zip.file('word/document.xml').async('string');
}

// Covers: src/exports/exports-docx.js src/modules/report-html.js src/exports/exports-xlsx.js src/app-core.js
test('discovered application inherits criticality across saved reports',async({page})=>{
  test.setTimeout(120000);
  await openCriticalApplication(page);
  const executive=await wordSummary(page,'executive');
  const rows=await page.evaluate(text=>{
    const doc=new DOMParser().parseFromString(text,'application/xml');
    return Array.from(doc.getElementsByTagName('w:tr'),row=>
      Array.from(row.getElementsByTagName('w:tc'),cell=>cell.textContent));
  },executive);
  expect(rows.filter(row=>row[0]==='Ledger')).toEqual([['Ledger','','CRITICAL','1']]);
  const xml=await wordSummary(page,'technical');
  expect(xml).toContain('Ledger (CRITICAL)');
  expect(xml).toMatch(/Ledger \(CRITICAL\)[\s\S]*?Hourly[\s\S]*?2-4 hours/);
  const book=XLSX.read(await download(page,'#rptExportXLSX'),{type:'buffer'});
  const apps=XLSX.utils.sheet_to_json(book.Sheets['App Summary']);
  expect(apps.find(row=>row.Application==='Ledger')).toMatchObject({Criticality:'CRITICAL',Resources:1});
  const html=(await download(page,'#rptExportHTML')).toString();
  const summary=await page.evaluate(text=>{
    const doc=new DOMParser().parseFromString(text,'text/html');
    return Array.from(doc.querySelectorAll('#s-app-summary > table:first-of-type tbody tr'),
      row=>Array.from(row.cells,cell=>cell.textContent));
  },html);
  expect(summary.filter(row=>row[0]==='Ledger')).toEqual([['Ledger','-','critical','1','Hourly','2-4 hours']]);
  await page.goto(BASE);
  await page.locator('#importReportInput').setInputFiles({
    name:'ledger.html',mimeType:'text/html',buffer:Buffer.from(html)
  });
  await expect(page.locator('#rptExportDOCX')).toBeVisible();
  expect(await wordSummary(page,'technical')).toContain('Ledger (CRITICAL)');
});

// Covers: src/app-core.js src/modules/report-html.js
test('reopened application summary filters resources before choosing and saving a tier',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const data=reportData();
  data.enabledModules=['app-summary'];
  const reportResources=accounts.map((_accountId,i)=>({
    _accountId,name:'Network '+identity(i),type:'VPC',vpcName:'',tier:i?'critical':'medium'
  }));
  data.appRegistry=[{name:'Ledger',type:'Service',tier:'',reportResources}];
  await importReport(page,data);
  const html=(await download(page,'#rptExportHTML')).toString();
  const saved=await page.evaluate(text=>{
    const doc=new DOMParser().parseFromString(text,'text/html');
    const entry=JSON.parse(doc.querySelector('#rpt-embedded-data').textContent).appRegistry[0];
    return {resources:entry.reportResources,cells:Array.from(doc.querySelector('#s-app-summary tbody tr').cells,c=>c.textContent)};
  },html);
  expect(saved.resources).toEqual([reportResources[0]]);
  expect(saved.cells).toEqual(['Ledger','Service','medium','1','Daily','12 hours']);
});

test('selected-account HTML keeps visible IAM and re-import data in scope', async ({ page }) => {
  await openImportedReport(page);
  const html = (await download(page, '#rptExportHTML')).toString();
  const { section, embedded } = await page.evaluate(text => {
    const doc = new DOMParser().parseFromString(text, 'text/html');
    return {
      section: doc.querySelector('#s-iam-review').textContent,
      embedded: JSON.parse(doc.querySelector('#rpt-embedded-data').textContent)
    };
  }, html);
  expect.soft(section).toContain('Owner a');
  expect.soft(section).not.toContain('Owner b');
  expect.soft(embedded.iamReviewData.map(row => row.name)).toEqual(['Owner a']);
  expect(embedded.contexts.map(row => row.accountId)).toEqual([accounts[0]]);
  expect(embedded.inventoryData.map(row => row.id)).toEqual(['vpc-a']);
});

test('selected-account workbook preserves imported inventory and real IAM cells', async ({ page }) => {
  await openImportedReport(page);
  const book = XLSX.read(await download(page, '#rptExportXLSX'), { type: 'buffer' });
  expect(book.SheetNames).toContain('Inventory');
  const rows = XLSX.utils.sheet_to_json(book.Sheets.Inventory);
  expect(rows.map(row => row.ID)).toEqual(['vpc-a']);
  expect(rows[0]).toMatchObject({ Region: 'us-east-1', Name: 'Network a' });
  const iam = XLSX.utils.sheet_to_json(book.Sheets['IAM Review']);
  expect(iam.map(row => row.Name)).toEqual(['Owner a']);
  expect(iam[0]).toMatchObject({ Policies: 0, 'Last Used': '2026-10-11' });
});

test('technical Word report contains selected imported inventory and IAM rows', async ({ page }) => {
  await openImportedReport(page);
  await page.locator('#rptDocxTone').selectOption('technical');
  const zip = await JSZip.loadAsync(await download(page, '#rptExportDOCX'));
  const xml = await zip.file('word/document.xml').async('string');
  expect(xml).toContain('vpc-a');
  expect(xml).toContain('Owner a');
  expect(xml).not.toMatch(/vpc-b|Owner b/);
});

test('importing a saved report after a live map uses its own overview', async ({ page }) => {
  await loadDemo(page);
  await importReport(page, reportData());
  const html = (await download(page, '#rptExportHTML')).toString();
  const section = await page.evaluate(text =>
    new DOMParser().parseFromString(text, 'text/html').querySelector('#s-exec-summary').textContent, html);
  expect(section).toContain('Data imported from previous report');
  expect(section).toMatch(/1Inventory Resources/);
});

test('ambiguous account labels do not assign legacy resources to either account', async ({ page }) => {
  const data = reportData();
  data.contexts.forEach(context => { context.accountLabel = 'Shared'; });
  data.inventoryData.push({ account: 'Shared', id: 'legacy-vpc', type: 'VPC', name: 'Unknown owner' });
  await page.goto(BASE);
  await importReport(page, data);
  const book = XLSX.read(await download(page, '#rptExportXLSX'), { type: 'buffer' });
  const records = XLSX.utils.sheet_to_json(book.Sheets.Inventory);
  expect(records.map(row => row.ID)).toEqual(['vpc-a']);
});

test('an invalid saved report preserves the open report', async ({ page }) => {
  await openImportedReport(page);
  const invalid = { ...reportData(), title: 'Invalid report', inventoryData: {}, iamReviewData: [null] };
  await page.locator('#importReportInput').setInputFiles({
    name: 'invalid.html', mimeType: 'text/html', buffer: Buffer.from(
      '<script type="application/json" id="rpt-embedded-data">' + JSON.stringify(invalid) + '</script>')
  });
  await expect(page.getByText(/Invalid report data/i)).toBeVisible();
  const html = (await download(page, '#rptExportHTML')).toString();
  expect(html).toContain('vpc-a');
  expect(html).not.toContain('Owner b');
});

test('the workbook exports the same security posture as the HTML report', async ({ page }) => {
  // Budget for demo setup, two independent 15s downloads, parsing and row comparison.
  test.setTimeout(90000);
  await loadDemo(page);
  await page.evaluate(() => openUnifiedDash('reports'));
  const html = (await download(page, '#rptExportHTML')).toString();
  const htmlRows = await page.evaluate(text => {
    const doc = new DOMParser().parseFromString(text, 'text/html');
    return Array.from(doc.querySelectorAll('#s-security-posture tbody tr'), row =>
      Array.from(row.cells, cell => cell.textContent));
  }, html);
  expect(htmlRows.length).toBeGreaterThan(8);
  const book = XLSX.read(await download(page, '#rptExportXLSX'), { type: 'buffer' });
  expect(book.SheetNames).toContain('Security Posture');
  const posture = XLSX.utils.sheet_to_json(book.Sheets['Security Posture']);
  expect(posture.map(row => [row.Service, row.Status, row.Details])).toEqual(htmlRows);
});

test('replacement project recalculates recovery targets without prior manual overrides', async ({ page }) => {
  const data = { _format: 'awsmap', textareas: {
    in_vpcs: { Vpcs: [{ VpcId: 'vpc-00000001', OwnerId: accounts[0], CidrBlock: '10.0.0.0/16' }] },
    in_rds: { DBInstances: [{ DBInstanceIdentifier: 'shared-db', Engine: 'postgres', DBInstanceClass: 'db.t3.small',
      DBInstanceStatus: 'available', MultiAZ: true, BackupRetentionPeriod: 7, DBSubnetGroup: { VpcId: 'vpc-00000001' } }] }
  } };
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded', '1'));
  await page.goto(BASE);
  async function exportedAssessment(project) {
    const marker = project.budrOverrides ? 'First project' : 'Second project';
    const input = structuredClone(project);
    input.textareas.in_vpcs.Vpcs[0].Tags = [{ Key: 'Name', Value: marker }];
    await page.locator('#loadProjectInput').setInputFiles({
      name: 'recovery.awsmap', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(input))
    });
    await expect(page.locator('#mapSvg .vpc-group')).toContainText(marker);
    await expect(page.locator('#loadingOverlay')).toBeHidden();
    await page.evaluate(() => openUnifiedDash('budr'));
    const json = JSON.parse((await download(page, '#budrExportJSON')).toString());
    return json.assessments.find(row => row.id === 'shared-db');
  }
  const first = await exportedAssessment({ ...data,
    budrOverrides: { 'shared-db': { strategy: 'critical', rto: '1 minute' } } });
  expect(first.profile.rto).toBe('1 minute');
  const second = await exportedAssessment(data);
  expect(second.profile.rto).not.toBe('1 minute');
});

test('numeric IAM timestamps round-trip through the browser and workbook', async ({ page }) => {
  await page.goto(BASE);
  const data = reportData();
  data.iamReviewData[0].lastUsed = Date.UTC(2026, 9, 11);
  await importReport(page, data);
  const warnings = [];
  page.on('console', msg => { if (msg.type() === 'error') warnings.push(msg.text()); });
  const book = XLSX.read(await download(page, '#rptExportXLSX'), { type: 'buffer' });
  expect(XLSX.utils.sheet_to_json(book.Sheets['IAM Review'])[0]['Last Used']).toBe('2026-10-11');
  expect(warnings).toEqual([]);
});

test('repeated merging preserves each source account in a saved project', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded', '1'));
  await page.goto(BASE);
  const data = { _format: 'awsmap', _version: '2.0', textareas: {}, multiViewMode: true,
    accounts: accounts.map((id, i) => ({
      id, label: id, region: 'us-east-1', visible: true,
      textareas: {
        in_vpcs: { Vpcs: [{ VpcId: 'vpc-' + identity(i), OwnerId: id, CidrBlock: '10.' + i + '.0.0/16' }] },
        in_iam: { RoleDetailList: [{ RoleName: 'Role-' + i, Arn: 'arn:aws:iam::' + id + ':role/Role-' + i }] }
      }
    })) };
  await page.locator('#loadProjectInput').setInputFiles({
    name: 'source-accounts.awsmap', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data))
  });
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(2);
  await page.evaluate(() => new Promise(resolve => _remergeAndRender(resolve)));
  const [saved] = await Promise.all([
    page.waitForEvent('download'), page.keyboard.press('Control+s')
  ]);
  const project = JSON.parse(await fs.readFile(await saved.path(), 'utf8'));
  expect(project.accounts.map(account => account.textareas.in_iam.RoleDetailList.map(role => role.RoleName)))
    .toEqual([['Role-0'], ['Role-1']]);
});
