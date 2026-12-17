const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const archive=require('./archive.cjs');
const {entries,verifyEntry}=require('./exe-ui.cjs');

const samples=48;
const metrics=['windowMs','quitMs','electronExitMs','launcherCleanupMs','launcherMs','queueMs'];

function distribution(values){
  assert.equal(values.length,samples,'Missing shutdown measurements');
  assert.ok(values.every(v=>Number.isSafeInteger(v)&&v>=0),'Invalid shutdown timing');
  const sorted=values.slice().sort((a,b)=>a-b);
  const middle=Math.floor(samples/2);
  const median=samples%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;
  return {median,p95:sorted[Math.ceil(samples*0.95)-1],max:sorted.at(-1)};
}

function summarize(rows,ids){
  assert.equal(new Set(ids).size,samples,'Expected distinct shutdown cases');
  assert.deepEqual(rows.map(r=>r.id).sort(),ids.slice().sort(),'Shutdown measurements differ from the cases');
  for(const row of rows){
    assert.ok(row.windowMs<=row.quitMs&&row.launcherMs<=15000,'Unsuccessful shutdown');
    assert.equal(row.quitMs+row.electronExitMs+row.launcherCleanupMs,row.launcherMs);
  }
  return Object.fromEntries(metrics.map(m=>[m,distribution(rows.map(r=>r[m]))]));
}

function measurements(folder,workers){
  const names=fs.readdirSync(folder);
  assert.ok(!names.some(name=>name.startsWith('failed-close-')),'Shutdown failed. See failed-close logs.');
  const files=names.filter(name=>/^exit-\d+\.jsonl$/.test(name));
  assert.equal(files.length,workers,'Not every worker recorded a shutdown');
  return files.flatMap(name=>fs.readFileSync(path.join(folder,name),'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line)));
}

function verify(folder,workers,files,nonce){
  const report=JSON.parse(fs.readFileSync(path.join(folder,'report.json'),'utf8'));
  assert.equal(report.config.metadata.actualWorkers,workers,'Wrong diagnostic worker count');
  assert.deepEqual(report.errors,[]);
  assert.equal(report.stats.expected,samples);
  for(const key of ['unexpected','flaky','skipped'])assert.equal(report.stats[key],0);
  const pairs=entries(report.suites);
  assert.equal(pairs.length,samples);
  const ids=pairs.map(pair=>verifyEntry(pair,files,nonce).id).sort();
  return {workers,ids,timings:summarize(measurements(folder,workers),ids)};
}

function measureBatch(workers,env,run){
  const name='shutdown-'+workers;
  const folder=path.join(process.env.MAPPER_EVIDENCE,name);
  fs.mkdirSync(folder);
  const nonce=randomUUID();
  run('wait-'+name,['-NoProfile','-NonInteractive','-File','tests/rc/idle.ps1'],{},'powershell.exe');
  const start=Date.now();
  run(name,[require.resolve('@playwright/test/cli'),'test','--config=tests/rc/shutdown.config.cjs',
    '--workers='+workers,'--output=test-results/'+name,'--update-snapshots=none'],
  {...env,MAPPER_WORKERS:String(workers),MAPPER_EVIDENCE:folder,MAPPER_EXE_UI:nonce,
    MAPPER_SHUTDOWN_COMPARE:'yes',MAPPER_REPLAY:'',AWS_MAPPER_LIVE_WORKSPACE:'1'});
  const durationMs=Date.now()-start;
  const files={exe:env.PORTABLE_SHA256,asar:env.MAPPER_ASAR,child:env.MAPPER_CHILD};
  return {...verify(folder,workers,files,nonce),durationMs};
}

function paired(checkIdentity,measure){
  const results=[];
  for(const workers of [1,24]){
    checkIdentity();
    try{results.push(measure(workers));}
    finally{checkIdentity();}
  }
  assert.deepEqual(results[0].ids,results[1].ids,'Worker counts exercised different cases');
  return results.map(({workers,timings,durationMs})=>({workers,timings,durationMs}));
}

function compare(base,env,run){
  function checkIdentity(){
    assert.equal(archive.digest(archive.location(base)),env.MAPPER_ARCHIVE,'7z changed during comparison');
    assert.equal(archive.digest(env.EXE),env.PORTABLE_SHA256,'EXE changed during comparison');
  }
  const results=paired(checkIdentity,workers=>measureBatch(workers,env,run));
  return {archive:env.MAPPER_ARCHIVE,exe:env.PORTABLE_SHA256,version:env.PORTABLE_VERSION,samples,results};
}

module.exports={samples,summarize,measurements,paired,compare};
