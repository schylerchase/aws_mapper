import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {stageCommand} from '../rc/qualify.cjs';

function command(stage,script,...args){
  return stageCommand(stage,process.execPath,['-e',script,...args],{EXE:'verified.exe'});
}

function isRunning(pid){
  try{process.kill(pid,0);return true;}
  catch(error){if(error.code==='ESRCH')return false;throw error;}
}

// Covers: tests/rc/qualify.cjs tests/rc/stage-job.ps1
test('isolated supervisors wrap browser and every archived stage, including the first replay',()=>{
  const args=['a b','"test"','--workers=24'];
  for(const name of ['replay','exe-ui','native','portable','desktop','scan','browser','shutdown-24']){
    const [exe,flags]=stageCommand(name,'node',args,name==='browser'?{}:{EXE:'verified.exe'});
    assert.equal(exe,'pwsh.exe');
    assert.match(flags.at(-2),/stage-job\.ps1$/);
    assert.deepEqual(JSON.parse(flags.at(-1)),['node',...args]);
  }
  assert.deepEqual(stageCommand('unit','node',args,{}),['node',args]);
});

const options={encoding:'utf8',windowsHide:true,timeout:25000};
// Default Node children already die with their parent on Windows. Exercise the outer job instead.
const interruptedWorker=`
  const child=require('node:child_process').spawn(process.execPath,
    ['-e','setTimeout(()=>{},30000)'],{stdio:'ignore',windowsHide:true,detached:true});
  child.unref();
  console.log(child.pid);
  process.exitCode=Number(process.argv[1]);
`;

// Covers: tests/rc/qualify.cjs tests/rc/stage-job.ps1
if(process.platform==='win32')test('Windows supervisor preserves output, arguments and clean exit',()=>{
  const value='two words "with quotes"';
  const result=spawnSync(...command('exe-ui','console.log(process.argv[1])',value),options);
  assert.equal(result.status,0,result.error?.message||result.stderr);
  assert.equal(result.stdout.trim(),value);
});

// Covers: tests/rc/qualify.cjs tests/rc/stage-job.ps1
if(process.platform==='win32')test('an interrupted worker cannot leak descendants or turn a dirty exit into success',async t=>{
  const unrelated=spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{stdio:'ignore',windowsHide:true});
  t.after(()=>unrelated.kill());
  for(const code of [17,0]){
    const result=spawnSync(...command('replay',interruptedWorker,String(code)),options);
    assert.equal(result.status,code || 1,result.error?.message||result.stderr);
    assert.match(result.stderr,/remaining processes/);
    const pid=Number(result.stdout.trim());
    assert.ok(Number.isSafeInteger(pid)&&pid>0);
    for(let i=0;i<30&&isRunning(pid);i++)await delay(100);
    assert.equal(isRunning(pid),false,'Interrupted stage left a child running');
    assert.equal(isRunning(unrelated.pid),true);
  }
});
