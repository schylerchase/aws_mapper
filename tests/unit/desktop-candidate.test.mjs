import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import {detachInspector} from '../rc/exe-windows.cjs';
import {shutdown} from '../rc/native.cjs';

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
  assert.match(fixture,/await main\?\.close\(\)[\s\S]*await shutdown\([\s\S]*finally\{await removeProfile/);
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
