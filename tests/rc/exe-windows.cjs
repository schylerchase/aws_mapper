const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {setTimeout:sleep}=require('node:timers/promises');
const execute=require('node:util').promisify(require('node:child_process').execFile);
const childCheck=String.raw`
$ErrorActionPreference='Stop'
$child = @(Get-CimInstance Win32_Process -Filter ("ParentProcessId="+[int]$env:MAPPER_LAUNCHER+" AND Name='AWS Network Mapper.exe'"))
if ($child.Count -ne 1) { throw 'Expected one child of the verified EXE' }
$app=$child[0]
$digest=(Get-FileHash -LiteralPath $app.ExecutablePath).Hash
if ($digest -ne $env:MAPPER_CHILD) { throw 'Wrong running child' }
$ports=@(Get-NetTCPConnection -OwningProcess $app.ProcessId -State Listen -LocalAddress 127.0.0.1 |
  Where-Object LocalPort -ne ([int]$env:MAPPER_RENDERER))
if ($ports.Count -ne 1) { throw 'Expected one private inspector' }
@{port=$ports[0].LocalPort; binary=$app.ExecutablePath; child=$digest.ToLowerInvariant(); pid=$app.ProcessId} | ConvertTo-Json -Compress
`;

async function inspectorAddress(launcher,profile){
  const renderer=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0];
  assert.match(renderer,/^\d+$/);
  const env={...process.env,MAPPER_LAUNCHER:String(launcher.pid),MAPPER_RENDERER:renderer};
  const {stdout}=await execute('powershell.exe',['-NoProfile','-NonInteractive','-Command',childCheck],
    {env,windowsHide:true,timeout:25000});
  const {port:listener,binary,child,pid}=JSON.parse(stdout);
  assert.ok(Number.isSafeInteger(pid)&&pid>0);
  const port=String(listener);
  assert.match(port,/^\d+$/);
  assert.notEqual(port,renderer);
  const origin='127.0.0.1:'+port;
  const result=await fetch('http://'+origin+'/json/list',{redirect:'error',signal:AbortSignal.timeout(4000)});
  const targets=(await result.json()).filter(t=>t.type==='node');
  assert.equal(targets.length,1);
  const url=new URL(targets[0].webSocketDebuggerUrl);
  assert.ok(url.protocol==='ws:'&&url.host===origin&&launcher.exitCode===null);
  return {url,binary,child,pid};
}

function evaluator(socket){
  let next=0;
  const calls=new Map();
  socket.onmessage=({data})=>{
    const {id,result,error}=JSON.parse(data);
    const call=calls.get(id);
    if(!call)return;
    calls.delete(id);
    clearTimeout(call.timer);
    if(error||result.exceptionDetails)return call.reject(Error(error?.message||result.exceptionDetails.text));
    call.resolve(result.result.value);
  };
  return (fn,...args)=>new Promise((resolve,reject)=>{
    const id=++next;
    const timer=setTimeout(()=>{calls.delete(id);reject(Error('Timed out waiting for Electron main process'));},15000);
    calls.set(id,{resolve,reject,timer});
    const expression='('+fn.toString()+')(...'+JSON.stringify(args)+')';
    socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true}}));
  });
}

async function detachInspector(socket){
  if(socket.readyState===3)return;
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Inspector did not detach before shutdown')),5000);
    socket.addEventListener('close',()=>{
      clearTimeout(timer);
      resolve();
    },{once:true});
    if(socket.readyState!==2)socket.close();
  });
}
const closeWindow=String.raw`
$ErrorActionPreference='Stop'
$child=Get-CimInstance Win32_Process -Filter ("ProcessId="+[int]$env:MAPPER_CHILD_PID)
if (!$child -or $child.ParentProcessId -ne [int]$env:MAPPER_LAUNCHER -or
    $child.ExecutablePath -ne $env:MAPPER_BINARY) { throw 'Unexpected Mapper process' }
$app=Get-Process -Id $child.ProcessId -ErrorAction Stop
$expected=[int64]$env:MAPPER_WINDOW
if ($expected -le 0) { throw 'Missing Mapper window' }
$deadline=[DateTime]::UtcNow.AddSeconds(2)
while ($app.MainWindowHandle.ToInt64() -ne $expected -and [DateTime]::UtcNow -lt $deadline) {
  Start-Sleep -Milliseconds 50; $app.Refresh()
}
if ($app.MainWindowHandle.ToInt64() -ne $expected) { throw 'Mapper main window changed' }
if (!$app.Responding -or !$app.CloseMainWindow()) { throw 'Mapper refused normal close' }
`;

