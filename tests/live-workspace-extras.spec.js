const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');
const {expectVisibleVpcs,setWorkspaceLayout}=require('./support/live-workspace.cjs');
const fs=require('node:fs/promises');
const path=require('node:path');

const healthy={id:'911111111111',vpc:'vpc-retained-green',region:'us-east-1',cidr:'10.201.0.0/16'};
const unavailable={id:'922222222222',vpc:'vpc-retained-gold',region:'us-west-2',cidr:'10.202.0.0/16'};
const parameters=Array.from({length:140},(_,i)=>({Name:'/synthetic/setting-'+i,Type:'String',Description:'metadata '.repeat(95)}));
const chip=(page,scope)=>page.locator('#mergeAcctChips .merge-acct-chip').filter({hasText:scope.id});
const session=page=>page.evaluate(()=>sessionStorage.getItem('aws_mapper_session'));

async function importSnapshots(page,root,accounts,failed){
  for(const scope of accounts){
    const dir=path.join(root,scope.id,scope.region);
    const Vpcs=[{VpcId:scope.vpc,OwnerId:scope.id,CidrBlock:scope.cidr}];
    const FlowLogs=[{ResourceId:scope.vpc,AccountId:scope.id,FlowLogStatus:'ACTIVE',DeliverLogsStatus:'SUCCESS'}];
    const log=[{file:'vpcs.json',status:'OK',count:1},{file:'flow-logs.json',status:scope===failed?'ERROR':'OK',count:1}];
    const files={'_export-log.json':log,'vpcs.json':{Vpcs},'flow-logs.json':{FlowLogs}};
    if(scope===unavailable){
      files['ssm-parameters.json']={Parameters:parameters};
      log.push({file:'ssm-parameters.json',status:'OK',count:parameters.length});
    }
    await fs.mkdir(dir,{recursive:true});
    for(const [file,data] of Object.entries(files))
      await fs.writeFile(path.join(dir,file),JSON.stringify(data));
  }
  if(await page.locator('#sidebarToggle').getAttribute('aria-expanded')==='false')await page.locator('#sidebarToggle').click();
  const trigger=await page.locator((page.archived?'#kitChooseFolder':'#ctaImportFolder')).isVisible()?(page.archived?'#kitChooseFolder':'#ctaImportFolder'):(page.archived?'#importFolderBtn':'#importFolderBrowser');
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator(trigger).click()]);
  await chooser.setFiles(root);
}

async function start(page,info,failed=null){
  await page.setViewportSize({width:1700,height:1000});
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await importSnapshots(page,info.outputPath('initial'),[healthy,unavailable],failed);
  await expectVisibleVpcs(page,[healthy.vpc,unavailable.vpc]);
  await setWorkspaceLayout(page,'landingzone');
  await setWorkspaceLayout(page,'executive');
}

async function expectFlowStatus(page,expected){
  await page.locator('#compDashBtn').click();
  await expect(page.locator('#udash')).toHaveAttribute('data-view','compliance');
  await page.locator('#udashTabs').getByRole('button',{name:'Security Posture',exact:true}).click();
  const badge=page.locator('.posture-card').filter({hasText:'VPC Flow Logs'}).locator('.posture-badge');
  await expect(badge).toHaveText(expected);
  await page.locator('#udashClose').click();
}

// Covers: src/app-core.js
test('Restore recovers the selected account, map layout and failed collection evidence from a real browser session',async({page},info)=>{
  await start(page,info,unavailable);
  if(!page.archived)await expect.poll(()=>session(page)).not.toBeNull();
  const previous=await session(page);
  await chip(page,healthy).click();
  await expectVisibleVpcs(page,[unavailable.vpc]);
  if(!page.archived)await expect.poll(()=>session(page)).not.toBe(previous);
  await expectFlowStatus(page,'UNKNOWN');
  if(page.archived)await require('./rc/exe-inputs.cjs').reopen(page);
  else{
    await page.reload();
    await page.getByRole('button',{name:'Restore',exact:true}).click();
  }
  await expectVisibleVpcs(page,[unavailable.vpc]);
  await expect(page.locator('#layoutMode')).toHaveValue('executive');
  await expect(chip(page,healthy)).toHaveClass(/hidden-chip/);
  await checkRecoveredDownload(page);
  await expect(page.locator('#sidebarToggle')).toHaveAttribute('aria-expanded','false');
  await expect(page.getByRole('button',{name:'Expand sidebar'})).toBeVisible();
  await expectFlowStatus(page,'UNKNOWN');
  await chip(page,healthy).click();
  await chip(page,unavailable).click();
  await expectVisibleVpcs(page,[healthy.vpc]);
  await expectFlowStatus(page,'PASS');
  await checkEmptyRecovery(page);
});

