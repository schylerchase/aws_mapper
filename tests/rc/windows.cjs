const fs=require('node:fs');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const assert=require('node:assert/strict');
const {expect}=require('@playwright/test');
const script=fs.readFileSync(path.join(__dirname,'dialog.ps1'),'utf8');

async function native(launcher,kind,file=''){
  const env={...process.env,MAPPER_LAUNCHER:String(launcher.pid),MAPPER_DIALOG:kind,
    MAPPER_TARGET:file?path.resolve(file):''};
  const timeout=kind==='update'?1800000:25000;
  const options={env,timeout,windowsHide:true,maxBuffer:65536};
  const {stdout}=await promisify(execFile)('powershell.exe',
    ['-NoProfile','-NonInteractive','-Command',script],options).catch(e=>{
      throw Error(kind+' interaction failed: '+(e.stderr?.trim().slice(0,420)||e.code||'timeout'));
    });
  if(kind==='measure'||kind==='clear'){
    const dpi=Number(stdout.trim());
    assert.ok(dpi>=96,'Missing native DPI');
    return dpi;
  }
}

async function dialog(session,action,kind,file){
  const {page,launcher}=session;
  if(kind==='update'){
    await action();
    await native(launcher,kind,file);
  }else{
    // CDP can emulate page focus even when the Windows desktop is elsewhere.
    await native(launcher,'focus');
    await Promise.all([action(),native(launcher,kind,file)]);
  }
  await page.waitForFunction(()=>document.hasFocus(),null,{timeout:10000});
  session.check();
}

async function save(session,id,file,kind='save'){
  const button=session.page.locator('#'+id);
  await expect(button).toBeEnabled();
  await dialog(session,()=>button.click(),kind,file);
  await expect.poll(()=>fs.statSync(file,{throwIfNoEntry:false})?.size||0,{timeout:20000}).toBeGreaterThan(1);
  await expect(button).toBeEnabled({timeout:20000});
  await expect.poll(()=>{
    try{return fs.readFileSync(file).length;}catch(error){if(error.code!=='EBUSY')throw error;return 0;}
  }).toBeGreaterThan(1);
}

async function openProject(session,file){
  await dialog(session,()=>session.page.keyboard.press('Control+o'),'open',file);
  await expect(session.page.locator('#mapSvg .vpc-group')).toHaveCount(3);
}

module.exports={native,dialog,save,openProject};