async function closeVerifiedWindow(launcher,pid,binary,handle){
  assert.equal(launcher.exitCode,null,'Launcher exited before close');
  assert.match(handle,/^[1-9]\d*$/);
  const env={...process.env,MAPPER_WINDOW:handle,MAPPER_CHILD_PID:String(pid),MAPPER_LAUNCHER:String(launcher.pid),MAPPER_BINARY:binary};
  await execute('powershell.exe',['-NoProfile','-NonInteractive','-Command',closeWindow],
    {env,windowsHide:true,timeout:15000});
}

async function attachMain(launcher,profile){
  const {url,binary,child,pid}=await inspectorAddress(launcher,profile);
  const socket=new WebSocket(url);
  await new Promise((resolve,reject)=>{
    socket.onopen=resolve;
    socket.onerror=()=>reject(Error('Loopback inspector connection failed'));
  });
  const evaluate=evaluator(socket);
  return {evaluate,binary,child,pid,close:()=>detachInspector(socket),get closed(){return socket.readyState!==1;},
    closeWindow:handle=>closeVerifiedWindow(launcher,pid,binary,handle)};
}

// Executed in the verified disposable Electron process. Only select paths.
// Keep the production preload, IPC handlers, serialization and disk writes.
function watchWrites(io,state){
  const original=io.writeFile.bind(io);
  io.writeFile=async(file,...args)=>{
    const name=state.choices.get(file);
    if(!name)return original(file,...args);
    try{
      const result=await original(file,...args);
      state.saved.push({file,name,status:'completed'});
      return result;
    }catch(error){
      state.saved.push({file,name,status:'failed'});
      throw error;
    }finally{state.choices.delete(file);}
  };
}

function fileChoices(root,expected){
  const req=process.mainModule.require.bind(process.mainModule);
  const {app,dialog,BrowserWindow,shell}=req('electron');
  const path=req('node:path'),fs=req('node:fs');
  if(path.resolve(process.env.PORTABLE_EXECUTABLE_FILE)!==path.resolve(expected))throw Error('Wrong launcher');
  const windows=BrowserWindow.getAllWindows();
  if(windows.length!==1||!app.isPackaged)throw Error('Unexpected app window');
  const win=windows[0],session=win.webContents.session;
  const state={picks:0,choices:new Map(),saved:[],pending:[],external:[],serial:0,win};
  globalThis.mapperTest=state;
  let closed;
  win.once('close',()=>fs.writeFileSync(path.join(root,'window-closing'),'1',{flag:'wx'}));
  win.once('closed',()=>{closed=Date.now();});
  app.once('quit',(_event,code)=>{
    const file=path.join(root,'window-ended.json');
    fs.writeFileSync(file+'.tmp',JSON.stringify({closed,quit:Date.now(),code}),{flag:'wx'});
    fs.renameSync(file+'.tmp',file);
  });
  shell.openExternal=async url=>{state.external.push(url);};
  const destination=name=>{
    if(!name||path.basename(name)!==name||/[\\/:]/.test(name))throw Error('Unsafe suggested name');
    const folder=path.join(root,'save-'+(++state.serial));
    fs.mkdirSync(folder);
    return path.join(folder,name);
  };
  dialog.showOpenDialog=(_win,opts)=>new Promise(resolve=>{
    state.picks++;
    state.pending.push({resolve,directory:opts.properties.includes('openDirectory')});
  });
  dialog.showSaveDialog=async(_win,opts)=>{
    state.picks++;
    const filePath=destination(opts.defaultPath);
    state.choices.set(filePath,opts.defaultPath);
    return {canceled:false,filePath};
  };
  session.on('will-download',(_event,item)=>{
    const name=item.getFilename(),file=destination(name);
    item.setSavePath(file);
    item.once('done',(_,status)=>state.saved.push({file,name,status}));
  });
  return {app:app.getAppPath(),exe:process.execPath,handle:win.getNativeWindowHandle().readBigUInt64LE().toString()};
}

function selectedFile(root,choice,dir){
  if(typeof choice==='string'){
    const file = fs.realpathSync(choice);
    const allowed=[process.cwd(),root].some(base=>{
      const relative = path.relative(fs.realpathSync(base), file);
      return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
    });
    assert.ok(allowed,'Untrusted file selection');
    assert.equal(fs.statSync(file).isDirectory(),dir);
    return file;
  }
  const {name,buffer}=choice;
  assert.equal(path.basename(name), name);
  assert.ok(!dir&&Buffer.isBuffer(buffer)&&!/[:\\/]/.test(name));
  const file=path.join(fs.mkdtempSync(path.join(root,'open-')),name);
  fs.writeFileSync(file,buffer,{flag:'wx'});
  return file;
}

