const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {fileURLToPath,pathToFileURL}=require('node:url');
const {once}=require('node:events');
const {spawn}=require('node:child_process');
const assert=require('node:assert/strict');
const {digest}=require('./archive.cjs');
const {connect,shutdown,runSession}=require('./native.cjs');
const {attachMain,configureWindows}=require('./exe-windows.cjs');
const {monitor}=require('./watch.cjs');

function checkURL(url){
  const location=new URL(url);
  assert.equal(location.protocol, 'file:');
  assert.ok(location.pathname.endsWith('/resources/app.asar/index.html'));
  assert.ok(!location.host&&!location.search&&!location.hash);
  return path.dirname(fileURLToPath(location));
}

function verifyPackage(url,env,main){
  const asar=checkURL(url);
  const binary=path.resolve(asar,'../../AWS Network Mapper.exe');
  assert.equal(path.relative(binary,main.binary),'','Inspector does not belong to the packaged child');
  const files={exe:env.PORTABLE_SHA256,asar:digest(asar),child:main.child};
  assert.equal(files.asar,env.MAPPER_ASAR);
  assert.equal(files.child,env.MAPPER_CHILD);
  return files;
}

async function confirm(page,session){
  assert.equal(page.url(),session.url);
  assert.equal(await page.evaluate(() => window.electronAPI?.isElectron), true);
  assert.equal(await page.locator('.brand-ver').first().textContent(),'v'+process.env.PORTABLE_VERSION);
}

async function recordVisit({info,files}){
  const record={id:info.testId,nonce:process.env.MAPPER_EXE_UI,...files,source:'app.asar/index.html',bridge:true};
  await info.attach('archived-visit',{body:Buffer.from(JSON.stringify(record)),contentType:'application/json'});
}

function navigation(page,session){
  const go=page.goto.bind(page);
  const webFile=pathToFileURL('out/web/index.html').href;
  page.goto=async(url,options)=>{
    const target=url===process.env.AWS_MAPPER_TEST_URL||url===webFile?session.url:url;
    if(page===session.page)assert.equal(target,session.url,'Unpackaged application navigation');
    const result=await go(target,options);
    if(target===session.url){
      await confirm(page,session);
      session.visits++;
      if(session.visits===1)await recordVisit(session);
    }
    return result;
  };
}

async function view(page,options){
  if(options.viewport)await page.setViewportSize(options.viewport);
  await page.emulateMedia({colorScheme:options.colorScheme,reducedMotion:options.reducedMotion});
  const cdp=await page.context().newCDPSession(page);
  if(options.timezoneId)await cdp.send('Emulation.setTimezoneOverride',{timezoneId:options.timezoneId});
  if(options.deviceScaleFactor&&options.viewport){
    await cdp.send('Emulation.setDeviceMetricsOverride',{
      ...options.viewport,mobile:false,deviceScaleFactor:options.deviceScaleFactor
    });
  }
}

