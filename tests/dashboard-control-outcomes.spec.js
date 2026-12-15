const {test,expect}=require('./support/browser-test');
const {expectControlOutcome}=require('./support/control-outcome-step.cjs');
const {BASE}=require('./helpers');
const {downloadFrom}=require('./dashboard-workflow-helpers');

const sample=[
  ['QA-C','LOW','PCI','Amber'],['QA-A','HIGH','SOC2','Copper'],
  ['QA-D','CRITICAL','ARCH','Zinc'],['QA-B','MEDIUM','CIS','Brass']
];
function findings(rows){
  return rows.map(([control,severity,framework,name])=>({control,severity,framework,resource:name,
    resourceName:name,message:'Observed '+control,remediation:'Check '+control}));
}
async function importCompliance(page,records,ruleResults){
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const report={_rptFormat:'awsmapper-report',enabledModules:['compliance'],findings:records,ruleResults};
  await page.locator('#importReportInput').setInputFiles({name:'known-controls.html',mimeType:'text/html',
    buffer:Buffer.from('<script type="application/json" id="rpt-embedded-data">'+JSON.stringify(report)+'</script>')});
  await page.locator('#udashTabs [data-view=compliance]').click();
}
function tableIds(page){return page.locator('#compTbody tr[data-control]').evaluateAll(rows=>rows.map(r=>r.dataset.control));}
function findIds(csv){return (csv.toString().match(/"QA-[A-Z]+"/g)||[]).map(q=>q.slice(1,-1)).sort();}
test('each compliance filter and sort shows its expected finding IDs',async({page})=>{
  await importCompliance(page,findings(sample));
  await page.locator('#compViewToggle [data-view=table]').click();
  const expectedOrder={severity:['QA-D','QA-A','QA-B','QA-C'],framework:['QA-D','QA-B','QA-C','QA-A'],
    control:['QA-A','QA-B','QA-C','QA-D'],resource:['QA-C','QA-B','QA-A','QA-D']};
  for(const key of Object.keys(expectedOrder)){
    await page.locator('#compSort').selectOption(key);
    await expect.poll(()=>tableIds(page)).toEqual(expectedOrder[key]);
  }
  for(const key of Object.keys(expectedOrder)){
    await page.locator('.comp-table th[data-col="'+key+'"] button').click();
    await expectControlOutcome('compliance/sort/'+key,'The '+key+' header puts these findings in the expected order.',async()=>{
      await expect.poll(()=>tableIds(page)).toEqual(expectedOrder[key]);
    });
  }
  const bySeverity={CRITICAL:['QA-D'],HIGH:['QA-A'],MEDIUM:['QA-B'],LOW:['QA-C'],ALL:expectedOrder.resource};
  for(const severity of Object.keys(bySeverity)){
    await page.locator('#compSevPills [data-sev="'+severity+'"]').click();
    await expectControlOutcome('compliance/severity/'+severity,'The severity pill selects the expected finding IDs.',async()=>{
      await expect.poll(()=>tableIds(page)).toEqual(bySeverity[severity]);
    });
  }
  await page.locator('tr[data-control=QA-C] .comp-mute-btn').click();
  for(const include of [true,false]){
    await page.locator('#compExportBtn').click();await page.locator('#compExpScopeComp').check();
    await page.locator('#compExpFormat').selectOption('csv');
    await page.locator('#compExpMuted').setChecked(include);
    const mutedExpected=include?['QA-A','QA-B','QA-C','QA-D']:['QA-A','QA-B','QA-D'];
    expect(findIds(await downloadFrom(page,'#compExpDownload'))).toEqual(mutedExpected);
  }
});

test('each compliance export checkbox removes just its own labelled records',async({page})=>{
  const frameworks=['ARCH','BUDR','CIS','GOV','IAM','PCI','SOC2','WAF'];
  const severities=['CRITICAL','HIGH','MEDIUM','LOW'];
  const records=findings(frameworks.map((fw,i)=>['QA-'+String.fromCharCode(65+i),severities[i%4],fw,fw]));
  await importCompliance(page,records);
  for(const [attribute,field,choices] of [['data-comp-fw','framework',frameworks],['data-comp-sev','severity',severities]]){
    for(const value of choices){
      await page.locator('#compExportBtn').click();await page.locator('#compExpScopeComp').check();
      for(const box of await page.locator('[data-comp-fw],[data-comp-sev]').all())await box.check();
      await page.locator('['+attribute+'="'+value+'"]').uncheck();
      await page.locator('#compExpFormat').selectOption('csv');
      const expectedIds=records.filter(row=>row[field]!==value).map(row=>row.control).sort();
      await expectControlOutcome('compExportModal/input['+attribute+'='+value+']','Disabling '+value+' omits only its records from the CSV.',async()=>{
        expect(findIds(await downloadFrom(page,'#compExpDownload'))).toEqual(expectedIds);
      });
    }
  }
});

test('rule results paging and CSV preserve scoped synthetic rows',async({page})=>{
  const rows=Array.from({length:101},(_,i)=>({framework:'CIS',control:'QA-A',status:i%2?'PASS':'UNKNOWN',
    _accountId:'111111111111',_region:'us-east-1',resource:'pg-'+String(i).padStart(3,'0')}));
  await importCompliance(page,findings(sample),rows);
  await page.locator('#compViewToggle [data-view=rules]').click();
  const cells=page.locator('#udashBody .rule-results tbody tr td:last-child');
  await expect(cells).toHaveCount(100);
  await page.locator('#udashFooter').getByRole('button',{name:'Next',exact:true}).click();
  await expect(cells).toHaveCount(1);await expect(cells.first()).toHaveText("pg-100");
  await page.locator('#udashFooter').getByRole('button',{name:'Previous',exact:true}).click();
  await expect(cells).toHaveCount(100);await expect(cells.first()).toHaveText("pg-000");
  const expectedCsvIds=rows.map(r=>r.resource);
  const csv=await downloadFrom(page,'#udashFooter button:last-child');
  expect(csv.toString().match(/pg-\d+/g)).toEqual(expectedCsvIds);
});
