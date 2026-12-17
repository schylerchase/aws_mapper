const {test,expect}=require('./support/browser-test');
const {readFile}=require('node:fs/promises');
const vm=require('node:vm');
const JSZip=require('../libs/jszip.min.js');
const {BASE,openDashTab}=require('./helpers');
const {openDashboard,downloadFrom}=require('./dashboard-workflow-helpers');

const findings=[
  {resource:'sg-example-neptune',control:'QA-01',framework:'CIS',severity:'HIGH',message:'Neptune control',remediation:'Synthetic Neptune guidance'},
  {resource:'sg-example-saturn',control:'QA-02',framework:'CIS',severity:'LOW',message:'Saturn control',remediation:'Synthetic Saturn guidance'},
  {resource:'sg-example-venus',control:'QA-03',framework:'PCI',severity:'HIGH',message:'Venus control',remediation:'Synthetic Venus guidance'}
];

const accounts=['111111111111','222222222222'];
async function openCompliance(page) {
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const other={...findings[0],resource:'sg-example-jupiter',control:'QA-99',message:'Other account Jupiter'};
  const report={_rptFormat:'awsmapper-report',enabledModules:['compliance'],
    contexts:accounts.map(accountId=>({accountId,accountLabel:accountId})),
    findings:[...findings.map(f=>({...f,_accountId:accounts[0]})),{...other,_accountId:accounts[1]}],
    inventoryData:[
      {type:'SG',id:findings[0].resource,name:'Neptune inventory',account:accounts[0],region:'us-east-1'},
      {type:'SG',id:other.resource,name:'Jupiter inventory',account:accounts[1],region:'us-west-2'}
    ]};
  await page.locator('#importReportInput').setInputFiles({name:'fixture.html',mimeType:'text/html',
    buffer:Buffer.from('<script type="application/json" id="rpt-embedded-data">'+JSON.stringify(report)+'</script>')});
  await expect(page.locator('#rptExportHTML')).toBeVisible();
  await page.locator('#udashTabs').getByRole('button',{name:'Compliance',exact:true}).click();
  await page.locator('#udashAcctBar').getByRole('button',{name:accounts[0],exact:true}).click();
}

async function setReportFilters(page,format) {
  await page.locator('#compExportBtn').click();
  await page.locator('#compExpScopeFull').check();
  await page.locator('#compExpScopeComp').check();
  for (const check of await page.locator('[data-comp-fw],[data-comp-sev]').all()) {
    const keep=(await check.getAttribute('data-comp-fw'))==='CIS'||(await check.getAttribute('data-comp-sev'))==='HIGH';
    await check.uncheck();
    if(keep)await check.check();
  }
  await page.locator('#compExpRemediation').uncheck();
  await page.locator('#compExpMuted').check();
  await page.locator('#compExpFormat').selectOption(format);
  await expect(page.locator('#compExpPreview')).toContainText(/^1 findings? will be exported$/);
}

async function spreadsheetText(buffer) {
  const lib=await readFile(require.resolve('../libs/xlsx.bundle.min.js'),'utf8');
  const xlsx=vm.runInNewContext(lib+'\nXLSX');
  const workbook=xlsx.read(buffer,{type:'buffer'});
  return workbook.SheetNames.map(name=>name+'\n'+xlsx.utils.sheet_to_csv(workbook.Sheets[name])).join('\n');
}

for(const format of ['csv','html','xlsx']){
  test('filtered '+format+' report honors the checked framework, severity and remediation choices',async({page})=>{
    await openCompliance(page);
    await setReportFilters(page,format);
    const file=await downloadFrom(page,'#compExpDownload');
    const text=format==='xlsx'?await spreadsheetText(file):file.toString('utf8');
    expect(text).toContain('Neptune control');
    expect(text).not.toContain('Saturn control');
    expect(text).not.toContain('Venus control');
    expect(text).not.toContain('Other account Jupiter');
    expect(text).not.toContain('Synthetic Neptune guidance');
  });
}

test('all full-assessment export formats open as the selected document type with source content',async({page})=>{
  await openCompliance(page);
  await page.locator('#udashAcctBar').getByRole('button',{name:'All',exact:true}).click();
  for (const format of ['csv','html','xlsx']){
    await page.locator('#compExportBtn').click();
    await page.locator('#compExpScopeFull').check();
    await expect(page.locator('#compExpFilters')).toBeHidden();
    await page.locator('#compExpFormat').selectOption(format);
    const file=await downloadFrom(page,'#compExpDownload');
    let text=file.toString('utf8');
    if(format==='xlsx')text=await spreadsheetText(file);
    if(format==='csv' && file.toString('ascii',0,2)==='PK'){
      const zip=await JSZip.loadAsync(file);
      text=await zip.file('compliance.csv').async('string');
    }
    expect(text).toContain('Neptune control');expect(text).toContain('Venus control');
    expect(text).toContain('Other account Jupiter');
  }
});

