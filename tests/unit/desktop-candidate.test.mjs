import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import {detachInspector} from '../rc/exe-windows.cjs';
import {shutdown,validateClose} from '../rc/native.cjs';

const source=name=>readFileSync(name,'utf8').replaceAll('\r\n','\n');
const require=createRequire(import.meta.url);

// Covers: tests/rc/exe-windows.cjs tests/rc/exe-fixture.cjs tests/rc/native.cjs
test('Windows teardown waits for the inspector handshake, then requires the EXE to exit normally',async()=>{
  const socket=new EventTarget();
  let complete=false;
  socket.readyState=1;
  socket.close=()=>{socket.readyState=2;};
  const pending=detachInspector(socket).then(()=>{complete=true;});
  await Promise.resolve();
  assert.equal(complete,false);
  socket.dispatchEvent(new Event('close'));
  await pending;
  assert.equal(complete,true);
  const fixture=source('tests/rc/exe-fixture.cjs');
  assert.match(fixture,/await runSession\([\s\S]*main\?\.close\(\)[\s\S]*shutdown\([\s\S]*removeProfile\(root\)[\s\S]*job\.watch\.check/);
  const browser={contexts:()=>[],close:async()=>{}};
  await assert.rejects(shutdown(browser,{exitCode:null},Promise.resolve()),/still running/);
  await assert.rejects(shutdown(browser,{exitCode:1},Promise.resolve()),/cleanly/);
  await shutdown(browser,{exitCode:0},Promise.resolve());
});

// Covers: tests/rc/qualify.cjs tests/rc/exe-fixture.cjs
test('real Windows dialogs precede parallel workers and secondary reports keep updating',()=>{
  const gate=source('tests/rc/qualify.cjs');
  assert.match(gate,/desktop:\(\)=>desktopChecks\(env\),\s+browser:browserChecks,\s+exeUI:/);
  const fixture=source('tests/rc/exe-fixture.cjs');
  assert.match(fixture,/new BrowserWindow\(\{show:false,webPreferences:\{\s*sandbox:true,contextIsolation:true,nodeIntegration:false,preload,backgroundThrottling:false/);
});

// Covers: tests/rc/exe-windows.cjs tests/rc/native.cjs tests/rc/exe-fixture.cjs tests/rc/close-window.ps1
test('only the verified main window receives normal Windows close after secondary pages and CDP disconnect',async t=>{
  const actions=[],fs=require('node:fs'),path=require('node:path');
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'close-'));
  const previous=process.env.MAPPER_EVIDENCE;
  process.env.MAPPER_EVIDENCE=root;
  t.after(()=>{
    if(previous===undefined)delete process.env.MAPPER_EVIDENCE;
    else process.env.MAPPER_EVIDENCE=previous;
    fs.rmSync(root,{recursive:true,force:true});
  });
  const page={isClosed:()=>false,close:()=>assert.fail('Closed primary renderer via CDP')};
  const extra={close:async()=>actions.push('extra')};
  const browser={contexts:()=>[{pages:()=>[page,extra]}],close:async()=>actions.push('disconnect')};
  const session={page,root,handle:'42',info:{testId:'test',workerIndex:1},main:{pid:321,closeWindow:async handle=>{
    assert.equal(handle,'42');
    actions.push('windows-close');
    const sent=Date.now();
    fs.writeFileSync(path.join(root,'window-closing'),'1');
    fs.writeFileSync(path.join(root,'window-ended.json'),JSON.stringify({closed:Date.now(),quit:Date.now(),code:0}));
    return {sent,appExited:Date.now(),exited:Date.now(),appCode:0,appPid:321,code:0,pid:123,queueMs:0};
  }}};
  await shutdown(browser,{exitCode:0,pid:123},Promise.resolve(),session);
  assert.deepEqual(actions,['extra','disconnect','windows-close']);
  assert.equal(JSON.parse(source(path.join(root,'exit-1.jsonl'))).id,'test');
  for(const invalid of [undefined,0,Date.now()+60000]){
    session.main.closeWindow=async()=>({sent:invalid});
    await assert.rejects(shutdown(browser,{exitCode:0},Promise.resolve(),session),/Invalid Windows close timestamp/);
  }
  session.main.closeWindow=async()=>{throw Error('Unexpected Mapper process');};
  await assert.rejects(shutdown(browser,{exitCode:0},Promise.resolve(),session),/Unexpected Mapper process/);
  const windows=source('tests/rc/exe-windows.cjs');
  assert.match(windows,/'-File',closeWindow/);
  const close=source('tests/rc/close-window.ps1');
  assert.match(close,/ParentProcessId -ne .*MAPPER_LAUNCHER[\s\S]*ExecutablePath -ne .*MAPPER_BINARY[\s\S]*::Request\(/);
  assert.match(close,/owner!=expected[\s\S]*!IsWindowVisible\(handle\)[\s\S]*!IsWindowEnabled\(handle\)[\s\S]*PostMessage\(handle,0x0010/);
  assert.doesNotMatch(close,/MainWindowHandle|CloseMainWindow/);
  assert.match(close,/!IsWindowEnabled\(handle\)[\s\S]*UtcNow\.ToUnixTimeMilliseconds\(\);\s*if \(!PostMessage[\s\S]*return sent;/);
  assert.match(windows,/return JSON\.parse\(stdout\)/);
  assert.match(close,/\$null=\$app\.Handle[\s\S]*\$sent=Send-MapperClose[\s\S]*\$app\.ExitTime/);
  assert.match(close,/\$result\.appCode=\$app\.ExitCode/);
  assert.match(close,/\$null=\$launcher\.Handle[\s\S]*\$sent=Send-MapperClose[\s\S]*\$launcher\.ExitTime/);
  assert.match(close,/\$gate\.WaitOne\(45000\)[\s\S]*\$sent=Send-MapperClose[\s\S]*finally[\s\S]*\$gate\.Release/);
  assert.match(windows,/handle:win\.getNativeWindowHandle\(\)\.readBigUInt64LE\(\)\.toString\(\)/);
  assert.match(source('tests/rc/exe-fixture.cjs'),/visibleReport=info.file.endsWith\('report-table-effects.spec.js'\)[\s\S]*if\(visibleReport\)extra.showInactive\(\)/);
});

// Covers: tests/rc/native.cjs tests/rc/exe-fixture.cjs
test('a failed Windows setup stays visible when multiple teardown steps fail',async()=>{
  const {runSession}=require('../rc/native.cjs');
  const failures=['attach','disconnect','exit'].map(message=>Error(message));
  const steps=failures.map(error=>async()=>{throw error;});
  let cleaned=false;
  await assert.rejects(runSession(...steps,()=>{cleaned=true;}),error=>{
    assert.deepEqual(error.errors,failures);
    assert.equal(error.message,'attach | cleanup: disconnect | cleanup: exit');
    return true;
  });
  assert.equal(cleaned,true);
  await assert.rejects(runSession(()=>{},steps[1]),error=>error===failures[1]);
});

// Covers: tests/rc/exe-fixture.cjs
test('only the first portable launch in a worker is staggered by its parallel slot',async()=>{
  const {staggerFirstLaunch}=require('../rc/exe-fixture.cjs');
  const calls=[];
  for(const slot of [-1,24,NaN])await assert.rejects(staggerFirstLaunch(slot),/worker slot/);
  for(let i=0;i<3;i++)await staggerFirstLaunch(23,ms=>calls.push(ms));
  assert.deepEqual(calls,[8050]);
  assert.match(source('tests/rc/exe-fixture.cjs'),/await staggerFirstLaunch\(info.parallelIndex\);\s*assert.equal\(digest\(process.env.EXE\)/);
});

// Covers: tests/rc/close-window.ps1
test('Windows rejects missing and unowned handles without sending a close request',()=>{
  const script=source('tests/rc/close-window.ps1');
  assert.match(script,/handle==IntPtr.Zero \|\| expected==0/);
  if(process.platform!=='win32')return;
  const check=script.slice(0,script.indexOf('function Send-MapperClose'))+[
    '$run=[guid]::NewGuid().ToString()',
    '$a=New-MapperCloseGate $run',
    '$b=New-MapperCloseGate $run',
    'try {',
    '  foreach($i in 1..3){if(!$a.WaitOne(0)){throw "Too few slots"}}',
    '  if($b.WaitOne(0)){throw "A fourth cleanup started"}',
    '  $null=$a.Release()',
    '  if(!$b.WaitOne(0)){throw "Slot was not released"}',
    '} finally { $a.Dispose(); $b.Dispose() }',
    '$rejected=0',
    'foreach($handle in 0,1){',
    "  $reason=@('Missing Mapper identity','Mapper window owner changed')[$handle]",
    '  try { [MapperClose]::Request([IntPtr]$handle,$PID) }',
    '  catch {',
    '    if ($_.Exception.GetBaseException().Message -ne $reason) { throw }',
    '    $rejected++',
    '    continue',
    '  }',
    "  throw 'Accepted an unsafe window'",
    '}',
    "if ($rejected -ne 2) { throw 'Incomplete ownership checks' }",
    "Write-Output 'Verified both rejections'"
  ].join('\n');
  const result=require('node:child_process').spawnSync('powershell.exe',
    ['-NoProfile','-NonInteractive','-Command',check],{encoding:'utf8',timeout:15000,windowsHide:true});
  assert.equal(result.status,0,result.stderr||'Windows ownership probe did not complete');
  assert.equal(result.stdout.trim(),'Verified both rejections');
});

// Covers: tests/rc/exe-windows.cjs tests/rc/native.cjs
test('window, Electron and portable launcher must all exit successfully within 15 seconds',()=>{
  const events={closed:500,quit:600,code:0};
  assert.deepEqual(validateClose(events,0,15000),{windowMs:500,quitMs:600,cleanupMs:14400});
  assert.throws(()=>validateClose({...events,quit:15001},0,15002),/exceeded 15s/);
  assert.throws(()=>validateClose(events,0,15001),/Portable exit exceeded 15s/);
  assert.throws(()=>validateClose({...events,closed:601},0,700),/exceeded 15s/);
  assert.throws(()=>validateClose({...events,code:1},0,700),/unsuccessful quit/);
  assert.throws(()=>validateClose({quit:30,code:0},0,700),/Missing shutdown event/);
  assert.match(source('tests/rc/exe-windows.cjs'),/win.once\('closed'[\s\S]*app.once\('quit'[\s\S]*fs.renameSync\(file\+'\.tmp',file\)/);
});

// Covers: tests/rc/native.cjs tests/rc/exe-windows.cjs tests/rc/close-window.ps1 tests/rc/exit-timing.cjs
test('Windows separates process exit from launcher cleanup and rejects late exits',t=>{
  const {recordClose}=require('../rc/native.cjs');
  const fs=require('node:fs'),path=require('node:path');
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'exit-clock-'));
  const previous=process.env.MAPPER_EVIDENCE;
  process.env.MAPPER_EVIDENCE=root;
  t.after(()=>{
    if(previous===undefined)delete process.env.MAPPER_EVIDENCE;
    else process.env.MAPPER_EVIDENCE=previous;
    fs.rmSync(root,{recursive:true,force:true});
  });
  fs.writeFileSync(path.join(root,'window-closing'),'1');
  fs.writeFileSync(path.join(root,'window-ended.json'),JSON.stringify({closed:20011,quit:20020,code:0}));
  const session={root,main:{pid:321},info:{workerIndex:7,testId:'boundaries'}};
  const good={sent:20000,appExited:20100,appPid:321,appCode:0,exited:35000,pid:123,code:0,queueMs:19000};
  const check=change=>recordClose(session,{pid:123},{...good,...change},0,38000);
  check({});
  assert.throws(()=>check({exited:35001}),/Portable exit exceeded 15s/);
  const late=JSON.parse(source(path.join(root,'failed-close-7.jsonl')));
  assert.deepEqual([late.appMs,late.launcherMs,late.launcherCleanupMs],[100,15001,14901]);
  assert.throws(()=>check({appPid:456}),/Wrong Mapper child/);
  assert.throws(()=>check({appCode:1}),/unsuccessful Mapper exit/);
  for(const appExited of [undefined,20019,35001])assert.throws(()=>check({appExited}));
  for(const bad of [{exited:undefined},{exited:19999},{exited:38001},{code:1},{pid:444},{queueMs:-1},{queueMs:0}]){
    assert.throws(()=>check(bad));
  }
  assert.deepEqual(JSON.parse(source(path.join(root,'exit-7.jsonl'))),
    {id:'boundaries',windowMs:11,quitMs:20,cleanupMs:14980,queueMs:19000,launcherMs:15000,
      electronExitMs:80,launcherCleanupMs:14900});
});

// Covers: tests/rc/native.cjs
test('startup tolerates an absent or writer-locked port file but reports access failures',()=>{
  const {readPortFile}=require('../rc/native.cjs');
  const fail=code=>()=>{throw Object.assign(Error(code),{code});};
  assert.equal(readPortFile('port',fail('EBUSY')),'');
  assert.equal(readPortFile('port',fail('ENOENT')),'');
  assert.throws(()=>readPortFile('port',fail('EACCES')),/EACCES/);
  assert.equal(readPortFile('port',()=>'ready'),'ready');
});

// Covers: tests/rc/native.cjs tests/rc/exe-fixture.cjs tests/rc/exe-windows.cjs
test('the inspector excludes the connected renderer port even after its file disappears',async t=>{
  const {connect}=require('../rc/native.cjs');
  const fs=require('node:fs'),path=require('node:path');
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'renderer-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'DevToolsActivePort');
  fs.writeFileSync(file,'12345\r\n/devtools/browser/fixture\r\n');
  const client={connectOverCDP:async url=>{
    fs.unlinkSync(file);
    assert.equal(url,'ws://127.0.0.1:12345/devtools/browser/fixture');
    return 'connected';
  }};
  assert.deepEqual(await connect({exitCode:null},file,client),{browser:'connected',renderer:'12345'});
  assert.match(source('tests/rc/exe-fixture.cjs'),/attachMain\(job.launcher, connection.renderer\)/);
  const windows=source('tests/rc/exe-windows.cjs');
  assert.doesNotMatch(windows,/DevToolsActivePort/);
  assert.match(windows,/assert.notEqual\(port,renderer\)/);
});

// Covers: main.js preload.js
test('desktop kit saves exact bytes through a fixed source, supports cancel and surfaces write errors',async()=>{
  let bridge,selection=null,fail=false,reads=0;
  const calls=new Map(),writes=[];
  const zip=Buffer.from([80,75,3,4,0,255]);
  const electron={
    app:{setName(){},commandLine:{appendSwitch(){}},on(){},whenReady:()=>({then(){}})},
    BrowserWindow:{getAllWindows:()=>[]},Menu:{},shell:{},
    dialog:{showSaveDialog:async(_window,options)=>{
      assert.equal(options.defaultPath,'aws-mapper-export-kit.zip');
      return {filePath:selection,canceled:!selection};
    }},
    ipcMain:{handle:(key,fn)=>calls.set(key,fn),on(){}},
    contextBridge:{exposeInMainWorld:(_,api)=>{bridge=api;}},
    ipcRenderer:{invoke:(key,...args)=>calls.get(key)({},...args),on(){}}
  };
  const io={
    readFile:async file=>{
      assert.equal(file,require('node:path').join('app.asar','dist','aws-mapper-export-kit.zip'));
      reads++;
      return zip;
    },
    writeFile:async(file,bytes)=>{
      if(fail)throw Error('disk full');
      writes.push({file,bytes});
    }
  };
  const load=name=>{
    if(name==='electron')return electron;
    if(name==='electron-updater')return {autoUpdater:{}};
    if(['fs/promises','node:fs/promises'].includes(name))return io;
    if(['fs','node:fs'].includes(name))return {...require(name),promises:io};
    return require(name);
  };
  for(const file of ['main.js','preload.js']){
    vm.runInNewContext(source(file),{require:load,__dirname:'app.asar',process,console,URL,Buffer,setTimeout,clearTimeout});
  }
  assert.equal(await bridge.saveCollectionKit(),null);
  assert.equal(reads,0);
  selection='chosen.zip';
  fail=true;
  await assert.rejects(bridge.saveCollectionKit(),/disk full/);
  assert.deepEqual(writes,[]);
  fail=false;
  assert.equal(await bridge.saveCollectionKit('untrusted.zip'),selection);
  assert.deepEqual(writes,[{file:selection,bytes:zip}]);
});

// Covers: tests/rc/desktop-reference.cjs tests/rc/desktop-reference.json
test('desktop comparisons use a pinned independent image and never replace it with test output',async t=>{
  const {stageReference}=await import('../rc/desktop-reference.cjs');
  const fs=require('node:fs'),path=require('node:path');
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ref-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const info={snapshotPath:name=>path.join(root,name)};
  const bytes=fs.readFileSync('logo.png');
  const hash=require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  const file=path.join(root,hash+'.png');
  const stage=()=>stageReference('sample',hash,root,info);
  assert.throws(stage,/ENOENT/);
  fs.writeFileSync(file,'different');
  assert.throws(stage,assert.AssertionError);
  fs.writeFileSync(file,bytes);
  assert.throws(()=>stageReference('../outside',hash,root,info));
  assert.throws(()=>stageReference('sample','../bad',root,info));
  assert.equal(stage(),'desktop-sample.png');
  assert.deepEqual(fs.readFileSync(info.snapshotPath('desktop-sample.png')),bytes);
  assert.throws(stage,/EEXIST/);
  const manifest=require('../rc/desktop-reference.json');
  assert.deepEqual(Object.keys(manifest).sort(),[
    'appsummary','budr','classification','dependency-dialog','dependency-dialog-alt','dependency-map-highlight',
    'dependency-map-highlight-alt','dependency-map-keyboard',
    'firewall','iam','inventory','posture','selected-lower-subnet-contrast','welcome'
  ]);
  assert.equal(new Set(Object.values(manifest)).size,Object.keys(manifest).length);
  for(const digest of Object.values(manifest))assert.match(digest,/^[0-9a-f]{64}$/);
});
