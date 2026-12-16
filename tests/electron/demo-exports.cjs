const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {expect}=require('@playwright/test');
const JSZip=require('../../libs/jszip.min.js');

function plain(value){
  return JSON.parse(JSON.stringify(value,(key,item)=>key.startsWith('_')?undefined:item));
}

async function saveAs(page,app,dialogPath,selector,destination){
  await dialogPath(app,'save',destination);
  await page.locator(selector).click();
  const prefix = selector === '#saveProjectBtn' ? 'Saved ' : 'Exported: ';
  await expect.poll(async()=>{
    try{return (await fs.stat(destination)).size;}
    catch(error){if(error.code==='ENOENT')return 0;throw error;}
  },{message:'Native write of '+path.basename(destination)}).toBeGreaterThan(0);
  const bytes=await fs.readFile(destination);
  console.log('Native file written',path.basename(destination),bytes.length,'bytes');
  const notice=page.locator('#nativeFileStatus');
  await expect(notice).toHaveText(prefix + path.basename(destination));
  await expect(notice).toBeVisible();
  return bytes;
}

async function clearMap(page){
  if(await page.locator('#udash.open').count())await page.locator('#udashClose').click();
  if(await page.locator('.sidebar.collapsed').count())await page.getByRole('button',{name:'Expand sidebar',exact:true}).click();
  await page.locator('#clearBtn').click();
  await expect(page.locator('.main')).not.toHaveClass(/\bmap-rendering\b/);
  await expect(page.getByRole('button',{name:'Explore Demo',exact:true})).toBeVisible();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(0);
  assert.deepEqual(await page.locator('textarea.ji').evaluateAll(fields=>
    fields.filter(field=>field.value || field.readOnly).map(field=>field.id)),[]);
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('aws_mapper_session')),null);
}

function verifySavedCollections(project,expected,ids){
  assert.deepEqual(Object.keys(project.textareas).sort(),ids);
  assert.equal(project.accounts.length,expected.length);
  for(const source of expected){
    const account=project.accounts.find(a=>a.id===source.accountId);
    assert.ok(account);assert.equal(account.folderRegion,source.folderRegion);
    assert.deepEqual(Object.keys(account.textareas).sort(),ids);
    for(const id of ids){
      const raw=account.textareas[id];
      assert.deepEqual(plain(typeof raw==='string'?JSON.parse(raw):raw),plain(source.textareas[id]),source.accountId+' '+id);
    }
  }
}

async function verifyNativeDemo(root,app,page,dialogPath){
  if(await page.locator('#udash.open').count())await page.locator('#udashClose').click();
  await page.locator('#tbOverflowBtn').click();
  await page.locator('#tbOverflowMenu').getByRole('button',{name:'History',exact:true}).click();
  await page.locator('#snapBtn').click();
  await page.locator('#timelineDots .timeline-dot').last().click();
  await expect(page.locator('#in_vpcs')).toHaveJSProperty('readOnly',true);
  await clearMap(page);
  await expect(page.locator('#historyBanner')).toBeHidden();
  await expect(page.locator('#timelineBar')).toBeHidden();
  const expected=await page.evaluate(()=>window.AppModules.generateDemoContexts());
  const ids=Object.keys(expected[0].textareas).sort();
  assert.equal(ids.length,46);
  await page.getByRole('button',{name:'Explore Demo',exact:true}).click();
  await expect(page.locator('textarea.ji.valid')).toHaveCount(ids.length);
  const mergedCount=expected.reduce((total,ctx)=>total+ctx.textareas.in_vpcs.Vpcs.length,0);
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(mergedCount);
  const project=path.join(root,'native-demo.awsmap');
  verifySavedCollections(JSON.parse(await saveAs(page,app,dialogPath,'#saveProjectBtn',project)),expected,ids);
  await clearMap(page);
  await dialogPath(app,'open',project);
  await app.evaluate(({Menu})=>{
    const file=Menu.getApplicationMenu().items.find(item=>item.label==='File');
    file.submenu.items.find(item=>item.label==='Open Project').click();
  });
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(mergedCount);
  await expect(page.locator('textarea.ji.valid')).toHaveCount(ids.length);
  verifySavedCollections(JSON.parse(await saveAs(page,app,dialogPath,'#saveProjectBtn',path.join(root,'native-reopened.awsmap'))),expected,ids);
}

async function verifyNativeTerraform(root,app,page,dialogPath){
  const vpcs=JSON.parse(await page.locator('#in_vpcs').inputValue()).Vpcs;
  const subnets=JSON.parse(await page.locator('#in_subnets').inputValue()).Subnets;
  const selected=vpcs.find(vpc=>subnets.some(sub=>sub.VpcId===vpc.VpcId)).VpcId;
  if(await page.locator('#ebToggle').getAttribute('aria-expanded')!=='true')await page.locator('#ebToggle').click();
  await page.locator('#expTerraform').click();
  await page.locator('#iacScope').selectOption(selected);
  await page.locator('#iacFormat').selectOption('json');
  for(const modular of [false,true]){
    await page.locator('#iacModular').setChecked(modular);await page.locator('#iacGenerate').click();
    const file=path.join(root,modular?'terraform.zip':'main.tf.json');
    const bytes=await saveAs(page,app,dialogPath,'#iacDownload',file);
    const zip=modular?await JSZip.loadAsync(bytes):null;
    if(zip)assert.deepEqual(Object.keys(zip.files).filter(key=>!zip.files[key].dir).sort(),['main.tf.json','modules/network/main.tf.json']);
    const entry=JSON.parse(zip?await zip.file('main.tf.json').async('string'):bytes);
    const network=zip?JSON.parse(await zip.file('modules/network/main.tf.json').async('string')):entry;
    if(zip)assert.equal(entry.module.network.source,'./modules/network');
    const resources=network.resource;
    assert.equal(Object.keys(resources.aws_vpc).length,1);
    const imports=entry.import.map(item=>item.id);
    assert.ok(imports.includes(selected));assert.ok(vpcs.filter(v=>v.VpcId!==selected).every(v=>!imports.includes(v.VpcId)));
    const scopedSubnets=subnets.filter(sub=>sub.VpcId===selected);
    assert.equal(Object.keys(resources.aws_subnet).length,scopedSubnets.length);
    assert.ok(scopedSubnets.every(sub=>imports.includes(sub.SubnetId)));
    const vpcReference='$'+'{aws_vpc.'+Object.keys(resources.aws_vpc)[0]+'.id}';
    for(const subnet of Object.values(resources.aws_subnet))assert.equal(subnet.vpc_id,vpcReference);
    const addresses=Object.entries(resources).flatMap(([type,items])=>Object.keys(items).map(name=>(modular?'module.network.':'')+type+'.'+name));
    assert.deepEqual(entry.import.map(item=>item.to).sort(),addresses.sort());
  }
}

module.exports={verifyNativeDemo,verifyNativeTerraform};

