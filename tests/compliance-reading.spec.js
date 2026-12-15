const {test, expect} = require('./support/browser-test');
const {BASE} = require('./helpers');

async function openActionPlan(page) {
  const findings = Array.from({length:6}, (_,i) => ({
    control:'QA-'+(i+1), severity:i===0?'CRITICAL':'HIGH', framework:'CIS',
    resource:'fixture-resource',resourceName:'Fictional payments service',effort:'med',
    message:'Evidence '+(i+1)+' for a synthetic policy finding with a detailed description.',
    remediation:'Apply recommendation '+(i+1)+' to the affected resource and verify the result.'
  }));
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const sidebar=page.getByRole('button',{name:'Collapse sidebar'});
  if(await sidebar.isVisible())await sidebar.click();
  const data={_rptFormat:'awsmapper-report',title:'Reading check',findings,enabledModules:['compliance']};
  await page.locator('#importReportInput').setInputFiles({name:'synthetic.html',mimeType:'text/html',
    buffer:Buffer.from('<script id="rpt-embedded-data" type="application/json">'+JSON.stringify(data)+'</script>')});
  await page.locator('#udashTabs').getByRole('button',{name:'Compliance',exact:true}).click();
  await expect(page.locator('.comp-finding-row:visible')).toHaveCount(6);
}

test('expanded action plan keeps findings and recommendations readable on an ultrawide screen and phone',async({page})=>{
  await page.setViewportSize({width:2508,height:1253});
  await openActionPlan(page);
  for(const width of [2508,430]){
    await page.setViewportSize({width,height:width===430?850:1253});
    const row=page.locator('.comp-finding-row:visible').first();
    const message=row.locator('.fr-msg'),remediation=row.locator('.fr-remediation');
    const metrics=await message.evaluate(e=>({width:e.getBoundingClientRect().width, font:parseFloat(getComputedStyle(e).fontSize)}));
    expect(metrics.width).toBeLessThanOrEqual(850);
    expect(metrics.font).toBeGreaterThanOrEqual(15);
    expect(await remediation.evaluate(e=>parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(14);
    await expect.poll(()=>page.locator('#udashBody').evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
    await row.getByRole('button',{name:'Mute',exact:true}).click({trial:true});
  }
});

test('resource disclosures, filters and mute remain operable on the currently displayed finding',async({page})=>{
  await openActionPlan(page);
  const resource=page.getByRole('button',{name:/Fictional payments service/}).first();
  await expect(resource).toHaveAttribute('aria-expanded','true');
  await resource.press('Space');await expect(resource).toHaveAttribute('aria-expanded','false');
  await expect(page.locator('.comp-finding-row:visible')).toHaveCount(0); // collapsed finding rows
  await resource.press('Enter');await expect(resource).toHaveAttribute('aria-expanded','true');
  await page.getByRole('button',{name:/^High \(/}).click();
  await page.locator('#compSearch').fill('Evidence 4');
  await expect(page.locator('.comp-resource-card')).toHaveCount(1);
  await expect(page.locator('.comp-finding-row')).toHaveCount(1);
  const target=page.locator('.comp-finding-row').filter({hasText:'Evidence 4'});
  if(!await target.isVisible())await resource.click();
  await target.getByRole('button',{name:'Mute',exact:true}).click();
  await expect(page.locator('.comp-no-findings')).toBeVisible();
  await page.locator('#compShowMuted').check();
  await page.getByRole('button',{name:'Table',exact:true}).click();
  const tr=page.locator('#compTbody tr').filter({hasText:'Evidence 4'});
  await expect(tr).toHaveClass(/muted/);
  await tr.getByRole('button',{name:'Unmute',exact:true}).click();
  await expect(tr).not.toHaveClass(/muted/);
  await page.getByRole('button',{name:'Action Plan',exact:true}).click();
  await page.getByRole('button',{name:'Table',exact:true}).click();
  await tr.getByRole('button',{name:'Mute',exact:true}).click();
  await expect(tr).toHaveClass(/muted/);
});

test('all dashboard navigation buttons receive pointer hits at ultrawide size',async({page})=>{
  const {loadDemo}=require('./helpers');
  await page.setViewportSize({width:2508,height:1253});
  await loadDemo(page);
  await page.locator('#compDashBtn').click();
  for(const tab of await page.locator('#udashTabs button').all()) {
    await tab.click({trial:true,timeout:2000});
  }
});
