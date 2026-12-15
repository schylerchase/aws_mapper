const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');
const {cases}=require('./support/map-topology-truth.cjs');
const {browserSave}=require('./support/rule-report-checks.cjs');
const {verifyMapImages}=require('./support/map-image-checks.cjs');

test.use({reducedMotion:'reduce'});
for(const fixture of cases)for(const layout of ['grid','landingzone','executive']){
  test('PNG and report show the same mapped resources and connections: '+fixture.name+' '+layout,async({page})=>{
    await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
    await page.goto(BASE);
    await page.locator('#loadProjectInput').setInputFiles({name:'known-network.awsmap',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(fixture.project))});
    await expect(page.locator('#mapSvg .vpc-group').first()).toBeAttached();
    if(layout==='executive' && fixture===cases[0]){
      for(let i=0;i<3;i++)await page.keyboard.press('Control+=');
      await expect(page.locator('#gTxtVal')).toHaveText('145%');
    }
    await verifyMapImages(page,fixture,layout,selector=>browserSave(page,selector));
  });
}
