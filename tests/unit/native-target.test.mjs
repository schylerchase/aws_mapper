import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {packagedWindow} from '../rc/native-target.cjs';
import {closeWithin} from '../rc/native.cjs';

// Covers: tests/rc/native.cjs
test('a blocked native dialog cannot hang cleanup or hide a close failure',async()=>{
  await closeWithin(Promise.resolve());
  await assert.rejects(closeWithin(Promise.reject(Error('underlying error'))),/underlying error/);
  await assert.rejects(closeWithin(new Promise(()=>{}),10),/Timed out closing Mapper automation/);
});

function fixture(){
  const calls=[];
  const exe=path.resolve('Mapper.exe'),binary=path.resolve('child.exe');
  const url='file:///fixture/resources/app.asar/index.html';
  const run=opts=>{
    const win={isVisible:()=>true,isEnabled:()=>true,webContents:{getURL:()=>url},
      getNativeWindowHandle:()=>Buffer.from([22,0,0,0,0,0,0,0])};
    const update={label:'Check for Updates...',enabled:!opts.disabled,visible:!opts.hidden,
      click(item,target){
        assert.equal(item,update);
        assert.equal(target,win);
        calls.push(item.label);
        return new Promise(()=>{});
      }};
    const tools={label:'Tools',enabled:true,visible:true,submenu:{items:opts.duplicate?[update,update]:[update]}};
    const electron={app:{isPackaged:!opts.dev,getVersion:()=> '2.8.43'},
      Menu:{getApplicationMenu:()=>({items:opts.missing?[]:[tools]})},
      BrowserWindow:{getAllWindows:()=>opts.extra?[win,win]:[win]}};
    const process={pid:42,execPath:binary,env:{PORTABLE_EXECUTABLE_FILE:exe},
      mainModule:{require:name=>name==='electron'?electron:path}};
    const command=vm.runInNewContext('('+packagedWindow.toString()+')',{process});
    return command({exe,binary,url,version:'2.8.43',child:42,handle:'22',...opts});
  };
  return {calls,invoke:run};
}

// Covers: tests/rc/native-target.cjs tests/rc/native.cjs
test('only the enabled, unique update menu command in the packaged app is invoked',()=>{
  const {calls,invoke}=fixture();
  assert.equal(invoke({handle:undefined}),'22');
  assert.throws(()=>invoke({duplicate:true}),/Unavailable menu/);
  assert.throws(()=>invoke({handle:'23'}),/window changed/);
  for(const key of ['disabled','hidden','missing'])assert.throws(()=>invoke({[key]:true}),/Unavailable menu/);
  assert.deepEqual(calls,[]);
  assert.equal(invoke({}),'22','must return before the native modal resolves');
  assert.deepEqual(calls,['Check for Updates...']);
});

// Covers: tests/rc/native-target.cjs tests/rc/native.cjs
test('a changed package, process, URL, or second window cannot receive a command',()=>{
  const {calls,invoke}=fixture();
  for(const change of [{dev:true},{extra:true},{child:99},{version:'1.0.0'},
      {url:'about:blank'},{binary:'other.exe'},{exe:'other.exe'}]){
    assert.throws(()=>invoke(change),/Wrong native/);
  }
  assert.deepEqual(calls,[]);
  const native=readFileSync('tests/rc/native.cjs','utf8');
  assert.match(native,/main=await attachMain\(launcher,connection.renderer\)[\s\S]*main\?\.close\(\),\(\)=>shutdown\(/);
  assert.match(native,/--inspect=127\.0\.0\.1:0/);
  assert.match(readFileSync('tests/rc/native-target.cjs','utf8'),/verifyPackage\(url,env,main\)/);
});
