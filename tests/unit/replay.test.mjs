import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {previous,selectTests,verifyReplay,repeatedFailures} from '../rc/replay.cjs';
import {saveResults} from '../rc/exe-ui.cjs';
import Progress from '../rc/progress.cjs';
const source=file=>fs.readFileSync('tests/rc/'+file,'utf8').replaceAll('\r\n','\n');
const files={commit:'a'.repeat(40),archive:'b'.repeat(64),exe:'c'.repeat(64)};
const specs=Array.from({length:606},(_,i)=>({id:'id-'+i,file:'file-'+i%55}));

function job(t){
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),'history-'));
  t.after(()=>fs.rmSync(parent,{force:true,recursive:true}));
  return name=>{
    const dir=path.join(parent,name.repeat(32));
    fs.mkdirSync(dir);
    return dir;
  };
}

// Covers: tests/rc/replay.cjs
test('the replay summary counts one actual repeat, excluding interrupted and unstarted cases',()=>{
  const rows=specs.slice(0,65).map(({id},i)=>{
    if(i===0)return {id,status:'unexpected',result:[{status:'failed'}]};
    if(i<=22)return {id,status:'skipped',result:[{status:'interrupted'}]};
    if(i<=48)return {id,status:'skipped',result:[]};
    return {id,status:'expected',result:[{status:'passed'}]};
  });
  const prior=rows.map(row=>row.id);
  rows.push({id:'new',status:'unexpected',result:[{status:'failed'}]});
  assert.equal(repeatedFailures(rows,prior),1);
  rows[0].result=[{status:'interrupted'}];
  assert.equal(repeatedFailures(rows,prior),0);
  rows[0].result=[{status:'timedOut'}];
  assert.equal(repeatedFailures(rows,prior),1);
});