function selection({main,root},directory){
  return {isMultiple:()=>false,setFiles:async input=>{
    const choice=Array.isArray(input)?input:[input];
    assert.ok(choice.length<=1);
    const file=choice.length?selectedFile(root,choice[0],directory):null;
    await main.evaluate(file=>{
      const item=globalThis.mapperTest.pending.shift();
      item.resolve({canceled:!file,filePaths:file?[file]:[]});
    },file);
  }};
}

async function waitForChoice(session,timeout){
  const {page,main}=session;
  let chooser;
  const found=item=>{chooser=item;};
  page.on('filechooser',found);
  const deadline=Date.now()+timeout;
  try{
    while(Date.now()<deadline){
      if(chooser)return chooser;
      const dir=await main.evaluate(()=>globalThis.mapperTest.pending[0]?.directory);
      if(typeof dir==='boolean')return selection(session,dir);
      await sleep(50);
    }
    throw Error('No Windows selection or DOM file chooser');
  }finally{page.off('filechooser',found);}
}

async function completedFile(root,{name,file,status}){
  assert.equal(path.basename(name),name);
  assert.equal(path.basename(file),name);
  assert.ok(file.startsWith(root+path.sep));
  assert.equal(status,'completed','Desktop write did not finish');
  assert.ok(fs.statSync(file).size > 0, 'Missing desktop export');
  return {path:async()=>file,suggestedFilename:()=>name,failure:async()=>null};
}

async function waitForSave(session,timeout){
  const deadline=Date.now()+timeout;
  while(Date.now()<deadline){
    const item=await session.main.evaluate(()=>globalThis.mapperTest.saved.shift());
    if(item){
      const download=await completedFile(session.root,item);
      session.page.emit('download',download);
      return download;
    }
    await sleep(50);
  }
  throw Error('No file exported by the packaged application');
}

function watchWritesInMain(){
  // The observer must run beside Electron's own fs.promises.writeFile.
  return {toString:()=> '()=>('+watchWrites.toString()+')(process.mainModule.require("fs").promises,globalThis.mapperTest)'};
}

async function reserveClipboard(session){
  if(session.releaseClipboard)return;
  const lock=path.resolve('test-results','exe-clipboard.lock');
  for(let i=0;i<300;i++){
    try{
      fs.mkdirSync(lock);
      session.releaseClipboard=()=>fs.rmdirSync(lock);
      return;
    }catch(error){
      if(error.code!=='EEXIST')throw error;
      await sleep(100);
    }
  }
  throw Error('Clipboard busy');
}

function grantClipboard(session,permissions,grant){
  assert.equal(session.page.url(),session.url);
  assert.ok(session.url.endsWith('/resources/app.asar/index.html'));
  const pages=session.context.pages();
  assert.ok(pages.length===1&&pages[0]===session.page,'Expected only the verified window');
  assert.ok(permissions.length&&permissions.every(p=>['clipboard-read','clipboard-write'].includes(p)));
  // file: is an opaque origin. This context belongs to one isolated EXE profile.
  return grant(permissions);
}

async function configureWindows(session){
  const {page,context,main,root}=session;
  const identity=await main.evaluate(fileChoices,root,process.env.EXE);
  session.handle=identity.handle;
  await main.evaluate(watchWritesInMain());
  const {fileURLToPath}=require('node:url');
  assert.equal(path.resolve(identity.app,'index.html'),path.resolve(fileURLToPath(session.url)));
  assert.equal(path.relative(identity.exe,main.binary),'');
  const on=page.on.bind(page);
  page.on=(event,listener)=>{
    if(event==='download')session.observingFiles=true;
    return on(event,listener);
  };
  const wait=page.waitForEvent.bind(page);
  page.waitForEvent=(kind,opts)=>{
    if(kind==='download')return waitForSave(session,opts?.timeout||20000);
    if(kind==='filechooser')return waitForChoice(session,opts?.timeout||20000);
    return wait(kind,opts);
  };
  const grant=context.grantPermissions.bind(context);
  context.grantPermissions=async(permissions,options)=>{
    if(!permissions.some(p=>p.startsWith('clipboard-')))return grant(permissions,options);
    await reserveClipboard(session);
    return grantClipboard(session,permissions,grant);
  };
  page.archived=session;
}

module.exports={detachInspector,grantClipboard,watchWrites,attachMain,configureWindows,selectedFile,completedFile};
