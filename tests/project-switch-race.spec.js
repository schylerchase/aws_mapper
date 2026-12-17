const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');

test('opening a new project prevents queued demo data from changing the map and saved file',async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('aws_mapper_onboarded','1');
    const schedule=window.requestIdleCallback.bind(window);
    window.heldMapCallbacks=[];
    window.requestIdleCallback=(callback,options)=>{
      if(document.querySelectorAll('#mapSvg .vpc-group').length!==12) return schedule(callback,options);
      return window.heldMapCallbacks.push(callback);
    };
  });
  await page.goto(BASE);
  await page.getByRole('button',{name:'Explore Demo',exact:true}).click();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(12);
  await expect.poll(()=>page.evaluate(()=>window.heldMapCallbacks.length)).toBeGreaterThan(0);

  const vpc='vpc-replacement',subnet='subnet-replacement',nat='nat-replacement';
  const textareas={in_vpcs:{Vpcs:[{VpcId:vpc,CidrBlock:'10.81.0.0/16'}]},
    in_subnets:{Subnets:[{VpcId:vpc,SubnetId:subnet,CidrBlock:'10.81.1.0/24'}]},
    in_nats:{NatGateways:[{VpcId:vpc,SubnetId:subnet,NatGatewayId:nat,State:'available'}]}};
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#loadProjectBtn').click()]);
  await chooser.setFiles({name:'replacement.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({_format:'awsmap',layout:'grid',textareas}))});
  await expect(page.locator('#in_vpcs')).toHaveValue(/vpc-replacement/);
  await page.evaluate(()=>{
    for (const callback of window.heldMapCallbacks.splice(0)) callback({timeRemaining:()=>50});
  });
  await page.locator('#zoomLayoutSel [data-layout=landingzone]').click();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  await expect(page.locator('#mapSvg .lz-gw-node')).toHaveCount(1);
  await expect(page.locator('#mapSvg .lz-gw-node')).toHaveAttribute('data-gwid',nat);
  await expect(page.locator('#in_iam')).toHaveValue('');
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#saveProjectBtn').click()]);
  const content=JSON.parse(await require('node:fs/promises').readFile(await download.path(),'utf8'));
  const saved=content.textareas.in_nats;
  expect((typeof saved==='string'?JSON.parse(saved):saved).NatGateways.map(row=>row.NatGatewayId)).toEqual([nat]);
});

const fs=require('node:fs/promises');
const path=require('node:path');
const scopes=['111111111111','222222222222'].map((id,i)=>{
  const region=i?'us-west-2':'us-east-1';
  return {id,region,vpc:'vpc-0000000000000000'+(i+1),inputs:{
    in_vpcs:{Vpcs:[{VpcId:'vpc-0000000000000000'+(i+1),OwnerId:id,CidrBlock:'10.'+(40+i)+'.0.0/16'}]},
    in_iam:{UserDetailList:[{UserName:'user-'+id,Arn:'arn:aws:iam::'+id+':user/test'}],GroupDetailList:[]},
    in_cf:{DistributionList:{Quantity:1,Items:[{Id:'distribution-'+id,Enabled:true}]}}
  }};
});
const filenames={in_vpcs:'vpcs',in_iam:'iam-auth',in_cf:'cloudfront-distributions'};

async function importAccountFolder(page,info) {
  const root=info.outputPath('collection');
  for(const {id,region,inputs} of scopes){
    const dir=path.join(root,id,region);
    await fs.mkdir(dir,{recursive:true});
    for(const [key,data] of Object.entries(inputs))
      await fs.writeFile(path.join(dir,filenames[key]+'.json'),JSON.stringify(data));
  }
  await page.addInitScript(()=>{
    localStorage.setItem('aws_mapper_onboarded','1');
    const schedule=window.requestIdleCallback.bind(window);
    window.pauseSidebar=true;
    window.heldSidebarWrites=[];
    window.requestIdleCallback=(fn,options)=>window.pauseSidebar && document.querySelector('#mapSvg .vpc-group') ?
      window.heldSidebarWrites.push(fn) : schedule(fn,options);
  });
  await page.goto(BASE);
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator((page.archived?'#kitChooseFolder':'#ctaImportFolder')).click()]);
  await chooser.setFiles(root);
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(2);
  await expect.poll(()=>page.evaluate(()=>window.heldSidebarWrites.length)).toBeGreaterThan(0);
}

function inputsWithoutMapperTags(inputs) {
  return JSON.parse(JSON.stringify(inputs,(key,value)=>key.startsWith('_')?undefined:value));
}

async function checkMergedDownload(page,visible) {
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#saveProjectBtn').click()]);
  const file=await download.path(), project=JSON.parse(await fs.readFile(file,'utf8'));
  expect(project.accounts.map(a=>a.id).sort()).toEqual(scopes.map(s=>s.id));
  for(const scope of scopes){
    const account=project.accounts.find(a=>a.id===scope.id);
    expect(account.folderRegion).toBe(scope.region);
    expect(account.visible).toBe(visible.includes(scope));
    expect(inputsWithoutMapperTags(account.textareas)).toEqual(scope.inputs);
  }
  const expected={
    in_vpcs:{Vpcs:visible.flatMap(s=>s.inputs.in_vpcs.Vpcs)},
    in_iam:{UserDetailList:visible.flatMap(s=>s.inputs.in_iam.UserDetailList),GroupDetailList:[]},
    in_cf:{DistributionList:{Quantity:visible.length,Items:visible.flatMap(s=>s.inputs.in_cf.DistributionList.Items)}}
  };
  expect.soft(inputsWithoutMapperTags(project.textareas)).toEqual(expected);
  return file;
}

