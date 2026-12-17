const {test,expect}=require('./support/browser-test');
const {expectControlOutcome}=require('./support/control-outcome-step.cjs');
const {BASE}=require('./helpers');
const {downloadFrom}=require('./dashboard-workflow-helpers');
const a='111111111111',b='222222222222';
const datasets=[
  ['A',a,'RDS','at_risk','cold','3 hr','1 hr','LOW'],
  ['B',b,'ECS','partial','pilot','2 hr','3 hr','HIGH'],
  ['C',a,'EC2','protected','hot','1 hr','4 hr','CRITICAL'],
  ['D',b,'S3','at_risk','warm','4 hr','2 hr','MEDIUM']
];
const records=datasets.map(([name,account,type,tier,strategy,rto,rpo,severity])=>({name,account,type,tier,strategy,rto,rpo,severity}));
async function loadReport(page){
  const inventoryData=records.map(r=>({id:'id-'+r.name,name:r.name,type:r.type,region:'us-east-1',account:r.account}));
  const findings=records.flatMap((r,i)=>Array.from({length:i+1},(_,n)=>({control:'QA-'+r.name,severity:r.severity,framework:'CIS',
    resource:'id-'+r.name+'-'+n,resourceName:r.name,_accountId:r.account,message:'Policy for '+r.name,remediation:'Review '+r.name})));
  const budrAssessments=records.map(r=>({id:'id-'+r.name,name:r.name,type:r.type,account:r.account,region:'us-east-1',
    profile:{tier:r.tier,strategy:r.strategy,rto:r.rto,rpo:r.rpo},signals:{},findings:[]}));
  const data={_rptFormat:'awsmapper-report',enabledModules:['inventory','compliance','budr','action-plan'],inventoryData,findings,budrAssessments,
    contexts:[a,b].map(accountId=>({accountId,accountLabel:accountId,region:'us-east-1'}))};
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));await page.goto(BASE);
  await page.locator('#importReportInput').setInputFiles({name:'labelled-report.html',mimeType:'text/html',buffer:Buffer.from('<script type="application/json" id="rpt-embedded-data">'+JSON.stringify(data)+'</script>')});
  await expect(page.locator('#rptExportHTML')).toBeVisible();
}

async function visibleNames(table,column){
  return table.locator('table').first().locator(':scope > tbody > tr:not(.rpt-ctrl-detail):visible').evaluateAll((rows,i)=>
    rows.map(r=>r.cells[i].textContent.replace('▶','').trim()),column);
}
async function checkFilters(scope,table,attribute,field,column,options){
  const choices=await table.locator('.rpt-pill[data-attr="'+attribute+'"]').evaluateAll(nodes=>nodes.map(p=>p.dataset.val));
  expect(choices.length).toBeGreaterThan(0);
  for(const choice of choices){
    const chip=table.locator('.rpt-pill[data-attr="'+attribute+'"][data-val="'+choice+'"]');
    const expected=records.filter(r=>String(r[field]).toUpperCase()===choice.toUpperCase()).map(r=>options?r.name:'QA-'+r.name).sort();
    await chip.click();
    await expectControlOutcome(scope+'/filter/'+attribute,'Filtering '+field+' to '+choice+' selects the matching resource rows.',async()=>{
      expect((await visibleNames(table,column)).sort()).toEqual(expected);
    });
    await chip.click();
  }
}
const rank={severity:['CRITICAL','HIGH','MEDIUM','LOW'],tier:['At Risk','Partial','Protected','Unknown'],strategy:['Hot','Warm','Pilot Light','Cold']};
async function checkHeaderSorts(scope,table){
  const headers=table.locator('table').first().locator(':scope > thead > tr > th.rpt-sortable');
  const original=await visibleNames(table,0);
  const columns=await headers.evaluateAll(list=>list.map(th=>({
    label:th.textContent.trim().toLowerCase(),key:th.dataset.sortType,index:th.cellIndex
  })));
  expect(columns.length).toBeGreaterThan(0);
  for(const [position,{label,key,index}] of columns.entries()){
    const th=headers.nth(position);
    for(let dir=1;dir>=-1;dir-=2){
      await th.click();
      const values=await visibleNames(table,index);
      const sorted=[...values].sort((a,b)=>dir*(rank[key]?rank[key].indexOf(a)-rank[key].indexOf(b):a.localeCompare(b)));
      await expectControlOutcome(scope+'/sort/'+label,'The '+label+' header orders the displayed report rows.',async()=>{
        expect(values).toEqual(sorted);
      });
    }
    await th.click();expect(await visibleNames(table,0)).toEqual(original);
  }
}
async function openSurface(mode,page,context){
  await loadReport(page);
  if(mode==='reports')return page;
  const html=await downloadFrom(page,'#rptExportHTML'),report=await context.newPage(),url=new URL('/mapper-export-test.html',BASE).href;
  await report.route(url,r=>r.fulfill({body:html,contentType:'text/html'}));
  await report.goto(url);
  await expect.poll(()=>report.evaluate(()=>document.visibilityState)).toBe('visible');
  return report;
}
for(const mode of ['reports','standalone-report']){
  test(mode+' table filters, disclosures and sorting affect its actual resource rows',async({page,context})=>{
    const report=await openSurface(mode,page,context),resources=report.locator('#rpt-tbl-budr'),controls=report.locator('#rpt-tbl-compliance-CIS');
    const section=report.locator('#s-budr .rpt-section-toggle');
    await section.click();
    await expectControlOutcome(mode+'/section','Collapsing this section hides its assessment rows.',async()=>{
      await expect.poll(()=>report.locator('#s-budr > .rpt-section-body').evaluate(n=>n.clientHeight)).toBe(0);
    });
    await section.click();
    await checkFilters(mode,resources,'account','account',2,true);
    await checkFilters(mode,resources,'strategy','strategy',2,true);
    await checkFilters(mode,resources,'tier','tier',2,true);
    await checkFilters(mode,controls,'sev','severity',1,false);
    const group=controls.locator('tr.rpt-ctrl-row').filter({hasText:'QA-B'}),detail=group.locator('xpath=following-sibling::tr[1]');
    // The filter code may already reveal a group while filtering it.
    if(await detail.isVisible())await group.click();
    await group.click();
    await expectControlOutcome(mode+'/control-details','Opening a control shows the two affected records for QA-B.',async()=>{
      await expect(detail.locator('tr[data-resource]')).toHaveCount(2);
      await expect(detail.getByText('Policy for B').first()).toBeVisible();
    });
    await group.click();
    await checkHeaderSorts(mode,resources);
    await checkHeaderSorts(mode,controls);
    const action=report.locator('#s-action-plan .rpt-table-wrap').first();
    await checkHeaderSorts(mode,action);
  });
}
