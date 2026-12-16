import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import qa from '../electron/portable.cjs';
import handoff from '../electron/handoff.cjs';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';

function updateRuntime(env, configured) {
  const updater = new EventEmitter(), ipc = new Map(), dialogs = [], timers = [], calls = [], notices = [];
  const nodeRequire = createRequire(import.meta.url);
  let menu;
  updater.checkForUpdates = async () => {
    calls.push('check');
    updater.emit('update-not-available');
    return {isUpdateAvailable:false};
  };
  updater.downloadUpdate = async () => { calls.push('download'); };
  updater.quitAndInstall = () => calls.push('install');
  const electron = {
    app:{isPackaged:true,setName(){},on(){},commandLine:{appendSwitch(){}},
      getVersion:()=>'1.0.0',whenReady:()=>({then:start=>start()})},
    BrowserWindow:class {
      webContents={on(){},send:(...args)=>notices.push(args)};
      loadFile(){} on(){}
    },
    dialog:{showMessageBox:(_,options)=>dialogs.push(options)},
    Menu:{buildFromTemplate:t=>t,setApplicationMenu:t=>{menu=t;}},
    ipcMain:{handle(){},on:(name,fn)=>ipc.set(name,fn)}
  };
  const modules = {electron,'electron-updater':{autoUpdater:updater},
    fs:{promises:{},existsSync:file=>configured && file===join('/resources','app-update.yml')}};
  vm.runInNewContext(readFileSync('main.js','utf8'),{
    __dirname:process.cwd(),console,URL,Buffer,ArrayBuffer,
    process:{platform:'win32',resourcesPath:'/resources',env},
    require:name=>modules[name]??nodeRequire(name),setTimeout:fn=>timers.push(fn)
  });
  const manual=menu.find(m=>m.label==='Tools').submenu.find(i=>i.label?.startsWith('Check for Updates')).click;
  return {updater,ipc,manual,calls,dialogs,notices,start:()=>Promise.all(timers.map(run=>run()))};
}

// Covers: main.js
test('a failed installed update reports one safe error and allows a retry',async()=>{
  const app=updateRuntime({},true);
  const check=app.updater.checkForUpdates;
  app.updater.checkForUpdates=async()=>{
    const error=Error('ENOENT: synthetic/resources/app-update.yml');
    app.updater.emit('error',error);
    throw error;
  };
  await app.manual();
  assert.deepEqual(app.notices,[['update:error']]);
  assert.equal(app.dialogs.length,0);
  app.updater.checkForUpdates=check;
  await app.manual();
  assert.equal(app.dialogs.length,1);
  assert.match(app.dialogs[0].message,/latest version/i);
});

for(const [name,env,configured] of [
  ['portable',{PORTABLE_EXECUTABLE_FILE:'Mapper.exe'},false],
  ['portable with installer metadata',{PORTABLE_EXECUTABLE_DIR:'C:\\Apps'},true],
  ['unconfigured',{},false]
]) test(name+' copy skips automatic updates and explains manual replacement',async()=>{
  const app=updateRuntime(env,configured);
  await app.start();
  await app.manual();
  app.ipc.get('update:download')();
  app.ipc.get('update:install')();
  assert.deepEqual(app.calls,[]);
  assert.deepEqual(app.notices,[]);
  assert.equal(app.dialogs.length,1);
  assert.match(app.dialogs[0].message,/replace|newer copy/i);
  if(name.startsWith('portable'))assert.match(app.dialogs[0].message,/portable/i);
});

test('installed copy checks on startup and confirms only a successful manual check',async()=>{
  const app=updateRuntime({},true);
  await app.start();
  assert.equal(app.dialogs.length,0);
  await app.manual();
  assert.deepEqual(app.calls,['check','check']);
  assert.match(app.dialogs[0]?.message??'',/latest version/i);
});

function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'mapper portable '));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const exe=join(dir,qa.portable);
  const proof=join(dir,'portable.sha256');
  writeFileSync(join(dir,qa.setup),'installer');
  return {dir,exe,proof};
}

test('only the versioned portable EXE is launched and verified',t=>{
  const {dir,exe}=fixture(t);
  writeFileSync(exe,'candidate');
  const expected=createHash('sha256').update('candidate').digest('hex');
  let launches=0;
  qa.qualify(dir,true,item=>{
    assert.equal(item.exe,exe);
    assert.equal(item.hash,expected);
    launches++;
  });
  assert.equal(launches,1);
  assert.equal(qa.verifyRelease(dir),expected);
  writeFileSync(exe,'rebuilt');
  assert.throws(()=>qa.verifyRelease(dir),/differs/);
});

test('missing, stale or extra executables cannot qualify',t=>{
  const {dir,exe}=fixture(t);
  assert.throws(()=>qa.qualify(dir,true,assert.fail),/Unexpected/);
  writeFileSync(join(dir,'old.exe'),'old');
  writeFileSync(exe,'candidate');
  assert.throws(()=>qa.qualify(dir,true,assert.fail),/Unexpected/);
});

test('a launch failure invalidates a previous pass',t=>{
  const {dir,exe,proof}=fixture(t);
  writeFileSync(exe,'candidate');
  writeFileSync(proof,'old pass');
  assert.throws(()=>qa.qualify(dir,true,()=>{throw Error('window failed');}),/window failed/);
  assert.equal(existsSync(proof),false);
  assert.throws(()=>qa.verifyRelease(dir),/ENOENT/);
});

test('a change during execution cannot produce a passing checksum',t=>{
  const {dir,exe,proof}=fixture(t);
  writeFileSync(exe,'candidate');
  assert.throws(()=>qa.qualify(dir,true,()=>writeFileSync(exe,'other')),/changed during/);
  assert.equal(existsSync(proof),false);
});

// Covers: .github/workflows/release.yml scripts/test-packaged.cjs
test('Windows testing precedes release upload and the final digest check precedes publication',()=>{
  const yaml=readFileSync('.github/workflows/release.yml','utf8');
  const build=JSON.parse(readFileSync('package.json','utf8')).scripts['build:win'];
  assert.match(JSON.parse(readFileSync('package.json','utf8')).scripts.build,/--publish never && node tests\/electron\/portable\.cjs dist --host$/);
  assert.match(build,/electron-builder .*--publish never && npm run test:portable -- dist --release$/);
  assert.match(yaml,/npm run build:win[\s\S]*actions\/upload-artifact[\s\S]*dist\/portable\.sha256/);
  assert.match(yaml,/actions\/download-artifact[\s\S]*--verify-release[\s\S]*action-gh-release/);
  assert.match(readFileSync('.github/workflows/ci.yml','utf8'),/npm run build:win/);
});

test('an archived EXE needs a matching Windows result',t=>{
  const {dir,exe}=fixture(t);
  rmSync(join(dir,qa.setup));
  writeFileSync(exe,'archived');
  const hash=createHash('sha256').update('archived').digest('hex');
  assert.throws(()=>handoff.verifyHandoff(dir),/passing Windows/);
  assert.equal(handoff.verifyHandoff(dir,hash.toUpperCase()),hash);
  writeFileSync(exe,'different');
  assert.throws(()=>handoff.verifyHandoff(dir,hash),/differs/);
});
