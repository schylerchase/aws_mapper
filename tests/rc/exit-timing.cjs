const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

function validateClose({closed,quit,code},start,finished){
  assert.ok([closed,quit,start,finished].every(Number.isSafeInteger),'Missing shutdown event');
  assert.equal(code,0,'Electron reported an unsuccessful quit');
  assert.ok(closed>=start&&closed<=quit&&quit-start<=15000,'Window or Electron quit exceeded 15s');
  assert.ok(quit<=finished,'Invalid shutdown order');
  assert.ok(finished-start<=15000,'Portable exit exceeded 15s');
  return {windowMs:closed-start,quitMs:quit-start,cleanupMs:finished-quit};
}

function writeExit(session,label,values){
  const {testId:id,workerIndex}=session.info;
  assert.ok(Number.isSafeInteger(workerIndex)&&workerIndex>=0);
  const output=path.join(process.env.MAPPER_EVIDENCE,label+'-'+workerIndex+'.jsonl');
  fs.appendFileSync(output,JSON.stringify({id,...values})+'\n');
}

function closeTimings(session,launcher,record,before,now){
  const {sent,exited,pid,code,queueMs,appPid,appExited,appCode}=record;
  assert.ok(Number.isSafeInteger(sent)&&sent>=before&&sent<=now,'Invalid Windows close timestamp');
  assert.ok(Number.isSafeInteger(queueMs)&&queueMs>=0&&queueMs<=sent-before+20,'Invalid cleanup queue time');
  assert.ok(sent-before-queueMs<=15000,'Windows close helper exceeded 15s');
  assert.ok(Number.isSafeInteger(pid)&&pid>0&&pid===launcher.pid,'Wrong portable launcher');
  assert.ok(Number.isSafeInteger(appPid)&&appPid>0&&appPid!==pid&&appPid===session.main.pid,'Wrong Mapper child');
  assert.ok(exited!==undefined,'Portable exit exceeded 15s and did not drain');
  assert.ok(Number.isSafeInteger(exited)&&exited>=sent&&exited<=now,'Invalid Windows exit timestamp');
  assert.ok(Number.isSafeInteger(appExited)&&appExited>=sent&&appExited<=exited,'Invalid Mapper exit timestamp');
  assert.equal(appCode,0,'Windows reported an unsuccessful Mapper exit');
  assert.equal(code,0,'Windows reported an unsuccessful portable exit');
  const file=path.join(session.root,'window-ended.json');
  assert.ok(fs.existsSync(path.join(session.root,'window-closing')),'Mapper did not receive the close request');
  assert.ok(fs.existsSync(file),'Mapper received close but did not record quit within 15s');
  const events=JSON.parse(fs.readFileSync(file,'utf8'));
  const times=validateClose(events,sent,exited);
  const electronExitMs=appExited-events.quit;
  const launcherCleanupMs=exited-appExited;
  assert.ok(electronExitMs>=0,'Mapper process exited before quit');
  return {...times,queueMs,launcherMs:exited-sent,electronExitMs,launcherCleanupMs};
}

function recordClose(session,launcher,record,before,now=Date.now()){
  let times;
  try{
    times=closeTimings(session,launcher,record||{},before,now);
  }catch(error){
    const {sent,exited,appExited,code,appCode,queueMs}=record||{};
    const elapsed=time=>Number.isSafeInteger(time)&&Number.isSafeInteger(sent)?time-sent:null;
    writeExit(session,'failed-close',{reason:error.message,queueMs,appCode,code,
      appMs:elapsed(appExited),launcherMs:elapsed(exited),
      launcherCleanupMs:Number.isSafeInteger(exited)&&Number.isSafeInteger(appExited)?exited-appExited:null});
    throw error;
  }
  writeExit(session,'exit',times);
}

module.exports={validateClose,recordClose};
