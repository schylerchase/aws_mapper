const {test,expect}=require('./support/browser-test');
const {openDashboard,downloadFrom,checkSortHeaders}=require('./dashboard-workflow-helpers');
const {BASE,openDashTab}=require('./helpers');
const {openSample}=require('./map-workflow-fixture.cjs');

async function importRules(page,rules) {
  const chooserPromise=page.waitForEvent('filechooser');
  await page.locator('#govRulesImport').click();
  const chooser=await chooserPromise;
  await chooser.setFiles({name:'synthetic-rules.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(rules))});
}

test('classification pagination, overrides and filtered exports agree with the selected resource',async({page})=>{
  await openDashboard(page,'classification');
  await page.locator('#govPerPage').selectOption('25');
  const links=page.locator('#udashBody .gov-res-link');
  await expect(links).toHaveCount(25);
  const id=await links.first().getAttribute('data-rid');
  await page.locator('#govNext').click();
  await expect(links.first()).not.toHaveAttribute('data-rid',id);
  await page.locator('#govPrev').click();
  await expect(links.first()).toHaveAttribute('data-rid',id);
  await checkSortHeaders(page);
  await page.locator('#govSearch').fill('no-synthetic-match-zz');
  await expect(links).toHaveCount(0);
  await page.locator('#govSearch').fill('');
  const selection=page.locator('.gov-override-select').first();
  const key=await selection.getAttribute('data-override-key');
  const tier=(await selection.inputValue())==='critical'?'low':'critical';
  await selection.selectOption(tier);
  await page.locator('#govFilter').selectOption(tier);
  const rows=JSON.parse(await downloadFrom(page,'#govExportJSON'));
  expect(rows.every(r=>r.tier===tier)).toBe(true);
  expect(rows.find(r=>r.overrideKey===key)).toMatchObject({auto:false,tier});
  expect((await downloadFrom(page,'#govExportCSV')).toString()).toContain('"Manual"');
  await page.locator('#govFilter').selectOption('all');
  const mapId=await page.locator('.vpc-group[data-vpc-id]').first().getAttribute('data-vpc-id');
  await page.locator('#govSearch').fill(mapId);
  const selected=links.and(page.locator('[data-rid="'+mapId+'"]'));
  const selectedResourceName=await selected.textContent();
  await selected.click();await expect(page.locator('#dpTitle')).toContainText(selectedResourceName);
  await expect(page.locator('#detailPanel.open [data-copy="'+mapId+'"]')).toBeVisible();
});

test('classification custom rules import, match, edit, enable, export, apply and reset',async({page})=>{
  await openDashboard(page,'classification');
  await page.locator('#govRulesBtn').click();
  const rule={pattern:'production',tier:'high',scope:'name',weight:111,enabled:true};
  await importRules(page,[rule]);
  const rows=page.locator('#govRulesList .gov-rule-row');
  await expect(rows).toHaveCount(1);
  const first=rows.first();
  await first.locator('.pattern').fill('[');
  await expect(first).toHaveClass(/invalid/);
  await first.locator('.pattern').fill('prod');
  await expect(first.locator('.gov-rule-match-ct')).toHaveClass(/has-matches/);
  await first.locator('[data-field=tier]').selectOption('critical');
  await first.locator('[data-field=weight]').fill('321');
  await first.locator('[data-field=scope]').selectOption('any');
  await first.locator('[data-toggle-idx]').click();
  await expect(first).toHaveClass(/disabled/);
  expect(JSON.parse(await downloadFrom(page,'#govRulesExport'))[0]).toMatchObject({enabled:false});
  await first.locator('[data-toggle-idx]').click();
  const header=page.locator('[data-toggle-scope=any]');
  const groupBody=header.locator('..').locator('.gov-rule-group-body');
  await header.click();await expect(groupBody).toBeHidden();
  await header.click();
  await page.locator('[data-add-scope=any]').click();
  await expect(rows).toHaveCount(2);
  await rows.last().locator('[data-del-idx]').click();
  const expected=[{pattern:'prod',tier:'critical',scope:'any',weight:321,enabled:true}];
  expect(JSON.parse(await downloadFrom(page,'#govRulesExport'))).toEqual(expected);
  await page.locator('#govRuleApply').click();
  await page.locator('#govSearch').fill('prod');
  const classified=JSON.parse(await downloadFrom(page,'#govExportJSON'));
  const matching=classified.filter(r=>r.name?.toLowerCase().includes('prod'));
  expect(matching.length).toBeGreaterThan(0);
  expect([...new Set(matching.map(r=>r.tier))]).toEqual(["critical"]); // matched imported rule
  await expect(page.locator('#govRulesList')).toHaveCount(0);
  await page.locator('#govRulesBtn').click();
  expect(JSON.parse(await downloadFrom(page,'#govRulesExport'))).toEqual(expected);
  await page.locator('#govRuleReset').click();
  await expect.poll(()=>rows.count()).toBeGreaterThan(1);
  await page.locator('#govRulesClose').click();
  await expect(page.locator('#govRulesList')).toHaveCount(0);
});

async function addApp(page,name) {
  await page.locator('#appAddBtn').click();
  await expect(page.locator('#appFormName')).toBeFocused();
  await page.locator('#appFormName').fill(name);
  await page.locator('#appFormPattern').fill('prod');
  await page.locator('#appFormType').fill('Synthetic worker');
  await page.locator('#appFormTier').selectOption('critical');
  await page.locator('#appFormSave').click();
}

test('application registry edit, single delete, select-all and bulk delete retain exact scoped exports',async({page})=>{
  const raw={_format:'awsmap',textareas:{in_vpcs:{Vpcs:[{VpcId:'vpc-app-test',OwnerId:'111111111111',CidrBlock:'10.9.0.0/16',
    Tags:[{Key:'Name',Value:'prod-network'},{Key:'Application',Value:'Discovered portal'}]}]},
    in_ec2:{Reservations:[{Instances:[{InstanceId:'i-app-test',VpcId:'vpc-app-test',Tags:[{Key:'Name',Value:'prod-host'},
      {Key:'Application',Value:'Discovered portal'}]}]}]}}};
  await openSample(page,raw);
  await expect(page.locator('.vpc-group')).toHaveCount(1);await openDashTab(page,'appsummary');
  await expect(page.locator('.analysis-name').filter({hasText:'Discovered portal'})).toBeVisible();
  await addApp(page,'Preserved manual record');
  const manualBefore=['Preserved manual record'];
  await page.locator('#appClearAutoBtn').click();
  expect(JSON.parse(await downloadFrom(page,'#appExportJSON')).map(app=>app.name)).toEqual(manualBefore);
  await page.locator('#appAddBtn').click();
  await page.locator('#appFormName').fill('cancel this app');
  await page.locator('#appFormCancel').click();
  await expect(page.locator('#appEditForm')).toHaveCount(0);
  await addApp(page,'QA Payroll');
  await addApp(page,'QA Portal');
  await checkSortHeaders(page);
  await page.locator('#appSearch').fill('QA Payroll');
  const row=page.locator('tr[data-app-idx]').first();
  await row.locator('.app-edit-btn').click();
  await page.locator('#appFormName').fill('QA Payroll revised');
  await page.locator('#appFormTier').selectOption('medium');
  await page.locator('#appFormSave').click();
  const records=JSON.parse(await downloadFrom(page,'#appExportJSON'));
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({name:'QA Payroll revised',type:'Synthetic worker',tier:'medium'});
  expect(records[0].count).toBeGreaterThan(0);
  expect((await downloadFrom(page,'#appExportCSV')).toString()).toContain('"QA Payroll revised"');
  await row.locator('.app-del-btn').click();
  await expect(page.locator('.analysis-empty')).toContainText('No matching applications');
  await page.locator('#appSearch').fill('QA Portal');
  await page.locator('.app-sel-cb').first().check();
  await expect(page.locator('#appDelSelBtn')).toContainText('(1)');
  await page.locator('.app-sel-cb').first().uncheck();
  await page.locator('#appSelAll').check();
  await page.locator('#appDelSelBtn').click();
  expect(JSON.parse(await downloadFrom(page,'#appExportJSON'))).toEqual([]);
});

test('IAM filters, paging, sorting, identity expansion and exported principals agree',async({page})=>{
  await openDashboard(page,'iam');
  const rows=page.locator('tr[data-iam-row]');
  await page.locator('#govPerPage').selectOption('25');
  await expect(rows).toHaveCount(25);
  const name=await rows.first().locator('button').innerText();
  await page.locator('#govNext').click();
  await expect(rows.first().locator('button')).not.toHaveText(name);
  await page.locator('#govPrev').click();
  await expect(rows.first().locator('button')).toHaveText(name);
  await page.locator('#govPerPage').selectOption('0');
  await checkSortHeaders(page);
  for(const filter of ['roles','users','admin','findings']){
    await page.locator('#govFilter').selectOption(filter);
    const exported=JSON.parse(await downloadFrom(page,'#govExportJSON'));
    const matches={roles:r=>r.type.toLowerCase()==='role',users:r=>r.type.toLowerCase()==='user',admin:r=>r.isAdmin,findings:r=>r.findingCount>0};
    expect(exported.every(matches[filter])).toBe(true);
    await expect(rows).toHaveCount(exported.length);
  }
  await page.locator('#govFilter').selectOption('all');
  await page.locator('#govSearch').fill(name);
  await rows.first().locator('button').click();
  const identity=JSON.parse(await downloadFrom(page,'#govExportJSON'))[0];
  await expect(page.locator('.gov-iam-expand.open')).toContainText(identity.arn);
  expect((await downloadFrom(page,'#govExportCSV')).toString()).toContain(identity.arn);
});

test('tag suggestions update their group rule, and dragging its handle reorders exported rules',async({page})=>{
  await openDashboard(page,'classification');
  await page.locator('#govRulesBtn').click();
  const chosen=await page.locator('.gov-tag-chip').first().getAttribute('data-tag-key');
  const scope='tag:'+chosen;
  const rules=['first-synthetic','second-synthetic'].map((pattern,i)=>({
    pattern,scope,tier:'high',weight:101+i,enabled:true
  }));
  await importRules(page,rules);
  const group=page.locator('.gov-rule-group').filter({has:page.locator('[data-toggle-scope="'+scope+'"]')});
  const rows=group.locator('.gov-rule-row');
  await expect(rows).toHaveCount(2);
  const chip=group.locator('.gov-tag-val-chip').first();
  if(await group.locator('.gov-rule-group-body.collapsed').count()){
    await page.locator('.gov-tag-chip[data-tag-key="'+chosen+'"]').click();
  }
  await expect(group.locator('.gov-rule-group-body')).not.toHaveClass(/collapsed/);
  const picked=await chip.getAttribute('data-val');
  const target=rows.nth(1).locator('.pattern');
  await target.focus();await chip.click();
  await expect(target).not.toHaveValue('second-synthetic');
  expect(new RegExp(await target.inputValue()).test(picked)).toBe(true);
  const second=await target.inputValue();
  await rows.nth(1).locator('.gov-rule-drag').dragTo(rows.first().locator('.gov-rule-drag'));
  const sorted=JSON.parse(await downloadFrom(page,'#govRulesExport'));
  expect(sorted.map(r=>r.pattern)).toEqual([second,'first-synthetic']);
});

