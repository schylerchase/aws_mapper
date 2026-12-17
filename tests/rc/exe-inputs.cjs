const assert=require('node:assert/strict');
const {expect}=require('@playwright/test');
const fs=require('node:fs/promises');

const events={
  UpdateAvailable:'update:available',UpdateDownloadProgress:'update:download-progress',
  UpdateDownloaded:'update:downloaded',UpdateError:'update:error',
  ScanProgress:'aws:scan:progress',ScanComplete:'aws:scan:complete',ScanError:'aws:scan:error'
};

async function inject(page,type,data){
  const channel=events[type];
  assert.ok(Object.hasOwn(events,type),'Unsupported test event');
  page.archived.mode='injected';
  await page.archived.main.evaluate((channel,data)=>{
    globalThis.mapperTest.win.webContents.send(channel,data);
  },channel,data);
}

// Only used by the existing offline scan / updater failure scenarios.
function offlineServices(guided){
  const {ipcMain}=process.mainModule.require('electron');
  const state=globalThis.mapperTest;
  state.calls=[];
  const replace=(channel,fn)=>{
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel,fn);
  };
  replace('aws:check-cli',()=>true);
  replace('aws:profiles',()=>['example']);
  replace('aws:identity',(_event,{mode,profile,region})=>{
    state.calls.push(['check',mode,profile,region]);
    return {account:'111122223333',principal:'user/Reader'};
  });
  replace('aws:scan',(_event,{region,profile})=>{state.calls.push(['scan',{region,profile}]);});
  for(const [channel,action] of [['aws:scan:abort','stop'],['update:download','download'],['update:install','install']]){
    ipcMain.removeAllListeners(channel);
    ipcMain.on(channel,()=>state.calls.push([action]));
  }
  if(guided)ipcMain.on('aws:identity:discard',()=>state.calls.push(['discard']));
}

async function recordedCalls(page){
  return page.archived.main.evaluate(()=>globalThis.mapperTest.calls);
}

async function verifyLink(page,link,expected){
  const before=page.url();
  const read=()=>page.testMain.evaluate(()=>globalThis.mapperTest.external);
  const offset=(await read()).length;
  const requests=async()=>(await read()).slice(offset);
  await link.click()
  await expect.poll(requests).toEqual([new URL(expected).href])
  expect(page.url()).toBe(before)
}

async function cancelDialog(page,selector){
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator(selector).click()]);
  await picker.setFiles([]);
  await expect(page.locator('#scanModal')).toBeHidden();
}

async function exportBytes(page,selector){
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);
  return {name:download.suggestedFilename(),bytes:await fs.readFile(await download.path())};
}

async function savedProject(page){
  assert.ok(page.archived,'Requires the verified desktop session');
  const [saved]=await Promise.all([page.waitForEvent('download'),page.evaluate(()=>saveProject())]);
  assert.match(saved.suggestedFilename(),/\.awsmap$/i);
  return JSON.parse(await fs.readFile(await saved.path(),'utf8'));
}

async function reopen(page){
  const [file]=await Promise.all([page.waitForEvent('download'),page.locator('#saveProjectBtn').click()]);
  const saved=await file.path();
  expect(await page.evaluate(()=>sessionStorage.getItem('aws_mapper_session'))).toBeNull();
  await page.reload();
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Control+o')])
  await picker.setFiles(saved);
}

async function slowWriter(page){
  page.archived.mode='injected';
  await page.archived.main.evaluate(()=>{
    const {ipcMain}=process.mainModule.require('electron');
    ipcMain.removeHandler('file:save');
    ipcMain.handle('file:save',(event,{data})=>event.sender.executeJavaScript('window.writeProject('+JSON.stringify(data)+')'));
  });
}

async function lateWriter(page){
  page.archived.mode='injected';
  await page.archived.main.evaluate(()=>{
    const {ipcMain}=process.mainModule.require('electron');
    ipcMain.removeHandler('file:save');
    ipcMain.handle('file:save',()=>{
      if(globalThis.mapperTest.complete)throw Error('Synthetic write failure');
      return new Promise(resolve=>{globalThis.mapperTest.complete=resolve;});
    });
  });
  const save=page.locator('#saveProjectBtn');
  await save.click();
  await expect.poll(()=>page.archived.main.evaluate(()=>!!globalThis.mapperTest.complete)).toBe(true);
  await save.click();
  const status=page.locator('#nativeFileStatus');
  await expect(status).toHaveText(/^Could not save project\..*Synthetic write failure$/);
  const previous=await status.textContent();
  await page.archived.main.evaluate(()=>globalThis.mapperTest.complete('older.awsmap'));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  await expect(status).toHaveAttribute('role','status');
  await expect(status).toHaveAttribute('data-outcome','error');
  await expect(status).toHaveText(previous);
}

async function openSidebar(page){
  const body={Vpcs:[{VpcId:'vpc-entry',CidrBlock:'10.0.0.0/16'}]};
  const [upload]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#landingImport').click()]);
  await upload.setFiles({name:'vpcs.json',buffer:Buffer.from(JSON.stringify(body)),mimeType:'application/json'});
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  const expand=page.getByRole('button',{name:'Expand sidebar'});
  if(await expand.isVisible())await expand.click();
  if(await page.locator('#summaryEditBtn').isVisible())await page.locator('#summaryEditBtn').click();
  await expect(page.locator('#sidebarBody')).toBeVisible();
}

module.exports={savedProject,openSidebar,inject,offlineServices,recordedCalls,verifyLink,cancelDialog,exportBytes,reopen,slowWriter,lateWriter};
