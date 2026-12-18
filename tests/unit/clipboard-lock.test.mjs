import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {reserveClipboard} from '../rc/exe-windows.cjs';

function temporaryDirectory(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'mapper-lock-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  return directory;
}

function denied(code){
  throw Object.assign(Error('mkdir failed'),{code,syscall:'mkdir'});
}

// Covers: tests/rc/exe-windows.cjs
test('Windows lock handoff requires successful creation after contention and a transient denial',async t=>{
  const directory=temporaryDirectory(t),session={},waits=[];
  const errors=['EEXIST','EPERM'];
  function mkdir(lock){
    assert.equal(session.releaseClipboard,undefined);
    if(errors.length)denied(errors.shift());
    fs.mkdirSync(lock);
  }
  await reserveClipboard(session,{directory,platform:'win32',mkdir,delay:async ms=>waits.push(ms)});
  assert.deepEqual(waits,[100,100]);
  assert.deepEqual(fs.readdirSync(directory),['exe-clipboard.lock']);
  session.releaseClipboard();
  assert.deepEqual(fs.readdirSync(directory),[]);
});

// Covers: tests/rc/exe-windows.cjs
test('lock denial preserves the filesystem error and never grants access past either limit',async()=>{
  for(const [platform,code,busy,expected] of [
    ['win32','EPERM',0,11],['win32','EPERM',299,300],
    ['linux','EPERM',0,1],['win32','ENOENT',0,1]
  ]){
    const session={};
    let attempts=0;
    const options={platform,mkdir:()=>denied(++attempts<=busy?'EEXIST':code),delay:async()=>{}};
    await assert.rejects(reserveClipboard(session,options),{code});
    assert.equal(session.releaseClipboard,undefined);
    assert.equal(attempts,expected);
  }
});

// Covers: tests/rc/exe-windows.cjs
test('24 contenders use one real clipboard lock exclusively and leave no lock behind',async t=>{
  const directory=temporaryDirectory(t);
  let owners=0,completed=0;
  async function useLock(){
    const session={};
    await reserveClipboard(session,{directory});
    owners++;
    try{
      await nextTurn();
      assert.equal(owners,1);
      completed++;
    }finally{
      owners--;
      session.releaseClipboard();
    }
  }
  const results=await Promise.allSettled(Array.from({length:24},useLock));
  for(const result of results)if(result.status==='rejected')throw result.reason;
  assert.equal(completed,24);
  assert.deepEqual(fs.readdirSync(directory),[]);
});
