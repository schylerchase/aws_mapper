const {test,expect}=require('./support/browser-test');
const {BASE,loadDemo,openDashTab}=require('./helpers');
const fs=require('node:fs'),vm=require('node:vm');
const {getWordCounts}=require('./support/word-counts');
const x=vm.runInNewContext(fs.readFileSync('libs/xlsx.bundle.min.js','utf8')+'\nXLSX');

const {downloadFrom}=require('./dashboard-workflow-helpers');

async function checkFiles(page,count,scope){
  const html=(await downloadFrom(page,'#rptExportHTML')).toString();
  const values=await page.evaluate(text=>{
    const doc=new DOMParser().parseFromString(text,'text/html');
    return [...doc.querySelectorAll('.stat-box')].map(r=>r.textContent.trim());
  },html);
  expect.soft(values,scope+' HTML').toContain(count+'EC2');
  const book=x.read(await downloadFrom(page,'#rptExportXLSX'),{type:'buffer'});
  const rows=name=>x.utils.sheet_to_json(book.Sheets[name],{header:1});
  expect.soft(rows('Summary').find(r=>r[0]==='EC2 Instances')?.[1],scope+' Excel').toBe(count);
  const instances=rows('Inventory').filter(r=>r[3]==='EC2').map(r=>[r[4],r[7]]);
  expect.soft(instances,scope+' inventory').toEqual(count===1||count==='1 (partial)'?[['i-12345678','stopped']]:[]);
  const word=await downloadFrom(page,'#rptExportDOCX');
  expect.soft(await getWordCounts(page,word,'EC2 Instances'),scope+' Word').toEqual([String(count)]);
}

test('report scope distinguishes known, failed and empty EC2 collections',async({page})=>{
  test.setTimeout(90000);
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles('tests/fixtures/report-scope.awsmap');
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(3);
  await page.locator('#reportsBtn').click();
  const cases=[['all','1 (partial)'],['111111111111',1],['222222222222','Unknown'],['333333333333',0],['all','1 (partial)']];
  for(const [scope,count] of cases){
    await page.locator('#rptAccountFilter').selectOption(scope);
    const desc=page.locator('#rpt-section-exec-summary-desc');
    await expect.soft(desc,scope).toHaveText((scope==='all'?'3 VPCs':'1 VPC')+', '+count+' EC2');
    const preview=page.locator('#rptPreviewContent .stat-box').filter({hasText:/EC2$/});
    await expect.soft(preview,scope).toHaveText(count+'EC2',{useInnerText:false});
    await checkFiles(page,count,scope);
  }
});

async function openOak(page){
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles('tests/fixtures/report-scope.awsmap');
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(3);
  await page.locator('#reportsBtn').click();
  await page.locator('#rptAccountFilter').selectOption('111111111111');
  await expect(page.locator('#rptPreviewContent .stat-box').filter({hasText:/EC2$/})).toHaveText('1EC2');
}

for(const failure of ['scope changed','section failed']){
  test('prevent misleading HTML when '+failure,async({page})=>{
    await openOak(page);
    const downloads=[];
    page.on('download',d=>downloads.push(d.suggestedFilename()));
    await page.evaluate(failure=>{
      const section=_RPT_MODULES.find(m=>m.id==='exec-summary');
      const original=section.render;
      section.render=async(...args)=>{
        section.render=original;
        if(failure==='section failed')throw new Error('Synthetic missing summary');
        const result=original(...args);
        await new Promise(resolve=>{window.finishSummary=resolve;});
        return result;
      };
    },failure);
    await page.locator('#rptExportHTML').click();
    if(failure==='scope changed'){
      await page.waitForFunction(()=>!!window.finishSummary);
      await page.locator('#rptAccountFilter').selectOption('222222222222');
      await page.evaluate(()=>window.finishSummary());
    }
    const warning=page.getByText(/Report generation failed/i).first();
    await expect(warning).toBeVisible({timeout:15000});
    await page.evaluate(()=>window.AppModules.showToast('Project loaded'));
    await expect(warning).toBeVisible();
    await expect(page.locator('#rptExportHTML')).toBeEnabled();
    expect(downloads).toEqual([]);
    const retry=(await downloadFrom(page,'#rptExportHTML')).toString();
    await expect(warning).toHaveCount(0);
    expect(retry).not.toContain('Error rendering section');
    if(failure==='scope changed')expect(retry).not.toContain('i-12345678');
  });
}

test('a backup-only finding remains visible in the action plan count',async({page})=>{
  await openOak(page);
  await page.evaluate(()=>{
    window._complianceFindings=[];
    window._budrFindings=[{framework:'BUDR',control:'BUDR-1',severity:'HIGH',
      resource:'i-12345678',message:'No backup',_accountId:'111111111111'}];
    _renderRptPicker();
    _renderRptPreview();
  });
  await expect(page.locator('#rpt-section-action-plan-desc')).toHaveText('1 item');
  await expect(page.locator('#rptPreviewContent #s-action-plan')).toContainText('i-12345678');
});

test('IAM summary counts distinct identities, including repeated names across accounts',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-12-08T17:00:00Z'));
  await loadDemo(page);
  await openDashTab(page,'iam');
  const expected=await page.evaluate(()=>{
    const rows=_complianceFindings.filter(f=>f.framework==='IAM' && ['Role','User'].includes(f.resourceType));
    return [...new Set(rows.map(f=>[f._accountId,f.resourceType,f.resource].join('/')))].sort();
  });
  expect(expected).toHaveLength(28);
  const identities=page.locator('tr[data-iam-row]');
  await expect(identities).toHaveCount(30);
  const marked=await identities.evaluateAll(rows=>rows.map(r=>[...r.cells].map(c=>c.textContent.trim()))
    .filter(r=>Number(r[7])>0).map(r=>[r[2].match(/\d{12}/)?.[0],r[1],r[0]].join('/')).sort());
  expect(marked).toEqual(expected);
  await expect(page.locator('#udashBody .analysis-metrics')).toContainText(/With Findings\s*28/);
});
