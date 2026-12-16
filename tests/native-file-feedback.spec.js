const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');

test.beforeEach(async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('aws_mapper_onboarded','1');
    window.files=[];
    window.electronAPI=new Proxy({
      isElectron:true,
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

test('a background message cannot erase native save cancellation',async({page})=>{
  await page.locator('#saveProjectBtn').click();
  await expect.poll(()=>page.evaluate(()=>window.cancelled)).toBe(true);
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
  await page.locator('#iacDownload').click();
  await expect.poll(()=>page.evaluate(()=>files.length)).toBe(1);
  const file=await page.evaluate(()=>files[0]);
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
