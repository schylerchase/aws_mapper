const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawn,execFileSync}=require('node:child_process');
const {once}=require('node:events');
const {setTimeout:sleep}=require('node:timers/promises');
const {chromium,expect}=require('@playwright/test');
const {monitor}=require('./watch.cjs');
const {native,dialog,save,openProject}=require('./windows.cjs');
const {themes,formats,expected,sequence,verifyFile}=require('./truth.cjs');
const root=path.resolve('rc-files-'+require('node:crypto').randomUUID());
const project=path.resolve('tests/fixtures/report-scope.awsmap');
const saved=path.join(root,'reopened.awsmap');
const {EXE,PORTABLE_PROFILE,PORTABLE_SHA256,PORTABLE_VERSION}=process.env;
const hash=()=>require('node:crypto').createHash('sha256').update(fs.readFileSync(EXE)).digest('hex');

function readPortFile(file,read=fs.readFileSync){
  try{return read(file,'utf8');}
  catch(error){
    if(error.code==='ENOENT'||error.code==='EBUSY')return '';
    throw error;
  }
}

async function connect(launcher,file,client=chromium){
  for(let i=0;i<150;i++){
    assert.equal(launcher.exitCode,null,'Launcher exited early');
    const [port,ws]=readPortFile(file).trim().split(/\r?\n/);
    if(/^\d+$/.test(port)&&ws?.startsWith('/devtools/browser/')){
      const browser=await client.connectOverCDP('ws://127.0.0.1:'+port+ws,{timeout:20000});
      return {browser,renderer:port};
    }
    await sleep(500);
  }
  throw Error('No private automation port');
}

async function startup(browser,launcher,watch){
  const context=browser.contexts()[0];
  const page=context.pages()[0]||await context.waitForEvent('page',{timeout:20000});
  page.setDefaultTimeout(18000);
  await page.waitForURL(/app\.asar\/index\.html/);
  await watch.attach(page);
  context.on('page',()=>{throw Error('Unexpected additional window');});
  await expect(page.locator('#landingDash')).toBeVisible({timeout:20000});
  assert.equal(await page.evaluate(()=>window.electronAPI?.isElectron),true);
  assert.equal(await page.locator('.brand-ver').first().textContent(),'v'+PORTABLE_VERSION);
  const dpi=await native(launcher,'measure');
  await sleep(6500);
  await watch.review(page);
  return {launcher,page,dpi,...watch};
}

async function chooseTheme(page,theme){
  console.log('Start screen',await page.evaluate(()=>({
    viewport:[innerWidth,innerHeight],sidebar:document.querySelector('.sidebar')?.className,
    visible:[...document.querySelectorAll('button')].filter(b=>b.getClientRects().length)
      .map(b=>b.id||b.ariaLabel).filter(Boolean).slice(0,30)
  })));
  const expand=page.getByRole('button',{name:'Expand sidebar',exact:true});
  if(await expand.isVisible())await expand.click();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const button=page.locator('[data-theme-choice="'+theme+'"]');
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed','true');
  if(await page.locator('#settingsPopover').isVisible())await page.locator('#settingsGear').click();
  assert.equal(await page.evaluate(()=>localStorage.getItem('theme')),theme);
}

async function importFolder(s){
  const folder=path.join(root,'inventory','us-east-1');
  fs.mkdirSync(folder,{recursive:true});
  const data=JSON.parse(fs.readFileSync(project)).accounts[0].textareas;
  for(const [file,id] of [['vpcs','in_vpcs'],['subnets','in_subnets'],['ec2','in_ec2']]){
    fs.writeFileSync(path.join(folder,file+'.json'),JSON.stringify(data[id]));
  }
  await expect(s.page.locator('#kitChooseFolder')).toBeVisible();
  await dialog(s,()=>s.page.locator('#kitChooseFolder').click(),'folder',path.dirname(folder));
  await s.review(s.page);
  await expect(s.page.locator('#uploadStatus')).toContainText('datasets loaded',{timeout:20000});
  await expect(s.page.locator('#mapSvg .vpc-group')).toHaveCount(1,{timeout:20000});
  await expect(s.page.locator('#mapSvg .vpc-group')).toContainText('vpc-00000000');
}

