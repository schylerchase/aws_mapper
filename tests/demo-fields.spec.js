const {expectControlOutcome}=require('./support/control-outcome-step.cjs');
const {test,expect}=require('./support/browser-test');
const fs=require('node:fs/promises');
const {BASE}=require('./helpers');
const {checkDemoTransitions,checkProjectLayouts}=require('./support/live-workspace.cjs');

async function start(page) {
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
}

async function downloadProject(page){
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#saveProjectBtn').click()]);
  const path=await download.path();
  return {path,project:JSON.parse(await fs.readFile(path,'utf8'))};
}

function stripMapperMetadata(value){
  return JSON.parse(JSON.stringify(value,(key,entry)=>key.startsWith('_')?undefined:entry));
}

function expectedInputs(contexts){
  return Object.keys(contexts[0].textareas).sort();
}

async function assertAllInputs(page, ids){
  expect(await page.locator('textarea.ji').evaluateAll(fields=>fields.map(f=>f.id).sort())).toEqual(ids);
  await expect.poll(()=>page.locator('textarea.ji.valid').count()).toBe(ids.length);
}

// Covers: src/app-core.js
test('every sidebar collection accepts its generated JSON and survives save and reload',async({page})=>{
  test.setTimeout(90000);
  await start(page);
  const contexts=await page.evaluate(()=>window.AppModules.generateDemoContexts()), source=contexts[0].textareas, ids=expectedInputs(contexts);
  if(page.archived)await require('./rc/exe-inputs.cjs').openSidebar(page);
  else await page.locator('#ctaPasteJson').click();
  const collapsed=page.locator('#dataSidebar .sec-hdr.collapsed');
  while(await collapsed.count())await collapsed.first().click();
  expect(await page.locator('textarea.ji').count()).toBe(ids.length);
  expect(await page.locator('textarea.ji').evaluateAll(fields=>fields.filter(f=>f.spellcheck).map(f=>f.id))).toEqual([]);
  for(const id of ids)await page.locator('#'+id).fill('{');
  await expect(page.locator('textarea.ji.invalid')).toHaveCount(ids.length);
  for(const id of ids)await page.locator('#'+id).fill('');
  await expect(page.locator('textarea.ji.invalid, textarea.ji.valid')).toHaveCount(0);
  for(const id of ids)await page.locator('#'+id).fill(JSON.stringify(source[id]));
  await assertAllInputs(page,ids);
  await page.locator('#renderBtn').click();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(source.in_vpcs.Vpcs.length);
  if(process.env.AWS_MAPPER_LIVE_WORKSPACE==='1')await checkProjectLayouts(page,{textareas:source});
  const {path,project}=await downloadProject(page);
  expect(stripMapperMetadata(project.textareas)).toEqual(source);
  await page.reload();
  await page.locator('#loadProjectInput').setInputFiles(path);
  await assertAllInputs(page,ids);
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(source.in_vpcs.Vpcs.length);
  for(const id of ids)await expectControlOutcome('#'+id,'The reopened project contains this collection’s exact synthetic response',async()=>{
    expect(stripMapperMetadata(JSON.parse(await page.locator('#'+id).inputValue())),id).toEqual(source[id]);
  });
});

test('Explore Demo saves and reopens every collection under its owning account and region',async({page})=>{
  test.setTimeout(90000);
  await start(page);
  const {contexts,expected}=await page.evaluate(()=>{const contexts=window.AppModules.generateDemoContexts();return {contexts,expected:window.AppModules.generateDemo(contexts)}});
  const ids=expectedInputs(contexts);
  await page.getByRole('button',{name:'Explore Demo',exact:true}).click();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(expected.vpcs.Vpcs.length);
  if(process.env.AWS_MAPPER_LIVE_WORKSPACE==='1')await checkDemoTransitions(page);
  await assertAllInputs(page,ids);
  await expect.poll(async()=>JSON.parse(await page.locator('#in_cf').inputValue()).DistributionList.Items.length).toBe(expected.cf.DistributionList.Items.length);
  const {path,project}=await downloadProject(page);
  checkScopes(project);
  await page.reload();
  await page.locator('#loadProjectInput').setInputFiles(path);
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(expected.vpcs.Vpcs.length);
  await assertAllInputs(page,ids);
  const reopened=await downloadProject(page);
  checkScopes(reopened.project);

  function checkScopes(saved){
    expect(saved.accounts).toHaveLength(contexts.length);
    for(const [key,payload] of Object.entries(expected)) {
      expect(stripMapperMetadata(saved.textareas['in_'+key]),'merged '+key).toEqual(payload);
    }
    for(const ctx of contexts){
      const account=saved.accounts.find(a=>a.id===ctx.accountId);
      expect(account?.folderRegion,ctx.accountLabel).toBe(ctx.folderRegion);
      expect(Object.keys(account.textareas).sort()).toEqual(ids);
      // Buckets have no embedded account number. A saved alias must never replace their owner ID.
      const buckets=account.textareas.in_s3.Buckets;
      expect(buckets.every(bucket=>bucket._accountId===ctx.accountId)).toBe(true);
      for(const id of ids){
        const raw=account.textareas[id];
        expect(stripMapperMetadata(typeof raw==='string'?JSON.parse(raw):raw),ctx.accountId+' '+id).toEqual(ctx.textareas[id]);
      }
    }
  }
});