test('saving a merged folder preserves visible inventory before sidebar writes finish',async({page},info)=>{
  await importAccountFolder(page,info);
  await expect(page.locator('#in_cf')).toHaveValue('');
  await checkMergedDownload(page,scopes);
  await page.evaluate(()=>{
    window.pauseSidebar=false;
    for(const fn of window.heldSidebarWrites.splice(0))fn({timeRemaining:()=>50});
  });
  const second=scopes[1];
  await expect(page.locator('#in_cf')).toHaveValue(new RegExp(second.id));
  await page.evaluate(()=>{window.pauseSidebar=true});
  const chip=page.locator('#mergeAcctChips .merge-acct-chip').filter({hasText:second.id});
  await chip.click();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  await expect(page.locator('#in_cf')).toHaveValue(new RegExp(second.id));
  const file=await checkMergedDownload(page,[scopes[0]]);
  await chip.click();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(2);
  const [open]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#loadProjectBtn').click()]);
  await open.setFiles(file);
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  await expect(page.locator('#mapSvg .vpc-group')).toHaveAttribute('data-vpc-id',scopes[0].vpc);
  await expect(chip).toHaveClass(/hidden-chip/);
  await checkMergedDownload(page,[scopes[0]]);
  await chip.click();
  await expect(page.locator('#mapSvg .vpc-group[data-vpc-id="'+second.vpc+'"]')).toHaveCount(1);
});

async function hideSecondWithDeferredFields(page,info){
  await importAccountFolder(page,info);
  await page.evaluate(()=>{
    window.pauseSidebar=false;
    for(const callback of window.heldSidebarWrites.splice(0))callback({timeRemaining:()=>50});
  });
  await expect(page.locator('#in_cf')).toHaveValue(new RegExp(scopes[1].id));
  await page.evaluate(()=>{window.pauseSidebar=true});
  await page.locator('#mergeAcctChips .merge-acct-chip').filter({hasText:scopes[1].id}).click();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  await expect(page.locator('#in_cf')).toHaveValue(new RegExp(scopes[1].id));
}

test('Design starts and exits with exactly the visible account while sidebar updates are deferred',async({page},info)=>{
  await hideSecondWithDeferredFields(page,info);
  await page.locator('#designToggle').click();
  await expect(page.locator('#designBanner')).toBeVisible();
  await checkMergedDownload(page,[scopes[0]]);
  await page.locator('#designToggle').click();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  await checkMergedDownload(page,[scopes[0]]);
});

test('History captures the visible account during a switch and returns to both live accounts',async({page},info)=>{
  await hideSecondWithDeferredFields(page,info);
  await page.locator('#tbOverflowBtn').click();
  await page.locator('#tbOverflowMenu').getByRole('button',{name:'History',exact:true}).click();
  await page.locator('#snapBtn').click();
  const dot=page.locator('#timelineDots .timeline-dot').last();
  await expect(dot).toBeVisible();
  await page.locator('#mergeAcctChips .merge-acct-chip').filter({hasText:scopes[1].id}).click();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(2);
  await dot.click();
  const historical=page.locator('#mapSvg .vpc-group');
  await expect(historical).toHaveCount(1);
  await expect(historical).toHaveAttribute('data-vpc-id',scopes[0].vpc);
  await expect(page.locator('#in_cf')).not.toHaveValue(new RegExp(scopes[1].id));
  await page.locator('#historyReturn').click();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(2);
  await checkMergedDownload(page,scopes);
});

test('History identifies a session-only snapshot when storage rejects the write',async({page},info)=>{
  await hideSecondWithDeferredFields(page,info);
  await page.locator('#tbOverflowBtn').click();
  await page.locator('#tbOverflowMenu').getByRole('button',{name:'History',exact:true}).click();
  await page.locator('#snapBtn').click();
  const saved=await page.evaluate(()=>localStorage.getItem('aws_mapper_snapshots'));
  expect(JSON.parse(saved).length).toBeGreaterThan(0);
  await page.evaluate(()=>{
    const setItem=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
      if(key==='aws_mapper_snapshots')throw new DOMException('Storage is full','QuotaExceededError');
      return setItem.call(this,key,value);
    };
  });
  await page.locator('#snapBtn').click();
  await expect(page.getByText('Snapshot available for this session only. Browser storage is full.',{exact:true})).toBeVisible();
  await expect(page.locator('#timelineDots .timeline-dot')).toHaveCount(JSON.parse(saved).length+1);
  expect(await page.evaluate(()=>localStorage.getItem('aws_mapper_snapshots'))).toBe(saved);
});
