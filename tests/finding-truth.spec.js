const {test, expect} = require('./support/browser-test');
const {BASE, openDashTab} = require('./helpers');
const {cases, importTruthFolder} = require('./support/finding-truth.cjs');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');

async function clickScope(page, account){
  await page.locator('#udashAcctBar button[data-account="'+account+'"]').click();
  await expect(page.locator('#udashAcctBar button[aria-pressed=true]')).toHaveAttribute('data-account',account);
}
function sorted(rows){
  return rows.map(row=>[row.control,row.resource||'']).sort();
}
async function postureRows(page){
  return page.locator('.posture-card').evaluateAll(cards=>Object.fromEntries(cards.map(card=>[
    card.querySelector('.posture-service').textContent.replace(/[^\w ]+$/u,'').trim(),card.querySelector('.posture-badge').textContent.trim()
  ])));
}
async function uiFindings(page){
  return page.locator('#compTbody tr:has(.fr-control)').evaluateAll(rows=>rows.map(row=>({
    control:row.querySelector('.fr-control').firstChild.textContent.trim(),
    resource:row.querySelector('.comp-res-link')?.dataset.rid || ''
  })));
}
async function downloadReport(page,button){
  await expect(page.locator(button)).toBeEnabled();
  const [file]=await Promise.all([page.waitForEvent('download',{timeout:10000}),page.locator(button).click()]);
  expect(await file.failure()).toBeNull();
  return readFile(await file.path());
}
async function complianceFile(page,format){
  await page.locator('#compExportBtn').click();
  await page.locator('#compExpScopeComp').check();
  await page.locator('#compExpFormat').selectOption(format);
  return downloadReport(page,'#compExpDownload');
}
async function exportedFindings(page,format){
  const buffer=await complianceFile(page,format);
  const code=await readFile(require.resolve('../libs/xlsx.bundle.min.js'),'utf8');
  const xlsx=vm.runInNewContext(code+'\nXLSX');
  const book=xlsx.read(buffer,{type:'buffer',raw:true});
  const sheet=format==='csv'?book.Sheets[book.SheetNames[0]]:book.Sheets.Compliance;
  expect(sheet,'Export includes a findings table even with zero confirmed findings').toBeTruthy();
  return xlsx.utils.sheet_to_json(sheet,{defval:''})
    .map(row=>({control:row.Control,resource:format==='csv'?row.Resource:row['Resource ID'],
      account:format==='csv'?row.Account:row['Account ID'],region:row.Region}));
}

test('collector evidence drives the hand-labelled posture and confirmed finding IDs in the UI and findings exports',async({page},info)=>{
  test.setTimeout(90000);
  await importTruthFolder(page,info);
  await openDashTab(page,'posture');
  for(const c of cases){
    await clickScope(page,c.account);
    await expect.poll(()=>postureRows(page),{message:'Posture for '+c.account}).toEqual(c.expected);
  }
  await page.locator('#udashTabs').getByRole('button',{name:'Compliance',exact:true}).click();
  await page.locator('#compViewToggle [data-view=table]').click();
  for(const c of cases){
    await clickScope(page,c.account);
    await expect.poll(async()=>sorted(await uiFindings(page)),{message:'Confirmed findings for '+c.account}).toEqual(sorted(c.findings));
    for(const format of ['csv','xlsx']){
      const exported=await exportedFindings(page,format);
      expect(sorted(exported),format+' for '+c.account).toEqual(sorted(c.findings));
      for(const row of exported)expect([row.account,row.region]).toEqual([c.account,c.region]);
    }
    const html=(await complianceFile(page,'html')).toString();
    const report=await page.evaluate(source=>{
      const doc=new DOMParser().parseFromString(source,'text/html');
      const table=[...doc.querySelectorAll('table')].find(t=>t.tHead?.textContent.includes('Region') && t.tHead.textContent.includes('Finding'));
      if(!table)throw Error('Findings appendix with account and region columns missing');
      const rows=[...table.tBodies[0].rows].filter(row=>row.cells.length>1);
      return {controls:rows.map(row=>row.cells[4].firstChild.textContent.trim()).sort(),
        scopes:rows.map(row=>[row.cells[6].textContent,row.cells[7].textContent]),grade:doc.querySelector('.score-grade')?.textContent};
    },html);
    expect(report.controls).toEqual(c.findings.map(f=>f.control).sort());
    for(const scope of report.scopes)expect(scope).toEqual([c.account,c.region]);
    if(c.findings.length===0)expect(report.grade).toBe('Not scored');
    if(c===cases[2]){
      await expect(page.locator('#udashFooter')).toContainText('unavailable collection');
      await page.locator('#compToggleSummary').click();
      await expect(page.locator('.comp-score')).toContainText('Not scored');
      await expect(page.locator('.comp-framework-grid').getByText('Not scored',{exact:true}).first()).toBeVisible();
    }
  }
  await clickScope(page,'all');
  expect(sorted(await exportedFindings(page,'csv'))).toEqual(sorted(cases.flatMap(c=>c.findings)));
});

