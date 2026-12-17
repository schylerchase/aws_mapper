const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');
const {openSample,subnet}=require('./map-workflow-fixture.cjs');

test('create the first VPC from the empty design state and cancel a second draft',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));await page.goto(BASE);
  const design=page.archived
    ? page.locator('#landingDash').getByRole('button',{name:'Design',exact:true})
    : page.locator('#designToggle');
  await expect(design).toBeVisible();
  await design.click();
  await expect(page.locator('#emptyDesignBtn')).toBeVisible();
  await page.locator('#emptyDesignBtn').click();await page.locator('#df_vpcname').fill('First synthetic map');
  await page.locator('#df_vpccidr').fill('10.81.0.0/16');await page.locator('#df_ok').click();
  await expect(page.locator('#mapSvg .vpc-group')).toContainText('First synthetic map');
  await page.locator('#statsBar [data-type=VPCs]').click();await page.locator('.design-toolbar button').filter({hasText:/^\+ VPC$/}).click();
  await page.locator('.design-form').getByRole('button',{name:'Cancel'}).click();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
});

for(const kind of ['sg','nacl']){
  test('inline '+kind+' creates, edits and deletes one rule in the selected group',async({page})=>{
    await openSample(page);await page.locator('.subnet-node[data-subnet-id="'+subnet+'"]').dispatchEvent('click');
    const dp=page.locator('#dpBody');const expand=()=>page.locator('#dpExpandAll').click();
    await expand();
    await dp.locator('[data-fw-action="add-'+kind+'"][data-direction=ingress]').first().click();
    const form=dp.locator('[data-fw-form]'),specific=kind==='sg'?'source':'cidr';
    if(kind==='nacl'){await form.locator('[data-field=ruleNum]').fill('185');await form.locator('[data-field=action]').selectOption('deny')}
    await form.locator('[data-field=protocol]').selectOption(kind==='sg'?'udp':'17');
    await form.locator('[data-field=portFrom]').fill('53');await form.locator('[data-field=portTo]').fill('53');
    await form.locator('[data-field='+specific+']').fill('192.0.2.0/24');
    await form.locator('[data-fw-action="save-'+kind+'"]').click();await expand();
    const selector=ip=>dp.locator('.fw-edit-row').filter({hasText:ip});
    const row=selector('192.0.2.0/24');
    await expect(row).toHaveCount(1);
    await row.locator('[data-fw-action="edit-'+kind+'"]').click();
    const savedFields={[specific]:'192.0.2.0/24',protocol:kind==='sg'?'udp':'17',portFrom:'53',portTo:'53'};
    if(kind==='nacl')Object.assign(savedFields,{ruleNum:'185',action:'deny'});
    for(const [field,value] of Object.entries(savedFields))await expect(form.locator('[data-field='+field+']')).toHaveValue(value);
    await form.locator('[data-field='+specific+']').fill('198.51.100.0/24');
    await form.locator('[data-fw-action="save-'+kind+'"]').click();await expand();
    const changed=selector('198.51.100.0/24');
    await expect(changed).toHaveCount(1);
    await expect(row).toHaveCount(0);
    await changed.locator('[data-fw-action="delete-'+kind+'"]').click();await expand();
    await expect(changed).toHaveCount(0);
  });
}

test('inline route deletion and active-trace full-editor retrace use the active route context',async({page})=>{
  await openSample(page);
  const node=page.locator('.subnet-node[data-subnet-id="'+subnet+'"]');
  await page.locator('#flowBtn').click();await node.dispatchEvent('click');
  await page.locator('.subnet-node[data-subnet-id=subnet-workflow-target]').dispatchEvent('click');
  await expect(page.locator('#flowStatus')).toHaveText(/ALLOWED|BLOCKED/);
  await node.dispatchEvent('click');
  const route=page.locator('#dpBody .fw-route-row').filter({hasText:'0.0.0.0/0'});
  await expect(route).toHaveCount(1);
  await route.locator('[data-fw-action=delete-rt]').click();await expect(route).toHaveCount(0);
  await page.locator('#dpBody [data-fw-action=full-editor][data-rt-id]').click();
  const full=page.locator('#fwFullPanel.open');
  await expect(page.locator('#dpTitle')).not.toHaveText('Traffic Flow Trace');
  await full.locator('#fwFpRetrace').click();await expect(page.locator('#dpTitle')).toHaveText('Traffic Flow Trace');
  await expect(page.locator('#flowLabel')).toContainText('Example subnet 1');
  await full.locator('#fwFpClose').click();await page.locator('#flowExitBtn').click();
});