test('compliance table filters and sort, empty export selection, Cancel and Close',async({page})=>{
  await openCompliance(page);
  await page.locator('#compViewToggle [data-view=table]').click();
  await page.locator('#compFwFilter').selectOption('CIS');
  await expect(page.locator('#compTbody tr')).toHaveCount(2);
  await page.locator('#compSearch').fill('Neptune control');
  await expect(page.locator('#compTbody tr')).toHaveCount(1);
  await page.locator('#compSearch').fill('');
  const sort=page.locator('#compSort');
  for(const value of ['severity','framework','control','resource'])await sort.selectOption(value);
  for(const header of await page.locator('.comp-table th[data-col] button').all())await header.click();
  await expect(page.locator('#compTbody')).toContainText('Saturn control');
  await page.locator('#compExportBtn').click();
  await expect(page.locator('#compExpFormat')).toBeVisible();
  for(const checkbox of await page.locator('[data-comp-sev]').all())await checkbox.uncheck();
  await expect(page.locator('#compExpDownload')).toBeDisabled();
  await page.locator('#compExpCancel').click();
  await expect(page.locator('#compExportModal')).toBeHidden();
  await page.locator('#compExportBtn').click();await page.locator('#compExportClose').click();
  await expect(page.locator('#compExportModal')).toBeHidden();
});

