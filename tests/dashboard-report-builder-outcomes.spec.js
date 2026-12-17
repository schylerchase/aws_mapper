const {test,expect}=require('./support/browser-test');
const {expectControlOutcome}=require('./support/control-outcome-step.cjs');
const {BASE,openDashTab}=require('./helpers');
const {openDashboard,downloadFrom}=require('./dashboard-workflow-helpers');
const modules=['exec-summary','architecture','security-posture','compliance','budr','iam-review','action-plan','iac-recs','inventory','app-summary'];

test('every available report section and preset controls the preview contents',async({page})=>{
  test.setTimeout(120000);
  await openDashboard(page,'appsummary');
  await page.locator('#appAddBtn').click();
  await page.locator('#appFormName').fill('Test registry');
  await page.locator('#appFormPattern').fill('prod');await page.locator('#appFormSave').click();
  await openDashTab(page,'reports');
  const preview=page.locator('#rptPreviewContent');
  const contents=()=>preview.locator('.rpt-toc a').evaluateAll(links=>links.map(a=>a.hash.slice(3)).sort());
  const presets={compliance:['exec-summary','compliance','iam-review','action-plan'],budr:['exec-summary','budr','action-plan'],
    diagram:['architecture','inventory'],full:modules};
  for(const [preset,included] of Object.entries(presets)){
    await page.locator('#rptPresets [data-preset="'+preset+'"]').click();
    const expectedSections=[...included].sort();
    await expectControlOutcome('reports/button[data-preset='+preset+']','The preset shows its exact report sections.',async()=>{
      await expect.poll(contents,{timeout:20000,message:preset}).toEqual(expectedSections);
    });
  }
  for(const id of modules){
    const checkbox=page.locator('#rpt-section-'+id);
    for(const wasIncluded of [true,false]){
      await checkbox.setChecked(!wasIncluded);
      await expectControlOutcome('#rpt-section-'+id,'The switch removes or restores that specific section in the preview.',async()=>{
        const expected=modules.filter(name=>!wasIncluded||name!==id).sort();
        await expect.poll(contents,{timeout:20000,message:id}).toEqual(expected);
        await expect(preview.locator('.rpt-toc a[href="#s-'+id+'"]'),id).toHaveCount(wasIncluded?0:1);
      });
    }
  }
});

test('preview and downloaded console links open the exact URL for the resource',async({page,context})=>{
  const id='i-report-fixture',region='us-west-2';
  const data={_rptFormat:'awsmapper-report',enabledModules:['inventory'],inventoryData:[
    {type:'EC2',id,name:'Report link fixture',account:'111111111111',region}]};
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));await page.goto(BASE);
  await page.locator('#importReportInput').setInputFiles({name:'resource.html',mimeType:'text/html',
    buffer:Buffer.from('<script type="application/json" id="rpt-embedded-data">'+JSON.stringify(data)+'</script>')});
  const expectedUrl='https://us-west-2.console.aws.amazon.com/ec2/home?region=us-west-2#InstanceDetails:instanceId='+id;
  await context.route('https://**/*',r=>r.fulfill({body:'Offline AWS console target'}));
  const file=await downloadFrom(page,'#rptExportHTML'),report=await context.newPage(),url=new URL('/mapper-export-test.html',BASE).href;
  await report.route(url,r=>r.fulfill({body:file,contentType:'text/html'}));await report.goto(url);
  for(const target of [page,report]){
    const link=target.locator('#s-inventory').getByRole('link',{name:id,exact:true});
    await expect(link).toHaveAttribute('href',expectedUrl);
    if(page.archived)await require('./rc/exe-inputs.cjs').verifyLink(target,link,expectedUrl);
  else{
      const [popup]=await Promise.all([target.waitForEvent('popup'),link.click()]);
      await expect(popup).toHaveURL(expectedUrl);await popup.close();
  }
  }
});
