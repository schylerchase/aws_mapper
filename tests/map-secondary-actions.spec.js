const {test,expect}=require('./support/browser-test');
const {BASE,loadDemo}=require('./helpers');
const {sample,openSample,subnet,target,upload,more,expectMapHighlight,vpc}=require('./map-workflow-fixture.cjs');

test('first-run guide advances all steps, and replay can be skipped',async({page})=>{
  await page.goto(BASE);
  if(page.archived){
    await expect(page.locator('#onboardOverlay')).toBeHidden();
    await page.locator('#landingDemo').click();
    await page.locator('#helpBtn').click({button:'right'});
  }
  const guide=page.locator('#onboardTooltip');
  for(let step=1;step<=4;step++){
    await expect(guide.locator('.onboard-step')).toHaveText(step+' / 4');
    await guide.locator('#onboardNext').click();
  }
  await expect(guide).toBeHidden();
  if(!page.archived)await page.locator('#landingDemo').click();
  await expect(page.locator('.vpc-group').first()).toBeVisible();
  await page.locator('#helpBtn').click({button:'right'});
  await expect(guide.locator('.onboard-step')).toHaveText('1 / 4');
  await guide.locator('#onboardSkip').click();await expect(guide).toBeHidden();
  expect(await page.evaluate(()=>localStorage.getItem('aws_mapper_onboarded'))).toBe('1');
});

test('a saved snapshot can be compared from History, switched from the picker, and replaced by file',async({page})=>{
  await openSample(page);await more(page,'History');await page.locator('#snapBtn').click();
  await page.locator('#timelineDots .timeline-dot').first().click({button:'right'});
  const dash=page.locator('#diffDash.open');
  await expect(dash).toBeVisible();await expect(dash.locator('#diffDashMeta')).toContainText('+0 added');
  await dash.locator('#diffSnapPicker').selectOption('0');await expect(dash.locator('#diffDashMeta')).toContainText('~0 modified');
  const base=sample('Baseline version');base.textareas.in_subnets.Subnets.pop();
  const chooser=page.waitForEvent('filechooser');
  await dash.locator('#diffDashFileBtn').click();await (await chooser).setFiles(upload('before.awsmap',base));
  await expect(dash.locator('#diffDashMeta')).toContainText('+1 added');
  const changed=dash.locator('tr[data-dd-cat=modified]').first();
  await changed.locator('[data-dd-toggle]').click();await expect(dash.locator('.dd-expand-row:visible').first()).toContainText('Name');
  await changed.locator('[data-dd-jump]').click();await expect(dash).toBeHidden();
  await test.step('Jump centers the modified VPC',()=>expectMapHighlight(page,vpc));
  await page.locator('#diffShowSummary').click();await dash.locator('#diffSnapPicker').selectOption('0');
  await expect(dash.locator('#diffDashMeta')).toContainText('+0 added  -0 removed  ~0 modified');
  await expect(dash.locator('tr[data-dd-cat=added],tr[data-dd-cat=modified]')).toHaveCount(0);
  await page.locator('#diffDashClose').click();
  await page.locator('#diffExitBtn').click();await expect(page.locator('#diffBanner')).toBeHidden();
});

test('map context menu, detail Trace and waypoint controls preserve source and target',async({page})=>{
  const project=sample(), middle='subnet-workflow-middle', fourth='subnet-workflow-fourth';
  for(const [i,id] of [middle,fourth].entries())project.textareas.in_subnets.Subnets.push({VpcId:'vpc-map-workflow',SubnetId:id,AvailabilityZone:'us-east-1a',CidrBlock:'10.12.'+(i+5)+'.0/24'});
  await openSample(page,project);
  const node=id=>page.locator('.subnet-node[data-subnet-id="'+id+'"]');
  await node(subnet).dispatchEvent('click');
  await page.locator('#dpTraceFrom').click();await expect(page.locator('#flowLabel')).toContainText(/target/i);
  await expect(page.locator('#flowSrcName')).toHaveText('Example subnet 0');
  await page.locator('#flowSrcName').click();await expect(page.locator('#flowLabel')).toContainText('Click a source resource');
  await node(subnet).dispatchEvent('click');
  await node(target).dispatchEvent('click');await expect(page.locator('#flowStatus')).toHaveText(/ALLOWED|BLOCKED/);
  await page.locator('.flow-port-btn[data-qp-port="80"]').click();await expect(page.locator('#dpSub')).toContainText('TCP/80');
  await page.locator('#flowAddWpBtn2').click();await expect(page.locator('#flowLabel')).toContainText('waypoint');
  await node(middle).dispatchEvent('click');
  const legs=page.locator('#dpBody .flow-leg');await expect(legs).toHaveCount(2);
  const leg=legs.first(),header=leg.locator('.flow-leg-hdr');
  await header.click();await expect(legs.last().locator('.leg-port-inp')).toBeHidden();
  await expect(leg.locator('.leg-port-inp')).toBeVisible();
  await leg.locator('.leg-proto-sel').selectOption('udp');await leg.locator('.leg-port-inp').fill('53');
  await leg.locator('.leg-retrace-btn').click();await expect(leg).toContainText(/udp.?53/i);
  await page.locator('#mhAddWpBtn').click();await node(fourth).dispatchEvent('click');await expect(legs).toHaveCount(3);
  await page.locator('#dpBody .wp-remove').last().click();await expect(legs).toHaveCount(2);
  await expect(page.locator('.flow-wp-chip').filter({hasText:fourth})).toHaveCount(0);
  await page.locator('#mhClearBtn').click();await expect(page.locator('#dpTitle')).toHaveText('Traffic Flow Trace');
  await expect(legs).toHaveCount(0);
  await page.locator('#flowExitBtn').click();
  for(const action of ['trace-from','trace-to','analyze']){
    await node(subnet).locator('rect').first().click({button:'right',position:{x:10,y:8}});
    await page.locator('#flowContextMenu [data-ctx-action="'+action+'"]').click();
    if(action==='analyze'){
      await expect(page.locator('#flowAnalysisBanner')).toBeVisible();await page.locator('#faExitBtn').click();
    }else{
      await node(target).dispatchEvent('click');await expect(page.locator('#flowStatus')).toHaveText(/ALLOWED|BLOCKED/);
      await page.locator('#flowExitBtn').click();
    }
  }
});

test('inline route edit Undo, reset and CLI use the same resource as the full editor',async({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write']);await openSample(page);
  await page.locator('.subnet-node[data-subnet-id="'+subnet+'"]').dispatchEvent('click');
  let section=page.locator('#dpBody .dp-section').filter({has:page.locator('[data-fw-action=add-rt]')});
  for(const action of ['undo','reset']){
    await section.locator('[data-fw-action=add-rt]').click();
    await section.locator('[data-field=dest]').fill('192.0.2.0/24');await section.locator('[data-field=target]').selectOption('igw-map-fixture');
    await section.locator('[data-fw-action=save-rt]').click();
    const row=section.locator('.fw-route-row').filter({hasText:'192.0.2.0/24'});await expect(row).toHaveCount(1);
    await expect(row).toContainText('igw-map-fixture');
    await section.locator('[data-fw-action=export-cli]').click();await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toContain('192.0.2.0/24');
    await section.locator('[data-fw-action='+action+']').click();await expect(row).toHaveCount(0);
  }
});