// Covers: tests/rc/replay.cjs tests/rc/qualify.cjs
test('a failed stage blocks unchanged inputs even after another full run and repacking',t=>{
  const folder=job(t),prior=folder('1'),later=folder('2'),current=folder('3');
  fs.writeFileSync(path.join(prior,'blocked.json'),JSON.stringify(files));
  const passed=[{id:'xyz',status:'expected',result:[{status:'passed'}]}];
  fs.writeFileSync(path.join(later,'exe-scenarios.json'),JSON.stringify(passed));
  assert.throws(()=>previous(current,files),/Unchanged/);
  assert.throws(()=>previous(current,{...files,archive:'d'.repeat(64)}),/Unchanged/);
  assert.deepEqual(previous(current,{...files,commit:'e'.repeat(40)}).failed,[]);
  const gate=source('qualify.cjs');
  assert.match(gate,/result.status!==0.+exe-ui.+replay[\s\S]*write\(evidence\('blocked.json'\)/);
  assert.match(gate,/previous\(process.env.MAPPER_EVIDENCE,files\)[\s\S]*runReplay\(history,env\)[\s\S]*sourceChecks\(\)[\s\S]*requiredStages\(/);
});

// Covers: tests/rc/desktop-reference.json
test('the archived welcome uses the reviewed 2.8.45 screen and a separate image per tab',()=>{
  const refs = JSON.parse(source('desktop-reference.json'));
  assert.equal(refs.welcome,'6b9beb5536149bcfb81dcfddbb2e9119f872e172c29a5677c6134724349b715a');
  assert.equal(new Set(Object.values(refs)).size,Object.keys(refs).length);
});

// Covers: tests/rc/replay.cjs tests/rc/exe-ui.cjs tests/rc/progress.cjs tests/rc/desktop-reference.cjs
test('failed replay cases join prior failures without contaminating full evidence',t=>{
  const folder=job(t),prior=folder('1'),current=folder('2'),next=folder('3');
  const old={...process.env};
  t.after(()=>{process.env=old;});
  function save(dir,id){
    process.env.MAPPER_EVIDENCE=dir;
    const result={status:'failed',errors:[],attachments:[]};
    const spec={id,title:'broken',file:'example.spec.js',tests:[{status:'unexpected',results:[result]}]};
    saveResults({suites:[{specs:[spec]}]},dir);
  }
  save(prior,'prior');
  fs.utimesSync(path.join(prior,'exe-scenarios.json'),1,1);
  const dir=path.join(current,'replay');
  fs.mkdirSync(dir);
  save(dir,'again');
  assert.deepEqual(previous(next,files).failed.sort(),['again','prior']);
  process.env.MAPPER_REPLAY='yes';
  process.env.MAPPER_EXE_UI='fixture';
  assert.equal(new Progress().file,path.join(dir,'exe-progress.log'));
  assert.match(source('desktop-reference.cjs'),/MAPPER_REPLAY==='yes'\?'replay-':''/);
  assert.match(source('exe-ui.cjs'),/if\(selected\)args.push\('--last-failed'\)/);
});

// Covers: tests/rc/replay.cjs
test('replay covers failures and new cases with three rounds of real parallel work',()=>{
  const known=specs.slice(0,-1).map(s=>s.id);
  for(const workers of [12,24]){
    const plan=selectTests(specs,{known,failed:['id-555','id-555','removed']},workers);
    assert.equal(plan.ids.length,3*workers);
    assert.ok(plan.ids.includes('id-555')&&plan.ids.includes('id-605'));
    assert.deepEqual(plan.retired,['removed']);
    assert.equal(new Set(plan.ids).size,plan.ids.length);
    const selected=specs.filter(s=>plan.ids.includes(s.id));
    assert.ok(new Set(selected.map(s=>s.file)).size>=workers);
  }
  assert.throws(()=>selectTests(specs,{failed:[],known},8));
  assert.throws(()=>selectTests([...specs,specs[0]],{failed:[],known},24));
});

// Covers: tests/rc/replay.cjs tests/rc/exe-ui.cjs
test('a root-level timing diagnostic cannot replace the last full EXE history',t=>{
  const folder=job(t),full=folder('a'),diagnostic=folder('b'),current=folder('c');
  const row=(id,status)=>({id,status:status==='passed'?'expected':'unexpected',result:[{status}]});
  const baseline=specs.slice(0,605).map(({id},i)=>row(id,i<37?'failed':'passed'));
  const report=path.join(full,'exe-scenarios.json');
  fs.writeFileSync(report,JSON.stringify(baseline));
  fs.writeFileSync(path.join(full,'timing.jsonl'),'{"name":"browser"}\r\n{"name":"exe-ui","status":1}\r\n');
  fs.utimesSync(report,1,1);
  const samples=specs.slice(70,142).map(({id},i)=>row(id,i<4?'failed':'passed'));
  fs.writeFileSync(path.join(diagnostic,'exe-scenarios.json'),JSON.stringify(samples));
  const history=previous(current,files);
  assert.equal(history.known.length,605);
  const plan=selectTests(specs,history,24);
  assert.equal(plan.ids.length,72);
  assert.equal(plan.failed.length,41);
  for(const item of [...baseline.slice(0,37),...samples.slice(0,4),specs[605]]){
    assert.ok(plan.ids.includes(item.id));
  }
  const stopped=specs.map(({id})=>row(id,'interrupted'));
  fs.writeFileSync(path.join(diagnostic,'exe-scenarios.json'),JSON.stringify(stopped));
  assert.equal(previous(current,files).failed.length,37);
  assert.match(source('exe-ui.cjs'),/if \(replay && !list\) args.push\('--max-failures=1'\)/);
});

// Covers: tests/rc/replay.cjs
test('wrong workers, missing IDs and absent archived visits fail replay verification',()=>{
  const plan={ids:['a'],failed:['a']};
  const report={config:{metadata:{actualWorkers:12}},errors:[],stats:{expected:1,unexpected:0,flaky:0,skipped:0},
    suites:[{specs:[{id:'b',tests:[{expectedStatus:'passed',results:[{status:'passed',retry:0,attachments:[]}]}]}]}]};
  const check=()=>verifyReplay(plan,report,files,'nonce',24);
  assert.throws(check,/Incorrect EXE replay/);
  report.suites[0].specs[0].id='a';
  assert.throws(check,/worker count/);
  report.config.metadata.actualWorkers=24;
  assert.throws(check,/verified packaged visit/);
});