async function persistence(s,evidence){
  const load=()=>s.page.keyboard.press('Control+o');
  await dialog(s,load,'cancel');
  await expect(s.page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  evidence.flags.push('cancel');
  await openProject(s,project);
  evidence.flags.push('keyboard');
  fs.writeFileSync(saved,'x');
  await save(s,'saveProjectBtn',saved,'overwrite');
  const accounts=JSON.parse(fs.readFileSync(saved)).accounts;
  assert.deepEqual(accounts.map(a=>a.id).sort(),[...expected.keys()].slice(1));
  evidence.flags.push('overwrite','dialogs');
}

async function selectScope(page,scope,index){
  const control=page.locator('#rptAccountFilter');
  await control.focus();
  await page.keyboard.press('Home');
  for(let i=0;i<(index%4);i++)await page.keyboard.press('ArrowDown');
  await expect(control).toHaveValue(scope);
  const count=expected.get(scope);
  await expect(page.locator('#rpt-section-exec-summary-desc')).toHaveText((scope==='all'?'3 VPCs':'1 VPC')+', '+count+' EC2');
  const stat=page.locator('#rptPreviewContent .stat-box').filter({hasText:/EC2$/});
  await expect(stat).toHaveText(count+'EC2');
  await stat.scrollIntoViewIfNeeded();
  await expect(stat).toBeInViewport({ratio:0.95});
}

async function reports(s,theme,evidence){
  const {page}=s;
  await page.locator('#reportsBtn').click();
  for(const [i,scope] of sequence.entries()){
    await selectScope(page,scope,i);
    for(const ext of formats){
      const file=path.join(root,theme+'-'+i+'.'+ext);
      await save(s,'rptExport'+ext.toUpperCase(),file);
      await verifyFile(page,scope,ext,file);
      evidence.cases.push([theme,i,scope,ext].join('-'));
      await s.review(page);
    }
    console.log('Checked real HTML, Excel and Word',theme,scope);
  }
  await page.locator('#udashClose').click();
}

async function checkDiagram(s,layout,theme,evidence){
  const {page}=s;
  const file=path.join(root,theme+'-'+layout+'.html');
  const {cases}=require('../support/map-topology-truth.cjs');
  const {diagramContrast}=require('../support/diagram-contrast.cjs');
  await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
  if(layout==='executive')await expect(page.locator('.exec-card')).toHaveCount(3);
  else await expect(page.locator('.exec-card')).toHaveCount(0);
  await page.locator('#reportsBtn').click();
  await page.locator('#rptPreviewContent .diagram-img').waitFor();
  await save(s,'rptExportHTML',file);
  const png=await page.evaluate(text=>new DOMParser().parseFromString(text,'text/html')
    .querySelector('.diagram-img').src,fs.readFileSync(file,'utf8'));
  assert.match(png,/^data:image\/png;base64,/);
  const result=await page.evaluate(diagramContrast,png);
  assert.deepEqual(result.failures,[]);
  expect(result.labels).toEqual(expect.arrayContaining(cases[0].expected.vpcs));
  const labels=layout==='executive'?['tgw-transit','tgw-backup','3 listed']:['PUBLIC','PRIVATE','No resources mapped'];
  expect(result.labels).toEqual(expect.arrayContaining(labels));
  assert.deepEqual(result.previewLabels,result.labels);
  await page.locator('#udashClose').click();
  await s.review(page);
  evidence.layouts.push(theme+'-'+layout);
}

async function checkMaps(s,theme,evidence){
  const maps=path.join(root,'known.awsmap');
  fs.writeFileSync(maps,JSON.stringify(require('../support/map-topology-truth.cjs').cases[0].project));
  await openProject(s,maps);
  await expect(s.page.locator('#mapSvg')).toContainText('vpc-hub');
  for(const layout of ['grid','executive','landingzone'])await checkDiagram(s,layout,theme,evidence);
}

async function exercise(s,theme,evidence){
  const {page,launcher,dpi}=s;
  if(theme==='light'){
    await dialog(s,async()=>page.bringToFront(),'update');
    evidence.flags.push('update-menu');
    await importFolder(s);
    await chooseTheme(page,'light');
    evidence.flags.push('folder');
    await persistence(s,evidence);
  }else{
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'light','Theme was lost on relaunch');
    evidence.flags.push('persisted');
    await openProject(s,saved);
    await chooseTheme(page,'dark');
  }
  const screen=await page.evaluate(()=>({width:innerWidth,height:innerHeight,scale:devicePixelRatio}));
  assert.ok(Math.abs(screen.scale-dpi/96)<0.02,'Browser and Windows DPI disagree');
  evidence.screens.push({...screen,theme,dpi});
  console.log('Physical Windows DPI',dpi,JSON.stringify(screen),theme);
  await reports(s,theme,evidence);
  await checkMaps(s,theme,evidence);
  await s.review(page);
  assert.equal(await native(launcher,'clear'),dpi);
}

async function runSession(start,...cleanup){
  const errors=[];
  for(const step of [start,...cleanup]){
    try{await step();}
    catch(error){errors.push(error);}
  }
  if(errors.length===1)throw errors[0];
  if(errors.length>1)throw new AggregateError(errors,errors.map(e=>e?.message??String(e)).join(' | cleanup: '));
}