test('report metadata, uploaded logo, section switches and rearrangement reach the HTML download',async({page})=>{
  test.setTimeout(90000);
  await openDashboard(page,'reports');
  const title='Synthetic readiness report',author='Example Reviewer',date='2025-04-12';
  await page.locator('#rptTitle').fill(title);
  await page.locator('#rptAuthor').fill('Example Reviewer');
  await page.locator('#rptDate').fill('2025-04-12');
  const chooserPromise=page.waitForEvent('filechooser');await page.locator('#rptLogoBtn').click();
  const chooser=await chooserPromise;
  await chooser.setFiles({name:'logo.png',mimeType:'image/png',buffer:Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jz5kAAAAASUVORK5CYII=','base64')});
  await expect(page.locator('#rptLogoPreview img')).toBeVisible();
  const uploadedLogo=await page.locator('#rptLogoPreview img').getAttribute('src');
  for(const preset of ['full','compliance','budr','diagram']){
    const button=page.locator('#rptPresets [data-preset="'+preset+'"]');
    await button.click();await expect(button).toHaveAttribute('aria-pressed','true');
  }
  const modules=page.locator('#rptModules');
  const architecture=modules.locator('[data-mod=architecture]'), inventory=modules.locator('[data-mod=inventory]');
  await inventory.dragTo(architecture);
  await expect(modules.locator('.rpt-mod-card').first()).toHaveAttribute('data-mod','inventory');
  const available=modules.locator('input:enabled');
  for(const control of await available.all()){
    await control.setChecked(!await control.isChecked());
  }
  await page.locator('#rptPresets [data-preset=diagram]').click();
  const svgLink=page.locator('#rptPreviewContent .rpt-toc a').last();
  const destination=page.locator('#rptPreviewContent '+await svgLink.getAttribute('href'));
  await svgLink.click();await expect(destination).toBeInViewport();
  const html=(await downloadFrom(page,'#rptExportHTML')).toString('utf8');
  const parsed=await page.evaluate(input=>{
    const doc=new DOMParser().parseFromString(input,'text/html');
    return {report:JSON.parse(doc.querySelector('#rpt-embedded-data').textContent),logo:doc.querySelector('.rpt-logo img').getAttribute('src')};
  },html);
  expect(parsed.report).toMatchObject({title,author,date});
  expect(parsed.logo).toBe(uploadedLogo);
  await page.locator('#rptLogoClear').click();await expect(page.locator('#rptLogoPreview img')).toHaveCount(0);
  await expect(page.locator('#rptPreviewContent .rpt-logo img')).toHaveCount(0);
  await page.locator('#rptTitle').fill('Other local title');
  await expect(page.locator('#rptPreviewContent .rpt-header h1')).toHaveText('Other local title');
  const reload=page.waitForEvent('filechooser');await page.locator('#rptImportReport').click();
  await (await reload).setFiles({name:'round-trip.html',mimeType:'text/html',buffer:Buffer.from(html)});
  await expect(page.locator('#rptPreviewContent .rpt-header h1')).toHaveText('Synthetic readiness report');
  await expect(page.locator('#rptTitle')).toHaveValue(title);
});

test('enabling a section outside the selected preset includes it in the preview and report',async({page})=>{
  await openDashboard(page,'appsummary');
  await page.locator('#appAddBtn').click();
  await page.locator('#appFormName').fill('Short test app');
  await page.locator('#appFormPattern').fill('prod');
  await page.locator('#appFormSave').click();
  await openDashTab(page,'reports');
  await page.locator('[data-preset=diagram]').click();
  await page.locator('#rpt-section-app-summary').check();
  await expect(page.locator('#rptPreviewContent .rpt-toc')).toContainText('App Summary');
  const html=(await downloadFrom(page,'#rptExportHTML')).toString('utf8');
  const embedded=html.match(/<script[^>]+id="rpt-embedded-data"[^>]*>([\s\S]*?)<\/script>/);
  expect(JSON.parse(embedded[1]).enabledModules).toContain('app-summary');
  expect(html).toContain('Short test app');
});

test('preview jump links, control expansion and table pagination keep the report usable',async({page})=>{
  await openDashboard(page,'reports');
  await page.locator('[data-preset=full]').click();
  const preview=page.locator('#rptPreviewContent');
  const jump=preview.locator('.rpt-jump-link').first();
  const anchor=await jump.getAttribute('href');
  await jump.click();await expect(preview.locator(anchor)).toBeInViewport();
  const table=preview.locator('.rpt-table-wrap').filter({has:page.locator('.rpt-expand-all')}).first();
  await table.locator('.rpt-expand-all').click();
  await expect(table.locator('.rpt-expand-all')).toHaveText('Collapse All');
  await expect(table.locator('.rpt-ctrl-row:not(.expanded)')).toHaveCount(0);
  await table.locator('.rpt-expand-all').click();await expect(table.locator('.rpt-ctrl-row.expanded')).toHaveCount(0);
  const wrapper=preview.locator('#rpt-tbl-budr');
  const size=wrapper.locator('.rpt-per-page');
  const value=await size.locator('option').first().getAttribute('value');
  await size.selectOption(value);await expect(wrapper).toHaveAttribute('data-per-page',value);
  const visibleRows=wrapper.locator('tbody tr:visible');await expect(visibleRows).toHaveCount(Number(value));
  const firstPageRow=await visibleRows.first().innerText();
  await wrapper.locator('.rpt-page-next').click();await expect(wrapper).toHaveAttribute('data-page','2');
  await expect(visibleRows.first()).not.toHaveText(firstPageRow,{useInnerText:true});
  await wrapper.locator('.rpt-page-prev').click();await expect(wrapper).toHaveAttribute('data-page','1');
  await expect(visibleRows.first()).toHaveText(firstPageRow,{useInnerText:true});
  const res=wrapper.locator('.rpt-res-link:visible').first();
  const resourceTarget=preview.locator('[id="'+(await res.getAttribute('href')).slice(1)+'"]');
  await res.click();await expect(resourceTarget).toBeInViewport();
  await expect(page.locator('#udash')).toBeVisible();
});


test('compliance summary, docs and each resource jump navigate to the displayed finding',async({page,context})=>{
  await openDashboard(page,'compliance');
  await page.locator('#compToggleSummary').click();
  await expect(page.locator('#compExecSummary')).toBeVisible();
  await page.locator('#compToggleSummary').click();
  const header=page.locator('.comp-tier-header').first();
  const state=await header.getAttribute('aria-expanded');
  const tierItems=header.locator('xpath=../..').locator('.comp-resource-card');
  await header.click();await expect(header).not.toHaveAttribute('aria-expanded',state);
  await header.click();await expect(tierItems.first()).toBeVisible();
  const docs=page.locator('.fr-docs:visible').first();
  const url=await docs.getAttribute('href');
  expect(new URL(url).protocol).toBe('https:');
  await context.route('https://**/*',route=>route.fulfill({body:'Offline reference'}));
  if(page.archived)await require('./rc/exe-inputs.cjs').verifyLink(page,docs,url);
  else{
    const [external]=await Promise.all([context.waitForEvent('page'),docs.click()]);
    await expect(external).toHaveURL(url);
    await external.close();
  }
  const mapIds=await page.locator('#mapSvg .vpc-group').evaluateAll(nodes=>nodes.map(node=>node.dataset.vpcId));
  for(const selector of ['.rc-jump','.comp-jump-btn','.comp-res-link']){
    const view=selector==='.rc-jump'?'action':'table';
    await page.locator('#compViewToggle button[data-view="'+view+'"]').click();
    if(view==='action')await require('./support/deferred-cards.cjs').loadDeferredCards(page);
    const viewBody=page.locator(view==='action'?'.comp-plan':'#compTbody');
    await expect(viewBody).toBeVisible();
    const link=page.locator(mapIds.map(id=>selector+'[data-rid="'+id+'"]:visible').join(',')).first();
    const id=await link.getAttribute('data-rid');
    await link.click();
    await expect(page.locator('#udash')).toBeHidden();
    await expect(page.locator('#detailPanel.open')).toContainText(id);
    await page.locator('#dpClose').click();await openDashTab(page,'compliance');
  }
});


test('a saved report with the same number of inventory rows replaces the prior inventory',async({page})=>{
  await page.goto(BASE);
  for(const name of ['First project','Second project']){
    const report={_rptFormat:'awsmapper-report',enabledModules:['inventory'],inventoryData:[{
      type:'EC2',name,id:name+'-id',region:'us-east-1',account:'test account'}]};
    await page.locator('#importReportInput').setInputFiles({name:name+'.html',mimeType:'text/html',
      buffer:Buffer.from('<script type="application/json" id="rpt-embedded-data">'+JSON.stringify(report)+'</script>')});
    await expect(page.locator('#rptExportHTML')).toBeVisible();
    await openDashTab(page,'inventory');
    await expect(page.locator('.inv-identity').first()).toContainText(name);
    expect(JSON.parse(await downloadFrom(page,'#invExportJSON')).map(r=>r.id)).toEqual([name+'-id']);
  }
});

test('finding without a map location leaves Compliance open and selected frameworks include Governance',async({page})=>{
  await page.goto(BASE);
  const id='vpc-flow-logs-offline-fixture';
  const project={_format:'awsmap',textareas:{
    in_vpcs:{Vpcs:[{VpcId:'vpc-00000000000000091',OwnerId:accounts[0],CidrBlock:'10.5.0.0/16'}]},
    in_loggroups:{logGroups:[{logGroupName:id}]}
  }};
  await page.locator('#loadProjectInput').setInputFiles({name:'sparse.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.locator('.vpc-group').first()).toBeVisible();
  await openDashTab(page,'compliance');
  await page.locator('#compFwFilter').selectOption('GOV');
  await page.locator('#compViewToggle [data-view=table]').click();
  const rows=page.locator('#compTbody tr').filter({hasText:id});
  await expect(rows).toHaveCount(1);
  await rows.locator('.comp-jump-btn').click();
  await expect(page.locator('#udash')).toBeVisible();
  await expect(page.getByText('No map location available for '+id,{exact:true})).toBeVisible();
  await page.locator('#compExportBtn').click();
  await expect(page.locator('#compExpFrameworks [data-comp-fw=GOV]')).toBeChecked();
  const boxes=page.locator('#compExpFrameworks input:not([data-comp-fw=GOV])');
  for(const box of await boxes.all())await box.uncheck();
  await page.locator('#compExpFormat').selectOption('csv');
  const csv=(await downloadFrom(page,'#compExpDownload')).toString();
  expect(csv).toContain(id);expect(csv).not.toContain('CIS-2.7');
});


test('standalone downloaded HTML supports real filter, pagination, section collapse and return to top',async({page,context})=>{
  await openDashboard(page,'reports');
  await page.locator('[data-preset=budr]').click();
  const bytes=await downloadFrom(page,'#rptExportHTML');
  const url=new URL('/mapper-export-test.html',BASE).href;
  const report=await context.newPage();
  await report.route('**/*',route=>route.request().url()===url
    ? route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:bytes})
    : route.abort());
  await report.goto(url);
  const table=report.locator('#rpt-tbl-budr');
  const display=table.locator('tbody tr:visible'),info=table.locator('.rpt-page-info');
  await table.locator('.rpt-per-page').selectOption('25');
  await expect(display).toHaveCount(25);
  const name=await display.first().locator('td').nth(2).textContent();
  await table.locator('.rpt-page-next').click();await expect(info).toContainText('Page 2 of');
  await table.locator('.rpt-page-prev').click();await expect(info).toContainText('Page 1 of');
  await expect(display.first().locator('td').nth(2)).toHaveText(name); // restored first exported row
  await table.locator('.rpt-search').fill(name);
  await expect.poll(()=>display.count()).toBeLessThan(25);
  await expect(display.first()).toContainText(name);
  await table.locator('.rpt-search').fill('no-such-synthetic-backup-resource');
  await expect(display).toHaveCount(0);
  await table.locator('.rpt-clear').click();await expect(display).toHaveCount(25);
  const section=report.locator('#s-budr .rpt-section-toggle');
  const contents=report.locator('#s-budr > .rpt-section-body');
  await section.click();await expect(contents).toHaveCSS('max-height','0px');
  await expect.poll(()=>contents.evaluate(el=>el.clientHeight)).toBe(0);
  await section.click();await expect.poll(()=>contents.evaluate(el=>el.clientHeight)).toBeGreaterThan(400);
  await table.scrollIntoViewIfNeeded();
  await expect.poll(()=>report.evaluate(()=>window.scrollY)).toBeGreaterThan(400);
  const back=report.getByRole('button',{name:'Scroll to top'});
  await expect(back).toBeVisible();await back.click();
  await expect.poll(()=>report.evaluate(()=>window.scrollY)).toBeLessThan(2);
});

