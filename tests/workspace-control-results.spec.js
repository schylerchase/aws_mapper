const {test,expect}=require('./support/browser-test');
const {BASE,loadDemo}=require('./helpers');
const {expectControlOutcome}=require('./support/control-outcome-step.cjs');

test('More opens the requested analysis tab and its matching data',async({page})=>{
  await loadDemo(page);
  for(const [id,destination,content] of [['budrBtn','budr','.budr-res'],['govBtn','classification','.gov-table']]){
    await page.locator('#tbOverflowBtn').click();
    await expectControlOutcome('#tbOverflowBtn','More opens a menu containing the requested tool',()=>expect(page.locator('#tbOverflowMenu [data-tb-click="'+id+'"]')).toBeVisible());
    await page.locator('#tbOverflowMenu [data-tb-click="'+id+'"]').click();
    await expectControlOutcome('map/overflow:'+id,'The '+destination+' dashboard opens with its inventory',async()=>{
      await expect(page.locator('#udash')).toHaveAttribute('data-view',destination);
      await expect(page.locator('#udashBody '+content).first()).toBeVisible();
    });
    await page.locator('#udashClose').click();
  }
});

test('the project link opens the intended repository without leaving the map',async({page,context})=>{
  const repository='https://github.com/schylerchase/aws_mapper';
  await context.route(repository,route=>route.fulfill({contentType:'text/html',body:'<title>Project</title>'}));
  await page.goto(BASE);
  if(page.archived)await require('./rc/exe-inputs.cjs').verifyLink(page,page.locator('.landing-footer a'),repository);
  else{
    const popup=page.waitForEvent('popup');
    await page.locator('.landing-footer a').click();
    const opened=await popup;
    await expect(opened).toHaveURL(repository);
  }
  await expect(page.locator('#landingDash')).toBeVisible();
});

test('each sidebar section opens its inputs and collapses them again',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);if(page.archived)await require('./rc/exe-inputs.cjs').openSidebar(page);
  else await page.locator('#ctaPasteJson').click();
  for(const header of await page.locator('#sidebarBody .sec-hdr').all()){
    const first=header.locator('xpath=following-sibling::*[1]').locator('textarea').first();
    const id=await first.getAttribute('id');
    if(await first.isVisible())await header.click();
    await header.click();
    await expectControlOutcome('sidebar/inputs:'+id,'Opening the section displays its collection editor and closing it hides that editor',async()=>{
      await expect(first).toBeVisible();
      await header.click();
      await expect(first).toBeHidden();
    });
  }
});
