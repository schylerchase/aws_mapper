const {expect}=require('@playwright/test');
const {openDashboard}=require('../dashboard-workflow-helpers');

async function answerWindowsDialog({main,handle},accept){
  const execute=require('node:util').promisify(require('node:child_process').execFile);
  const script=require('node:path').resolve(__dirname,'../rc/confirm-firewall.ps1');
  const launcher=await main.evaluate(()=>process.ppid);
  const env={...process.env,MAPPER_LAUNCHER:String(launcher),MAPPER_CHILD_PID:String(main.pid),
    MAPPER_WINDOW:handle,MAPPER_BINARY:main.binary,MAPPER_ANSWER:accept?'accept':'cancel'};
  const {stdout}=await execute('powershell.exe',['-NoProfile','-NonInteractive','-File',script],
    {env,windowsHide:true,timeout:18000});
  expect(stdout.trim()).toBe('Mapper enabled');
  expect(await main.evaluate(()=>globalThis.mapperTest.win.isEnabled())).toBe(true);
}

async function answerFirewallReset(page,accept){
  const answer=page.waitForEvent('dialog').then(async dialog=>{
    const prompt={type:dialog.type(),message:dialog.message()};
    if(accept)await dialog.accept();
    else await dialog.dismiss();
    return prompt;
  });
  const [prompt]=await Promise.all([answer,page.locator('#fwDashResetAll').click()]);
  expect(prompt).toEqual({type:'confirm',message:'Reset all 1 firewall edits?'});
  if(page.archived)await answerWindowsDialog(page.archived,accept);
}

async function checkFirewallEdits(page){
  await page.addInitScript(()=>{
    const clipboard={writeText:async text=>{window.lastSyntheticCopy=text}};
    Object.defineProperty(navigator,'clipboard',{value:clipboard,configurable:true});
  });
  await openDashboard(page,'firewall');
  const body=page.locator('#udashBody');
  await page.locator('#fwDashGroup').selectOption('none');
  const allRows=body.locator('tr[data-fw-idx]'), openConsole=allRows.locator('[data-fw-action=open]');
  const baseline=await openConsole.evaluateAll(links=>links.map(l=>l.dataset.fwId).sort());
  const findingIds=await allRows.filter({has:page.locator('.sev-badge')}).locator('[data-fw-action=open]').evaluateAll(links=>links.map(l=>l.dataset.fwId).sort());
  for (const key of ['findings','open']){
    const expectedFirewallIds=key==='findings'?findingIds:baseline;
    const card=body.locator('.fw-summary-card[data-card="'+key+'"]');
    await card.click();await expect(card).toHaveAttribute('aria-pressed','true');
    if(key==='findings'){
      expect(await openConsole.evaluateAll(links=>links.map(l=>l.dataset.fwId).sort())).toEqual(expectedFirewallIds);
    }else{
      const matches=Number(await card.locator('.fw-card-count').innerText());
      expect(matches).toBeGreaterThan(0);await expect(allRows).toHaveCount(matches);
    }
    await body.locator('.fw-summary-card:not([data-card])').click();
    await expect(card).toHaveAttribute('aria-pressed','false');
    expect(await openConsole.evaluateAll(links=>links.map(l=>l.dataset.fwId).sort())).toEqual(baseline);
  }
  await page.locator('#fwDashPills button[data-type=route]').click();
  const routeLink=body.locator('[data-fw-action=open]').first(),selectedTableName=await routeLink.innerText();
  await routeLink.click();
  const editor=page.locator('#fwFullPanel.open');
  await expect(editor).toContainText(selectedTableName);
  await editor.locator('[data-fw-action=add-rt]').click();
  await editor.locator('[data-field=dest]').fill('192.0.2.0/24');
  const target=editor.locator('[data-field=target]');
  const option=await target.locator('option').evaluateAll(nodes=>nodes.map(n=>n.value).find(v=>/^(igw|nat|vpce|tgw|pcx)-/.test(v)));
  expect(option).toBeTruthy();await target.selectOption(option);
  await editor.locator('[data-fw-action=save-rt]').click();
  await expect(editor.locator('.fw-route-row').filter({hasText:'192.0.2.0/24'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await page.locator('#fwDashExportAll').click();
  await expect.poll(()=>page.evaluate(()=>window.lastSyntheticCopy)).toContain('192.0.2.0/24');
  await answerFirewallReset(page,false);
  await expect(page.locator('#udashFooter')).toContainText('1 edit pending');
  await answerFirewallReset(page,true);
  await expect(page.locator('#udashFooter')).toContainText('No pending edits');
}

module.exports={checkFirewallEdits};
