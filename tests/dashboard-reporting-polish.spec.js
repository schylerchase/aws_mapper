const { test, expect } = require('./support/browser-test');
const { loadDemo, openDashTab } = require('./helpers');

test('posture groups keep service names, status, and evidence readable across viewport widths', async ({page}) => {
  await loadDemo(page);
  await openDashTab(page,'posture');
  for (const width of [2508,430]) {
    await page.setViewportSize({width,height:width===430?850:1253});
    const group=page.getByRole('region',{name:'Detection & Monitoring'});
    const cloudTrail=group.locator('.posture-card').filter({hasText:'CloudTrail'});
    await expect(cloudTrail).toBeVisible();
    const geometry=await cloudTrail.evaluate(card=>{
      const header=card.querySelector('.posture-card-hdr');
      const status=header.querySelector('.posture-badge');
      const service=header.querySelector('.posture-service');
      const evidence=card.querySelector('.posture-card-body');
      return {serviceEnd: service.getBoundingClientRect().right, badgeStart: status.getBoundingClientRect().left,
        cardWidth:card.getBoundingClientRect().width, evidenceSize:parseFloat(getComputedStyle(evidence).fontSize)};
    });
    expect(geometry.badgeStart).toBeGreaterThan(geometry.serviceEnd);
    expect(geometry.cardWidth).toBeLessThan(520);
    expect(geometry.evidenceSize).toBeGreaterThanOrEqual(14);
    await expect(page.locator('#udashBody .posture-badge')).toHaveCount(13);
  }
});

test('the report builder exposes named fields, keeps preset focus and toggles named sections', async ({page})=>{
  await page.setViewportSize({width:430,height:850});
  await loadDemo(page);
  await openDashTab(page,'reports');
  await page.getByRole('textbox',{name:'Report title',exact:true}).fill('Synthetic handoff');
  const preset=page.getByRole('button',{name:'Diagram + Inventory',exact:true});
  await preset.click();
  await expect(preset).toBeFocused();
  await expect(preset).toHaveAttribute('aria-pressed','true');
  const inventory=page.getByRole('checkbox',{name:'Resource Inventory',exact:true});
  await inventory.uncheck();
  await expect(preset).toHaveAttribute('aria-pressed','false');
  await page.getByRole('combobox',{name:'Word report style'}).selectOption('technical');
  await expect(page.locator('#rptPreviewContent')).toContainText('Synthetic handoff');
  for(const width of [430,2508]){
    await page.setViewportSize({width,height:width===430?850:1253});
    for(const id of ['rptExportXLSX','rptExportDOCX','rptExportHTML']){
      await page.locator('#'+id).click({trial:true});
    }
  }
});

test('Security Posture uses the selected account scope for its status and evidence', async ({page})=>{
  const ids=['111111111111','222222222222'];
  const accounts=ids.map((id,index)=>({id,label:id,region:'us-east-1',textareas:{
    in_vpcs:{Vpcs:[{OwnerId:id,VpcId:'vpc-duplicate',CidrBlock:'10.'+index+'.0.0/16'}]},
    in_guardduty:{Detectors:index?[]:[{Id:'detector-a',Status:'ENABLED'}]},
    ...(index?{}:{in_flowlogs:{FlowLogs:[{AccountId:id,ResourceId:'vpc-duplicate',FlowLogStatus:'ACTIVE'}]},
      in_secrets:{SecretList:[]}})
  }}));
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(require('./helpers').BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'monitoring.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({_format:'awsmap',_version:'2.0',accounts,multiViewMode:true,textareas:{}}))});
  await expect(page.locator('#mapSvg .vpc-group').first()).toBeVisible();
  await openDashTab(page,'posture');
  const card=name=>page.locator('.posture-card').filter({has:page.getByText(name,{exact:false})});
  for(const [account,guard,flow,secrets] of [[ids[0],'PASS','PASS','N/A'],[ids[1],'FAIL','UNKNOWN','UNKNOWN'],['All','PARTIAL','PARTIAL','PARTIAL']]){
    await page.locator('#udashAcctBar').getByRole('button',{name:account,exact:true}).click();
    await expect(card('GuardDuty').locator('.posture-badge')).toHaveText(guard);
    await expect(card('VPC Flow Logs').locator('.posture-badge')).toHaveText(flow);
    await expect(card('Secrets Manager').locator('.posture-badge')).toHaveText(secrets);
    if(account===ids[0]) await expect(card('VPC Flow Logs')).toContainText('1 of 1 VPCs covered');
    if(account===ids[1]) await expect(card('GuardDuty')).toContainText('No detectors');
  }
});

test('report account selection follows the user when moving between dashboard tabs',async ({page})=>{
  await loadDemo(page);
  await openDashTab(page,'reports');
  const select=page.locator('#rptAccountFilter');
  const selected=await select.locator('option').nth(1).getAttribute('value');
  await select.focus();
  await select.selectOption(selected);
  const active=page.locator('#udashAcctBar [aria-pressed="true"]');
  await expect(active).toHaveAttribute('data-account',selected);
  await expect(select).toBeFocused();
  await page.locator('#udashTabs').getByRole('button',{name:'Security Posture',exact:true}).click();
  await expect(active).toHaveAttribute('data-account',selected);
  await page.locator('#udashTabs').getByRole('button',{name:'Reports',exact:true}).click();
  await expect(page.locator('#rptAccountFilter')).toHaveValue(selected);
  await page.locator('#udashAcctBar').getByRole('button',{name:'All',exact:true}).click();
  await expect(page.locator('#rptAccountFilter')).toHaveValue('all');
});
