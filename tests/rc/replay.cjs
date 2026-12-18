const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {entries,execute,verifyEntry,saveResults}=require('./exe-ui.cjs');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));

function reports(parent,current){
  const result=[];
  for(const item of fs.readdirSync(parent,{withFileTypes:true})){
    if(!item.isDirectory()||!/^[0-9a-f]{32}$/i.test(item.name)||item.name===current)continue;
    const dir=path.join(parent,item.name);
    for(const part of ['','replay']){
      const root=path.join(dir,part);
      if(!fs.existsSync(root)||!fs.lstatSync(root).isDirectory())continue;
      const file=path.join(root,'exe-scenarios.json');
      if(!fs.existsSync(file))continue;
      const stat=fs.lstatSync(file);
      assert.ok(stat.isFile(),'Unexpected NASA results file');
      result.push({file,full:!part,time:stat.mtimeMs});
    }
  }
  return result.sort((a,b)=>b.time-a.time);
}

function isFullHistory(file,rows){
  if(rows.length<605||new Set(rows.map(row=>row.id)).size!==rows.length)return false;
  const timing=path.join(path.dirname(file),'timing.jsonl');
  if(!fs.existsSync(timing))return false;
  assert.ok(fs.lstatSync(timing).isFile(),'Invalid NASA stage history');
  return fs.readFileSync(timing,'utf8').trim().split(/\r?\n/).filter(Boolean)
    .some(line=>JSON.parse(line).name==='exe-ui');
}

function isFailure(row){
  if(row.status==='skipped'||row.result?.every(r=>['skipped','interrupted'].includes(r.status)))return false;
  return row.status!=='expected'||row.result?.length!==1||row.result[0].status!=='passed';
}

function repeatedFailures(rows,previousIds){
  const known=new Set(previousIds);
  return rows.filter(row=>known.has(row.id)&&isFailure(row)).length;
}

function previous(current,files){
  const failed=new Set(),known=new Set();
  for(const item of fs.readdirSync(path.dirname(current),{withFileTypes:true})){
    if(!item.isDirectory()||!/^[a-f0-9]{32}$/i.test(item.name))continue;
    const stamp=path.join(path.dirname(current),item.name,'blocked.json');
    if(!fs.existsSync(stamp))continue;
    assert.ok(fs.lstatSync(stamp).isFile());
    const inputs=read(stamp);
    if(inputs.commit===files.commit&&(inputs.archive===files.archive||inputs.exe===files.exe))
      throw Error('Unchanged failed candidate. Stop and diagnose before another run.');
  }
  for(const {file,full:rootReport} of reports(path.dirname(current),path.basename(current))){
    const rows=read(file);
    assert.ok(Array.isArray(rows)&&rows.length,'Incomplete NASA history');
    const full=rootReport&&isFullHistory(file,rows);
    for(const row of rows){
      assert.match(row.id,/^[a-zA-Z0-9-]+$/);
      if(full)known.add(row.id);
      if(isFailure(row))failed.add(row.id);
    }
    if(full)break;
  }
  return {failed:[...failed],known:[...known]};
}

function selectTests(specs,history,workers){
  assert.ok([12,24].includes(workers));
  const available=new Map(specs.map(s=>[s.id,s.file]));
  assert.ok(available.size===specs.length&&specs.length>=605,'Incomplete EXE discovery');
  const known=new Set(history.known);
  const failed=history.failed.filter(id=>available.has(id));
  const added=known.size?specs.filter(s=>!known.has(s.id)).map(s=>s.id):[];
  const selected=new Set([...failed,...added]);
  const files=new Set([...selected].map(id=>available.get(id)));
  for(const {id,file} of specs){
    if(selected.size>=3*workers&&files.size>=workers)break;
    if(!files.has(file)){selected.add(id);files.add(file);}
  }
  for(const {id} of specs){
    if(selected.size>=3*workers)break;
    selected.add(id);
  }
  return {ids:[...selected].sort(),failed,retired:history.failed.filter(id=>!available.has(id))};
}

function verifyReplay(plan,report,files,nonce,workers){
  const pairs=entries(report.suites);
  assert.deepEqual(pairs.map(p=>p.spec.id).sort(),plan.ids,'Incorrect EXE replay selection');
  assert.equal(report.config.metadata.actualWorkers,workers,'Wrong replay worker count');
  assert.equal(report.stats.expected,plan.ids.length);
  for(const field of ['unexpected','flaky','skipped'])assert.equal(report.stats[field],0);
  assert.deepEqual(report.errors,[]);
  for(const pair of pairs)verifyEntry(pair,files,nonce);
  return {total:plan.ids.length,previous:plan.failed.length,workers};
}

function discover(nonce,workers,selected){
  const report=selected?'replay-list.json':'discovery.json';
  const status=execute(nonce,workers,{replay:true,report,list:true,selected});
  assert.equal(status,0,'EXE replay discovery failed');
  const discovery=read(report);
  assert.deepEqual(discovery.errors,[]);
  return entries(discovery.suites).map(p=>p.spec);
}

function run(){
  const folder=process.env.MAPPER_EVIDENCE;
  const history=read(path.join(folder,'history.json'));
  const workers=Number(process.env.MAPPER_WORKERS),nonce=randomUUID();
  const files={exe:process.env.PORTABLE_SHA256,asar:process.env.MAPPER_ASAR,child:process.env.MAPPER_CHILD};
  const plan=selectTests(discover(nonce,workers,false),history,workers);
  fs.writeFileSync(path.join(folder,'selection.json'),JSON.stringify(plan),{flag:'wx'});
  fs.mkdirSync('test-results/exe-replay',{recursive:true});
  fs.writeFileSync('test-results/exe-replay/.last-run.json',JSON.stringify({failedTests:plan.ids}),{flag:'wx'});
  const listed=discover(nonce,workers,true).map(s=>s.id).sort();
  assert.deepEqual(listed,plan.ids,'Replay filter did not select the intended tests');
  console.log('Replaying',listed.length,'cases including',plan.failed.length,'previous failures and',
    plan.retired.length,'removed or renamed IDs on',workers,'workers');
  const status=execute(nonce,workers,{replay:true,selected:true,report:'replay.json'});
  const report=read('replay.json');
  const rows=saveResults(report,'test-results/exe-replay');
  const repeats=repeatedFailures(rows,plan.failed);
  assert.equal(status,0,'EXE replay failed. Repeated failures: '+repeats+'. Full run stopped.');
  console.log('RC_REPLAY '+JSON.stringify(verifyReplay(plan,report,files,nonce,workers)));
}

if(require.main===module)run();
module.exports={previous,selectTests,verifyReplay,repeatedFailures};
