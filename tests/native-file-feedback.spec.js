const {test,expect}=require('./support/browser-test');
const desktop=require('./rc/exe-inputs.cjs');
const {BASE}=require('./helpers');
const fs=require('node:fs/promises');
const {saveAs}=require('./electron/demo-exports.cjs');

test.beforeEach(async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('aws_mapper_onboarded','1');
    if(window.electronAPI?.isElectron)return;
    window.files=[];
    window.electronAPI=new Proxy({
      isElectron:true,
      onUpdateError:fn=>{window.updateFailed=fn;return ()=>{};},
      onUpdateAvailable:fn=>{window.updateAvailable=fn;return ()=>{};},
      saveFile:async()=>{window.cancelled=true;return null;},
      exportFile:async(data,name)=>{
        window.files.push({name,content:new TextDecoder().decode(data)});
        return 'C:\\fixture\\'+name;
      }
    },{get:(api,key)=>api[key]??(()=>()=>{})});
  });
  await page.goto(BASE);
  const vpc={VpcId:'vpc-confirm',CidrBlock:'10.1.0.0/16'};
  const data={_format:'awsmap',textareas:{in_vpcs:{Vpcs:[vpc]}}};
  await page.locator('#loadProjectInput').setInputFiles({
    name:'confirm.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))
  });
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
});

test('native checks never read a partial project during a slow save',async({page},testInfo)=>{
  const file=testInfo.outputPath('slow-save.awsmap');
  await fs.mkdir(testInfo.outputDir,{recursive:true});
  await page.exposeFunction('writeProject',async json=>{
    await fs.writeFile(file,json.slice(0,10));
    await new Promise(resolve=>setTimeout(resolve,750));
    await fs.appendFile(file,json.slice(10));
    return file;
  });
  if(page.archived)await desktop.slowWriter(page);
  else await page.evaluate(()=>{window.electronAPI.saveFile=window.writeProject;});
  const bytes=await saveAs(page,null,async()=>{},'#saveProjectBtn',file);
  expect(bytes).toEqual(await fs.readFile(file));
  expect(JSON.stringify(JSON.parse(bytes).textareas)).toContain('vpc-confirm');
});

for (const theme of ['light','dark']) {
  // Covers: src/app-core.js
  test('update warnings are readable and safe in '+theme,async({page})=>{
    await page.setViewportSize({width:900,height:600});
    if(page.archived){
      await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
      await desktop.inject(page,'UpdateAvailable',{version:'3.0.0',currentVersion:'2.0.0'});
      await expect(page.locator('#updateBanner')).toBeVisible();
      await desktop.inject(page,'UpdateError','ENOENT: synthetic/resources/app-update.yml');
    }else await page.evaluate(t=>{
      document.documentElement.dataset.theme=t;
      window.updateAvailable({version:'3.0.0',currentVersion:'2.0.0'});
      window.updateFailed('ENOENT: synthetic/resources/app-update.yml');
    },theme);
    const warning=page.locator('#updateWarning[role="alert"]');
    await expect(warning).toBeInViewport({ratio:1});
    await expect(warning).toHaveText('Update failed. Try again from Tools → Check for Updates.');
    await expect(page.locator('body')).not.toContainText('app-update.yml');
    await expect(page.locator('#updateBanner')).toHaveCount(0);
    const result=await warning.evaluate(require('./support/text-contrast.cjs').textContrast);
    expect(result.passed).toBeGreaterThan(0);
    expect(result.failed).toEqual([]);
    if(page.archived)await desktop.inject(page,'UpdateAvailable',{version:'3.0.0',currentVersion:'2.0.0'});
    else await page.evaluate(()=>window.updateAvailable({version:'3.0.0',currentVersion:'2.0.0'}));
    await expect(warning).toHaveCount(0);
    await expect(page.locator('#updateBanner button').first()).toBeEnabled();
  });
}

// Covers: src/app-core.js
test('a broken project keeps the current map and its error survives a background refresh',async({page})=>{
  await page.locator('#loadProjectInput').setInputFiles({
    name:'broken.awsmap',mimeType:'application/json',buffer:Buffer.from('{broken')
  });
  const error=page.getByText(/^Failed to load:/);
  await expect(error).toBeVisible();
  await page.evaluate(()=>window.AppModules.showToast('Background refresh'));
  await expect(error).toBeVisible();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  await page.locator('#loadProjectInput').setInputFiles('tests/fixtures/report-scope.awsmap');
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(3);
  await expect(error).toHaveCount(0);
});

test('a background message cannot erase native save cancellation',async({page})=>{
  if(page.archived){
    page.archived.mode='injected';
    await page.archived.main.evaluate(()=>{
      process.mainModule.require('electron').dialog.showSaveDialog=async()=>({canceled:true});
    });
  }
  await page.locator('#saveProjectBtn').click();
  if(!page.archived)await expect.poll(()=>page.evaluate(()=>window.cancelled)).toBe(true);
  const cancelled=page.getByText('Save cancelled',{exact:true});
  await expect(cancelled).toBeVisible();
  await page.evaluate(()=>window.AppModules.showToast('Project loaded'));
  await expect(cancelled).toBeVisible();
});

test('native Terraform confirmation is above the open panel and matches the file',async({page})=>{
  const toggle=page.locator('#ebToggle');
  if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();
  await page.locator('#expTerraform').click();
  await page.locator('#iacFormat').selectOption('json');
  await page.locator('#iacModular').uncheck();
  await page.locator('#iacGenerate').click();
  let file;
  if(page.archived){
    const {name,bytes}=await desktop.exportBytes(page,'#iacDownload');
    file={name,content:bytes.toString()};
  }else{
    await page.locator('#iacDownload').click();
    await expect.poll(()=>page.evaluate(()=>files.length)).toBe(1);
    file=await page.evaluate(()=>files[0]);
  }
  expect(file.name).toBe('main.tf.json');
  expect(JSON.parse(file.content).import.map(item=>item.id)).toContain('vpc-confirm');
  const message=page.getByText('Exported: main.tf.json',{exact:true});
  await expect(message).toBeVisible();
  await expect(page.locator('#iacModal')).toBeVisible();
  const top=await message.evaluate(el=>{
    const old=el.style.pointerEvents;
    el.style.pointerEvents='auto';
    const box=el.getBoundingClientRect();
    const hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
    el.style.pointerEvents=old;
    return hit===el?'message':hit?.id||hit?.className;
  });
  expect(top).toBe('message');
});

test('a late save cannot replace the result of a newer failed save',async({page})=>{
  if(page.archived)return desktop.lateWriter(page);
  await page.evaluate(()=>{
    window.electronAPI.saveFile=()=>new Promise(resolve=>{window.finishFirstSave=resolve;});
  });
  const save=page.locator('#saveProjectBtn');
  await save.click();
  await page.waitForFunction(()=>typeof window.finishFirstSave==='function');
  await page.evaluate(()=>{
    window.electronAPI.saveFile=async()=>{throw Error('Synthetic write failure');};
  });
  await save.click();
  const status=page.locator('#nativeFileStatus');
  await expect(status).toHaveText('Could not save project. Synthetic write failure');
  await page.evaluate(()=>window.finishFirstSave('older.awsmap'));
  await expect(status).toHaveAttribute('role','status');
  await expect(status).toHaveAttribute('data-outcome','error');
  await expect(status).toHaveText('Could not save project. Synthetic write failure');
});
