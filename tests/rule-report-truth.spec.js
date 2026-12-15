const {test,expect}=require('./support/browser-test');
const {BASE,openDashTab}=require('./helpers');
const {cases,project,verifyRuleCase,browserSave,readScreen,compareRows}=require('./support/rule-report-checks.cjs');

for(const fixture of cases){
  test('rule results agree across the app and downloaded reports: '+fixture.name,async({page})=>{
    test.setTimeout(120000);
    await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
    await page.goto(BASE);
    await page.locator('#loadProjectInput').setInputFiles({name:'rule-inventory.awsmap',mimeType:'application/json',buffer:project(fixture)});
    await expect(page.locator('#mapSvg .vpc-group').first()).toBeAttached();
    const {html,rows}=await verifyRuleCase(page,fixture,selector=>browserSave(page,selector));
    await page.locator('#importReportInput').setInputFiles({name:'rule-report.html',mimeType:'text/html',buffer:html});
    await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(0);
    await openDashTab(page,'compliance');
    await page.locator('#compViewToggle [data-view=rules]').click();
    compareRows(rows,await readScreen(page),fixture.name+' saved report');
  });
}