async function prepare(browser,main,opts,info,root){
  const context=browser.contexts()[0];
  const page=context.pages()[0]||await context.waitForEvent('page',{timeout:20000});
  await page.waitForURL(/app\.asar\/index\.html$/,{timeout:25000});
  const url=page.url();
  const files=verifyPackage(url,process.env,main);
  page.testMain=main;
  const session={context,page,url,files,main,root,info,visits:0,mode:'desktop',errors:[]};
  page.on('pageerror',error=>session.errors.push(error.message));
  page.on('crash',()=>session.errors.push('Packaged renderer crashed'));
  await confirm(page,session);
  await configureWindows(session);
  await view(page,opts);
  navigation(page,session);
  const restore=/fix(?:9-state|15-state-design)\.spec\.js$/.test(info.file);
  context.newPage=async()=>{
    const pending=context.waitForEvent('page',{timeout:12000});
    const visibleReport=info.file.endsWith('report-table-effects.spec.js');
    await main.evaluate(async(restore,visibleReport)=>{
      const req=process.mainModule.require.bind(process.mainModule);
      const {app,BrowserWindow}=req('electron');
      const preload=restore?req('node:path').join(app.getAppPath(),'preload.js'):undefined;
      const extra=new BrowserWindow({show:false,webPreferences:{
        sandbox:true,contextIsolation:true,nodeIntegration:false,preload,backgroundThrottling:false
      }});
      const windows=globalThis.mapperTest.windows||=new Set();
      windows.add(extra);
      extra.on('closed',()=>windows.delete(extra));
      await extra.loadURL('about:blank');
      if(visibleReport)extra.showInactive();
    },restore,visibleReport);
    const extra=await pending;
    extra.testMain=main;
    if(restore)extra.archived=session;
    await view(extra,opts);
    navigation(extra,session);
    return extra;
  };
  await context.route(/^https?:\/\//,route=>route.abort());
  if(info.file.endsWith('collection-kit.spec.js'))session.mode='artifact';
  return session;
}

function start(root){
  const profile=path.join(root,'profile');
  fs.mkdirSync(profile);
  const args=['--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
    '--inspect=127.0.0.1:0','--user-data-dir='+profile];
  const env={...process.env,TEMP:root,TMP:root,PORTABLE_PROFILE:profile};
  const launcher=spawn(env.EXE,args,{env,stdio:['ignore','pipe','pipe']});
  const exited=once(launcher,'close');
  const watch=monitor(launcher);
  const connection=connect(launcher,path.join(profile,'DevToolsActivePort'));
  return {launcher,exited,watch,connection};
}

async function evidence(session){
  const {page,info,files,visits,mode,errors}=session;
  assert.ok(visits>0,'Scenario did not load the packaged app');
  await confirm(page,session);
  assert.deepEqual(errors,[],'Unexpected errors in the packaged renderer');
  assert.equal(await session.main.evaluate(()=>globalThis.mapperTest.choices.size),0,'Desktop write still pending');
  const picks=await session.main.evaluate(()=>globalThis.mapperTest.picks);
  if(session.observingFiles)assert.equal(await session.main.evaluate(()=>globalThis.mapperTest.saved.length),0,'Unconsumed native save');
  assert.ok(!session.main.closed,'Packaged process disconnected');
  const record={...files,id:info.testId,nonce:process.env.MAPPER_EXE_UI,
    source:'app.asar/index.html',bridge:true,visits,mode,picks};
  await info.attach('archived-renderer',{body:Buffer.from(JSON.stringify(record)),contentType:'application/json'});
}

async function removeProfile(root,remove=fs.promises.rm,delay=require('node:timers/promises').setTimeout){
  assert.equal(path.dirname(root),path.resolve(os.tmpdir()));
  assert.match(path.basename(root),/^ui-[A-Za-z0-9]{6}$/);
  for(let attempt=0;;attempt++){
    try{
      await remove(root,{recursive:true,force:true});
      return;
    }catch(error){
      if(attempt>=20||!['EPERM','EBUSY','ENOTEMPTY','EACCES'].includes(error.code))throw error;
      await delay(Math.min(2000,150*(attempt+1)));
    }
  }
}

let started=false;
async function staggerFirstLaunch(index,delay=require('node:timers/promises').setTimeout){
  assert.ok(Number.isSafeInteger(index)&&index>=0&&index<24,'Unexpected EXE worker slot');
  if(started)return;
  started=true;
  await delay(index*350);
}

async function run(opts,use,info){
  assert.equal(process.platform,'win32');
  await staggerFirstLaunch(info.parallelIndex);
  assert.equal(digest(process.env.EXE),process.env.PORTABLE_SHA256);
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ui-'));
  const job=start(root);
  let main,session,browser;
  await runSession(async()=>{
    const connection = await job.connection;
    browser = connection.browser;
    main = await attachMain(job.launcher, connection.renderer);
    session=await prepare(browser,main,opts,info,root);
    try{await use(session);}
    finally{session.releaseClipboard?.();}
    await evidence(session);
  },()=>main?.close(),()=>shutdown(browser,job.launcher,job.exited,session),
  ()=>removeProfile(root),()=>job.watch.check());
}

function desktop(playwright){
  return playwright.test.extend({
    archivedApp:[async({viewport,colorScheme,timezoneId,deviceScaleFactor,contextOptions},use,info)=>{
      const reducedMotion = contextOptions.reducedMotion
      await run({viewport,colorScheme,timezoneId,deviceScaleFactor,reducedMotion},use,info);
    },{auto:true,timeout:120000}],
    context:async({archivedApp},use)=>use(archivedApp.context),
    page:async({archivedApp},use)=>use(archivedApp.page)
  });
}
module.exports={removeProfile,desktop,checkURL,verifyPackage,staggerFirstLaunch};