async function checkEmptyRecovery(page){
  const previous=await session(page);
  await chip(page,healthy).click();
  await expectVisibleVpcs(page,[]);
  if(!page.archived)await expect.poll(()=>session(page)).not.toBe(previous);
  if(page.archived)await require('./rc/exe-inputs.cjs').reopen(page);
  else{
    await page.reload();
    await page.getByRole('button',{name:'Restore',exact:true}).click();
  }
  await expect(chip(page,healthy)).toHaveClass(/hidden-chip/);
  await expect(chip(page,unavailable)).toHaveClass(/hidden-chip/);
  await expectVisibleVpcs(page,[]);
  await chip(page,unavailable).click();
  await expectVisibleVpcs(page,[unavailable.vpc]);
  await expectFlowStatus(page,'UNKNOWN');
}

async function checkRecoveredDownload(page){
  expect(Buffer.byteLength(JSON.stringify(parameters))).toBeGreaterThan(100000);
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#saveProjectBtn').click()]);
  const project=JSON.parse(await fs.readFile(await download.path(),'utf8'));
  const account=project.accounts.find(row=>row.id===unavailable.id);
  expect(project.accounts.map(row=>row.id).sort()).toEqual([healthy.id,unavailable.id]);
  expect(account.collectionIssues.in_flowlogs).toBe('ERROR');
  const data=project.textareas.in_ssmparams;
  const recovered=(typeof data==='string'?JSON.parse(data):data).Parameters;
  expect(recovered.map(({Name,Type,Description})=>({Name,Type,Description}))).toEqual(parameters);
}

test('theme, text size and sidebar input controls keep the selected Executive inventory',async({page},info)=>{
  await start(page,info);
  await chip(page,unavailable).click();
  await expectVisibleVpcs(page,[healthy.vpc]);
  await page.getByRole('button',{name:'Expand sidebar',exact:true}).click();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const settings=page.getByRole('group',{name:'Display settings'});
  await settings.getByRole('button',{name:'Light',exact:true}).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await settings.getByRole('button',{name:'Increase text size'}).click();
  await expect(settings.getByRole('status')).toHaveText('115%');
  await expect(page.locator('html')).toHaveCSS('--txt-scale','1.15');
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  const field=page.locator('#in_vpcs');
  const section=page.locator('#sidebarBody .sec-hdr').filter({hasText:/^\s*network\b/i}).first();
  if(await field.isVisible())await section.click();
  await expect(field).toBeHidden();
  await section.click();await expect(field).toBeVisible();
  await expect.poll(async()=>JSON.parse(await field.inputValue()).Vpcs.map(vpc=>vpc.VpcId)).toEqual([healthy.vpc]);
  await expectVisibleVpcs(page,[healthy.vpc]);
  await page.getByRole('button',{name:'Collapse sidebar',exact:true}).click();
  await setWorkspaceLayout(page,'grid');await expectVisibleVpcs(page,[healthy.vpc]);
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await expect(page.locator('html')).toHaveCSS('--txt-scale','1.15');
});

test('refreshing a visible account with a failed collector after switching layouts removes its former pass',async({page},info)=>{
  await start(page,info);
  await chip(page,healthy).click();
  await expectVisibleVpcs(page,[unavailable.vpc]);
  await expectFlowStatus(page,'PASS');
  await importSnapshots(page,info.outputPath('failed'),[unavailable],unavailable);
  await expect(page.locator('#uploadStatus')).toContainText('1 unavailable');
  await expectVisibleVpcs(page,[unavailable.vpc]);
  await expectFlowStatus(page,'UNKNOWN');
  await chip(page,healthy).click();
  await chip(page,unavailable).click();
  await setWorkspaceLayout(page,'grid');
  await expectVisibleVpcs(page,[healthy.vpc]);await expectFlowStatus(page,'PASS');
});