function validateClose({closed,quit,code},start,finished){
  assert.ok([closed,quit,start,finished].every(Number.isSafeInteger),'Missing shutdown event');
  assert.equal(code,0,'Electron reported an unsuccessful quit');
  assert.ok(closed>=start&&closed<=quit&&quit-start<=15000,'Window or Electron quit exceeded 15s');
  assert.ok(quit<=finished,'Invalid shutdown order');
  assert.ok(finished-start<=15000,'Portable exit exceeded 15s');
  return {windowMs:closed-start,quitMs:quit-start,cleanupMs:finished-quit};
}

function recordClose(session,launcher,record,before,now=Date.now()){
  const {sent,exited,pid,code,queueMs}=record||{};
  assert.ok(Number.isSafeInteger(sent)&&sent>=before&&sent<=now,'Invalid Windows close timestamp');
  assert.ok(Number.isSafeInteger(queueMs)&&queueMs>=0&&queueMs<=sent-before+20,'Invalid cleanup queue time');
  assert.ok(sent-before-queueMs<=15000,'Windows close helper exceeded 15s');
  assert.ok(Number.isSafeInteger(pid)&&pid>0&&pid===launcher.pid,'Wrong portable launcher');
  assert.ok(Number.isSafeInteger(exited)&&exited>=sent&&exited<=now,'Invalid Windows exit timestamp');
  assert.equal(code,0,'Windows reported an unsuccessful portable exit');
  const file=path.join(session.root,'window-ended.json');
  assert.ok(fs.existsSync(path.join(session.root,'window-closing')),'Mapper did not receive the close request');
  assert.ok(fs.existsSync(file),'Mapper received close but did not record quit within 15s');
  const events=JSON.parse(fs.readFileSync(file,'utf8'));
  const times=validateClose(events,sent,exited);
  const row={id:session.info.testId,...times,queueMs,launcherMs:exited-sent};
  assert.ok(Number.isSafeInteger(session.info.workerIndex));
  const output=path.join(process.env.MAPPER_EVIDENCE,'exit-'+session.info.workerIndex+'.jsonl');
  fs.appendFileSync(output,JSON.stringify(row)+'\n');
}

async function waitForExit(launcher,exited,session,before){
  if(session){
    const record=await session.main.closeWindow(session.handle);
    recordClose(session,launcher,record,before);
  }
  // Drain Node's pipes separately from the Windows process lifetime.
  const remaining=session?5000:Math.max(0,before+15000-Date.now());
  const drained=await Promise.race([exited.then(()=>true),sleep(remaining,false,{ref:false})]);
  assert.ok(drained,session?'Portable output pipes did not close':'Portable launcher still running 15s after renderer shutdown');
  assert.notEqual(launcher.exitCode,null,'Portable launcher still running 15s after renderer shutdown');
  assert.equal(launcher.exitCode,0,'Portable launcher did not exit cleanly');
}

async function shutdown(browser,launcher,exited,session){
  await runSession(async()=>{
    if(!browser)return;
    if(session)assert.ok(!session.page.isClosed(),'Packaged window closed before verified shutdown');
    for(const page of browser.contexts()[0]?.pages()||[]){
      if(page!==session?.page)await page.close();
    }
    await browser.close();
    await waitForExit(launcher,exited,session,Date.now());
  },async()=>{
    if(launcher.pid&&launcher.exitCode===null&&launcher.signalCode===null){
      execFileSync('taskkill.exe',['/PID',String(launcher.pid),'/T','/F'],{timeout:15000,windowsHide:true});
      await exited;
    }
  });
}

async function withPortable(env,profile,work){
  assert.equal(hash(),PORTABLE_SHA256);
  const portFile=path.join(profile,'DevToolsActivePort');
  fs.rmSync(portFile,{force:true});
  const launcher=spawn(EXE,['--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
    '--user-data-dir='+profile],{env,stdio:['ignore','pipe','pipe']});
  const watch=monitor(launcher);
  const exited=once(launcher,'close');
  let browser;
  await runSession(async()=>{
    ({browser}=await connect(launcher,portFile));
    const session=await startup(browser,launcher,watch);
    await work(session);
    await session.review(session.page);
  },()=>shutdown(browser,launcher,exited));
  watch.check();
  assert.equal(hash(),PORTABLE_SHA256);
}

module.exports={withPortable,runSession,connect,readPortFile,shutdown,validateClose,recordClose};

async function main(){
  assert.equal(process.platform,'win32');
  fs.mkdirSync(root);
  const evidence={exe:hash(),launches:0,errors:[],cases:[],layouts:[],screens:[],flags:['gpu-default']};
  for(const theme of themes){
    await withPortable(process.env,PORTABLE_PROFILE,s=>exercise(s,theme,evidence));
    evidence.launches++;
  }
  evidence.flags.push('clean-exit');
  console.log('RC_NATIVE '+JSON.stringify(evidence));
}

if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1;});
