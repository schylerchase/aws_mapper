const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');
const {sample,openSample,vpc,jsonDownload}=require('./map-workflow-fixture.cjs');

for(const restore of [false,true]){
  test('recovery banner '+(restore?'restores':'dismisses')+' a synthetic saved session',async({page})=>{
    const data=sample('Recovery example');
    const snapshot=Object.fromEntries(Object.entries(data.textareas).map(([key,value])=>[key,JSON.stringify(value)]));
    await page.addInitScript(snapshot=>{
      localStorage.setItem('aws_mapper_onboarded','1');
      sessionStorage.setItem('aws_mapper_session',JSON.stringify({...snapshot,_accountLabel:'Recovery account',_layout:'grid',_ts:Date.now()}));
    },snapshot);
    await page.goto(BASE);await expect(page.locator('#restoreBanner')).toBeVisible();
    await expect(page.locator('#sidebarToggle')).toHaveAttribute('aria-expanded','true');
    await page.locator(restore?'#restoreYes':'#restoreNo').click();await expect(page.locator('#restoreBanner')).toBeHidden();
    if(restore){
      await expect(page.locator('.vpc-group')).toContainText('Recovery example');
      await expect(page.locator('#sidebarToggle')).toHaveAttribute('aria-expanded','false');
      await page.getByRole('button',{name:'Expand sidebar',exact:true}).click();
      await expect(page.locator('#accountLabel')).toHaveValue('Recovery account');
    }else{
      await expect(page.locator('#landingDash')).toBeVisible();
      await expect(page.locator('.vpc-group')).toHaveCount(0);
      await expect(page.locator('#sidebarToggle')).toHaveAttribute('aria-expanded','true');
    }
  });
}

test('recovery keeps input controls open when the saved VPC data cannot be rendered',async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('aws_mapper_onboarded','1');
    sessionStorage.setItem('aws_mapper_session',JSON.stringify({in_vpcs:'invalid JSON',_ts:Date.now()}));
  });
  await page.goto(BASE);
  await page.getByRole('button',{name:'Restore',exact:true}).click();
  await expect(page.locator('#restoreBanner')).toBeHidden();
  await expect(page.locator('#loadingOverlay')).toBeHidden();
  await expect(page.locator('#mapSvg .map-root')).toHaveCount(0);
  await expect(page.locator('#sidebarToggle')).toHaveAttribute('aria-expanded','true');
});

// Covers: src/app-core.js
test('choose a different hub, collapse detail and save the visible settings',async({page})=>{
  const data=sample('Original hub');
  data.textareas.in_vpcs.Vpcs.push({VpcId:'vpc-workflow-green',CidrBlock:'10.45.0.0/16',Tags:[{Key:'Name',Value:'Green network'}]});
  data.textareas.in_subnets.Subnets.push({VpcId:'vpc-workflow-green',SubnetId:'subnet-workflow-green',AvailabilityZone:'us-east-1a',CidrBlock:'10.45.1.0/24'});
  await openSample(page,data);
  await page.locator('#btnExpand').click();await expect(page.locator('#mapSvg .res-node').first()).toBeVisible();
  await page.locator('#btnCollapse').click();await expect(page.locator('#mapSvg .res-node')).toHaveCount(0);
  await page.locator('#zoomLayoutSel [data-layout=landingzone]').click();
  const original=page.locator('.vpc-group[data-vpc-id="'+vpc+'"]');
  const green=page.locator('.vpc-group[data-vpc-id=vpc-workflow-green]');
  const hubName=page.locator('#zoomHubVpc');
  await expect(page.locator('#loadingOverlay')).toBeHidden();
  await expect(original).toContainText('HUB');
  await expect(green).not.toContainText('HUB');
  await hubName.fill('Green network');await hubName.press('Tab');
  await expect(page.locator('#hubVpcName')).toHaveValue('Green network');
  await expect(green).toContainText('HUB');
  await expect(original).not.toContainText('HUB');
  await hubName.clear();await hubName.press('Enter');
  await expect(original).toContainText('HUB');
  await expect(green).not.toContainText('HUB');
  await hubName.fill('Green network');await hubName.press('Enter');
  await expect(green).toContainText('HUB');
  await expect(original).not.toContainText('HUB');
  if(await page.locator('#sidebarToggle').getAttribute('aria-expanded')==='false')await page.locator('#sidebarToggle').click();
  await page.locator('#accountLabel').fill('Hub fixture');
  const saved=await jsonDownload(page,()=>page.locator('#saveProjectBtn').click());
  expect(saved.hubVpcName).toBe('Green network');expect(saved.accountLabel).toBe('Hub fixture');
});

test('spotlight dependency rows reflect the fixture and highlight its actual resource',async({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write']);
  await openSample(page);
  await page.locator('#btnExpand').click();const instance=page.locator('.res-node[data-id="i-map-fixture"]');
  await instance.dispatchEvent('click');
  const spotlight=page.locator('#spotlightCard');await expect(spotlight).toContainText('Example compute');
  await spotlight.locator('[data-spotlight-copy]').click();expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe('i-map-fixture');
  await spotlight.getByRole('button',{name:'Dependencies'}).click();
  const overlay=page.locator('#depOverlay');await expect(overlay).toBeVisible();
  await expect(overlay.locator('li')).toContainText(['sg-map-fixture']);
  await overlay.locator('#depCloseBtn').click();await expect(overlay).toBeHidden();
  await instance.dispatchEvent('click');await spotlight.getByRole('button',{name:'Dependencies'}).click();
  await overlay.locator('#depBlastBtn').click();
  await expect(overlay).toBeHidden();await expect(instance).toHaveClass(/blast-glow-hard/);
  await page.keyboard.press('b');await expect(instance).not.toHaveClass(/blast-glow-hard/);
  await instance.dispatchEvent('click');await spotlight.getByRole('button',{name:'Full Details'}).click();
  await expect(page.locator('#dpTitle')).toContainText('Example compute');
  await expect(page.locator('#dpTitle').getByRole('button',{name:'Back',exact:true})).toBeVisible();
  await page.locator('#dpSizeDown').click();await page.locator('#dpSizeReset').click();
  await page.locator('#dpClose').click();await instance.dispatchEvent('click');
  await spotlight.locator('[data-spotlight-rid="subnet-workflow-source"]').click();
  await expect(spotlight.locator('.sl-id')).toHaveText('subnet-workflow-source');
  await expect(spotlight.locator('.spotlight-kv')).toContainText('10.12.1.0/24');
  await spotlight.locator('[data-spotlight-close]').click();await expect(spotlight).toBeHidden();
});

