const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');
const {downloadFrom}=require('./dashboard-workflow-helpers');

function importedReport(){
  const accounts=['111111111111','222222222222'];
  const region='us-east-1';
  const inventoryData=Array.from({length:56},(_,i)=>({
    id:'db-'+i,name:'Database '+i,type:'RDS',region,account:accounts[0]
  }));
  const budrAssessments=accounts.map((account,index)=>({
    id:'db-shared@example',type:'RDS',name:'Recovery '+index,account,region,
    profile:{tier:'at_risk',strategy:'cold',rto:'8 hr',rpo:'1 day'},signals:{},findings:[]
  }));
  for(const [i,a] of budrAssessments.entries())inventoryData.push({
    id:a.id,type:a.type,account:a.account,region,name:'Inventory owner '+i
  });
  return {_rptFormat:'awsmapper-report',title:'Synthetic navigation',
    contexts:accounts.map(accountId=>({accountId,accountLabel:accountId})),
    enabledModules:['budr','inventory','compliance'],inventoryData,budrAssessments,
    findings:[{resource:'db-1',resourceName:'Database 1',control:'QA-01',framework:'CIS',severity:'HIGH',message:'Synthetic finding'}]};
}

async function openDownloadedReport(page,context){
  const bytes=await downloadFrom(page,'#rptExportHTML');
  const url=new URL('/mapper-export-test.html',BASE).href;
  const report=await context.newPage();
  await report.route('**/*',route=>route.request().url()===url
    ? route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:bytes})
    : route.abort());
  await report.goto(url);
  return report;
}

test('standalone report links reveal the exact inventory row across pages, duplicate IDs and accounts',async({page,context})=>{
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const reportData=importedReport();
  await page.locator('#importReportInput').setInputFiles({name:'checks.html',mimeType:'text/html',
    buffer:Buffer.from('<script type="application/json" id="rpt-embedded-data">'+JSON.stringify(reportData)+'</script>')});
  await expect(page.locator('#rptExportHTML')).toBeVisible();
  const report=await openDownloadedReport(page,context);
  await report.locator('.rpt-toc a[href="#s-compliance"]').click();
  await expect(report.locator('#s-compliance > h2')).toBeInViewport();
  const jump=report.locator('#s-compliance .rpt-jump-link').first();
  const heading=report.locator(await jump.getAttribute('href'));
  await jump.click();await expect(heading).toBeInViewport();
  const expand=report.locator('#s-compliance .rpt-expand-all').first();
  const wrap=expand.locator('xpath=ancestor::div[contains(@class,"rpt-table-wrap")]');
  await expand.click();await expect(wrap.locator('.rpt-ctrl-detail').first()).toBeVisible();
  await expand.click();await expect(wrap.locator('.rpt-ctrl-detail').first()).toBeHidden();
  const inventory=report.locator('#rpt-tbl-inv-rds');
  await inventory.locator('.rpt-per-page').selectOption('25');
  for(const [i,a] of reportData.budrAssessments.entries()){
    await inventory.locator('.rpt-search').fill('not a real resource');
    await expect(inventory.locator('tbody tr:visible')).toHaveCount(0);
    const link=report.locator('#rpt-tbl-budr').getByRole('link',{name:a.name,exact:true});
    await link.click();
    const row=inventory.locator('tbody tr').filter({hasText:'Inventory owner '+i});
    await expect(row).toBeInViewport();
    await expect(row).toHaveAttribute('data-account',a.account);
    const targetId=await row.getAttribute('id');
    await expect(link).toHaveAttribute('href','#'+targetId);
    await expect(inventory.locator('.rpt-page-info')).toContainText('Page 3 of');
  }
  await inventory.locator('.rpt-per-page').selectOption('0');
  await expect(inventory.locator('tbody tr:visible')).toHaveCount(58);
  await report.close();
  await page.locator('[data-preset=budr]').click();
  const partial=await openDownloadedReport(page,context);
  await expect(partial.locator('#s-inventory')).toHaveCount(0);
  await expect(partial.locator('#rpt-tbl-budr')).toContainText('Recovery 0');
  await expect(partial.locator('#rpt-tbl-budr .rpt-res-link')).toHaveCount(0);
});

