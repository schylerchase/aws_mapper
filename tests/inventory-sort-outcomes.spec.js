const {test,expect}=require('./support/browser-test');
const {expectControlOutcome}=require('./support/control-outcome-step.cjs');
const {BASE,openDashTab}=require('./helpers');

const fields=['id','account','type','name','config','state','vpcName','region','tags','classificationTier','budrTier','complianceFail'];
const data=[
  ['rec-a','222222222222','RDS','Zebra','postgres','ready','East','us-west-2',{a:'a',b:'b'},'critical','protected',10],
  ['rec-b','333333333333','Lambda','Amber','node','active','North','us-east-1',{},'low','partial',1],
  ['rec-c','111111111111','EC2','Copper','large','stopped','West','us-east-2',{t:'t'},'high','at_risk',3]
].map(values=>Object.fromEntries(fields.map((k,i)=>[k,values[i]])));
const ascending={type:['Copper','Amber','Zebra'],name:['Amber','Copper','Zebra'],account:['Copper','Zebra','Amber'],
  config:['Copper','Amber','Zebra'],state:['Amber','Zebra','Copper'],vpcName:['Zebra','Amber','Copper'],
  region:['Amber','Copper','Zebra'],tags:['Amber','Copper','Zebra'],classificationTier:['Zebra','Copper','Amber'],
  budrTier:['Copper','Amber','Zebra'],complianceFail:['Amber','Copper','Zebra']};

test('every flat inventory column sorts the actual resource names in both directions',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));await page.goto(BASE);
  const report={_rptFormat:'awsmapper-report',enabledModules:['inventory'],inventoryData:data};
  await page.locator('#importReportInput').setInputFiles({name:'known-inventory.html',mimeType:'text/html',
    buffer:Buffer.from('<script type="application/json" id="rpt-embedded-data">'+JSON.stringify(report)+'</script>')});
  await expect(page.locator('#rptExportHTML')).toBeVisible();await openDashTab(page,'inventory');
  const names=page.locator('tr[data-inv-row] .inv-identity button');
  const headers=page.locator('#udashBody th[data-sort-col]');
  const keys=await headers.evaluateAll(items=>items.map(th=>th.dataset.sortCol));
  expect(keys.sort()).toEqual(Object.keys(ascending).sort());
  for(const key of keys){
    const th=headers.and(page.locator('[data-sort-col="'+key+'"]'));
    for(let i=0;i<2;i++){
      await th.click();
      const expected=await th.evaluate(el=>el.classList.contains('sort-desc'))?[...ascending[key]].reverse():ascending[key];
      await expectControlOutcome('inventory/sort/'+key,'The selected column orders the three known resource names.',async()=>{
        await expect(names).toHaveText(expected);
      });
    }
  }
});
