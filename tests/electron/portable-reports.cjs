const {chromium}=require('@playwright/test');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {setTimeout:sleep}=require('node:timers/promises');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const crypto=require('node:crypto');

async function connect(launcher,port){
  const url='http://127.0.0.1:'+port;
  for(let i=0;i<120;i++){
    assert.equal(launcher.exitCode,null,'Portable launcher exited early');
    const ready=await fetch(url+'/json/version',{signal:AbortSignal.timeout(1000)})
      .then(r=>r.ok,()=>false);
    if(ready)return chromium.connectOverCDP(url,{timeout:15000});
    await sleep(500);
  }
  throw Error('Second launch did not expose its test connection');
}

async function verifyPortableStartup(page){
  await page.waitForLoadState('domcontentloaded');
  const events=await page.evaluate(async()=>{
    const seen=[];
    const stopError=window.electronAPI.onUpdateError(()=>seen.push('error'));
    const stopOffer=window.electronAPI.onUpdateAvailable(()=>seen.push('offer'));
    await new Promise(resolve=>setTimeout(resolve,6500));
    stopError();
    stopOffer();
    if(document.querySelector('#updateWarning,#updateBanner') ||
        /app-update\.yml|Update error:/i.test(document.body.textContent))seen.push('notice');
    return seen;
  });
  assert.deepEqual(events,[],'Portable startup must not attempt an in-app update');
  console.log('Portable startup stayed clear of update errors past the scheduled check');
}

async function reports(page){
  await page.waitForURL(/app\.asar\/index\.html/);
  assert.equal(await page.evaluate(()=>window.electronAPI?.isElectron),true);
  await verifyPortableStartup(page);
  await page.evaluate(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.reload();
  await page.locator('#landingDash').waitFor();
  assert.equal(await page.locator('.brand-ver').first().textContent(),'v'+process.env.PORTABLE_VERSION);
  await page.locator('#loadProjectInput').setInputFiles('tests/fixtures/report-scope.awsmap');
  await page.waitForFunction(()=>document.querySelectorAll('#mapSvg .vpc-group').length===3);
  await page.locator('#reportsBtn').click();
  const scopes=[['all','1 (partial)'],['111111111111','1'],['222222222222','Unknown'],
    ['333333333333','0'],['all','1 (partial)']];
  for(const [scope,count] of scopes){
    await page.locator('#rptAccountFilter').selectOption(scope);
    const desc=(scope==='all'?'3 VPCs':'1 VPC')+', '+count+' EC2';
    await page.waitForFunction(({desc,count})=>{
      const title=document.querySelector('#rpt-section-exec-summary-desc');
      const cards=[...document.querySelectorAll('#rptPreviewContent .stat-box')];
      return title?.textContent.trim()===desc && cards.some(c=>c.textContent.trim()===count+'EC2');
    },{desc,count},{timeout:10000});
    console.log('Verified sample report',scope,desc);
  }
}

async function getPort(){
  const server=require('node:net').createServer();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const {port}=server.address();
  await new Promise(resolve=>server.close(resolve));
  return port;
}

async function main(){
  const port=await getPort();
  const hash=crypto.createHash('sha256').update(fs.readFileSync(process.env.EXE)).digest('hex');
  assert.equal(hash,process.env.PORTABLE_SHA256);
  const launcher=spawn(process.env.EXE,['--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port='+port,'--user-data-dir='+process.env.PORTABLE_PROFILE,'--proxy-server=127.0.0.1:9'],{stdio:'ignore'});
  const exited=once(launcher,'exit');
  const browser=await connect(launcher,port);
  const context=browser.contexts()[0];
  const page=context.pages()[0] || await context.waitForEvent('page',{timeout:15000});
  page.setDefaultTimeout(20000);
  try{await reports(page);}
  finally{await page.close();await browser.close();}
  const [code]=await exited;
  assert.equal(code,0);
  console.log('Portable relaunch, synthetic reports and clean exit passed');
}
setTimeout(()=>{console.error('Relaunch timeout');process.exit(1);},150000).unref();
main().catch(e=>{console.error(e.message);process.exit(1);});