test('real collector output from a locally simulated denied metadata call stays Unknown after replacing a complete collection',async({page},info)=>{
  test.setTimeout(120000);
  const root=info.outputPath('collector-results');
  await require('node:util').promisify(require('node:child_process').execFile)(process.execPath,
    [require.resolve('./support/collect-finding-truth.cjs'),root],{windowsHide:true,timeout:100000});
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));await page.goto(BASE);
  const runs=[['complete','PASS','PARTIAL'],['partial','UNKNOWN','UNKNOWN'],['complete','PASS','PARTIAL']];
  for(const [index,[mode,detectorStatus,rotationStatus]] of runs.entries()){
      const dir=path.join(root,mode);
      const log=JSON.parse(await readFile(path.join(dir,'_export-log.json'),'utf8'));
      for(const file of ['kms-keys.json','guardduty-detectors.json']){
        expect(log.find(e=>e.file===file)?.status).toBe(mode==='partial'?'ERROR':'OK');
      }
      const trigger=index===0?(page.archived?'#kitChooseFolder':'#ctaImportFolder'):(page.archived?'#importFolderBtn':'#importFolderBrowser');
      if(index>0){
        await page.locator('#udashClose').click();
        if(await page.locator('#sidebarToggle').getAttribute('aria-expanded')==='false')await page.locator('#sidebarToggle').click();
      }
      const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator(trigger).click()]);
      await chooser.setFiles(dir);
      await expect(page.locator('#folderImportDialog')).toBeHidden();
      await expect(page.locator('#in_kmskeys')).toHaveValue(mode==='partial'?'':/KeyRotationEnabled/);
      await expect(page.locator('textarea.ji.valid')).toHaveCount(log.filter(e=>e.status==='OK'||e.status==='EMPTY').length);
      await expect(page.locator('#viewImportSummary')).toBeAttached();
      await expect(page.locator('#mapSvg')).not.toHaveClass(/map-rendering/);
      await expect(page.locator('#mapSvg .vpc-group').first()).toBeVisible();
      await openDashTab(page,'posture');
      const ui=()=>postureRows(page);
      await expect.poll(async()=>(await ui()).GuardDuty).toBe(detectorStatus);
      await expect.poll(async()=>(await ui())['KMS Keys']).toBe(rotationStatus);
      await page.locator('#udashTabs').getByRole('button',{name:'Reports',exact:true}).click();
      const html=(await downloadReport(page,'#rptExportHTML')).toString();
      const statuses=await page.evaluate(source=>Object.fromEntries([...new DOMParser().parseFromString(source,'text/html')
        .querySelectorAll('#s-security-posture tbody tr')].map(row=>[row.cells[0].textContent,row.cells[1].textContent])),html);
      expect(statuses.GuardDuty).toBe(detectorStatus);
      expect(statuses['KMS Keys']).toBe(rotationStatus);
  }
});
