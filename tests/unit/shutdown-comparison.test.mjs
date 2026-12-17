import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {paired,measurements,summarize,samples} from '../rc/shutdown-comparison.cjs';

const source=file=>fs.readFileSync('tests/rc/'+file,'utf8').replaceAll('\r\n','\n');
const ids=Array.from({length:48},(_,i)=>'case-'+i);
const rows=ids.map((id,i)=>({id,windowMs:2,quitMs:5,electronExitMs:10,launcherCleanupMs:i+1,
  launcherMs:16+i,queueMs:20000}));

// Covers: tests/rc/shutdown-comparison.cjs
test('a baseline precedes the loaded run and every batch is bracketed by identity checks',()=>{
  const order=[],checks=[];
  const result=paired(()=>checks.push(order.length),workers=>{
    order.push(workers);
    return {workers,ids,durationMs:111,timings:summarize(rows,ids)};
  });
  assert.deepEqual(order,[1,24]);
  assert.deepEqual(checks,[0,1,1,2]);
  assert.deepEqual(result.map(r=>r.workers),order);
  assert.throws(()=>paired(()=>{},workers=>({ids:[workers]})),/different cases/);
  let reads=0;
  const calls=[];
  assert.throws(()=>paired(()=>{if(++reads===2)throw Error('EXE changed');},n=>calls.push(n)),/EXE changed/);
  assert.deepEqual(calls,[1]);
});

// Covers: tests/rc/shutdown-comparison.cjs
test('a failure rechecks identity and stops without retrying or starting the next batch',()=>{
  const actions=[];
  assert.throws(()=>paired(()=>actions.push('hash'),n=>{
    actions.push(n);
    throw Error('late exit');
  }),/late exit/);
  assert.deepEqual(actions,['hash',1,'hash']);
});

// Covers: tests/rc/shutdown-comparison.cjs tests/rc/exit-timing.cjs
test('queue time stays separate and every sample must have a valid matching shutdown',()=>{
  assert.equal(samples,48);
  const stats=summarize(rows,ids);
  assert.deepEqual(stats.launcherCleanupMs,{median:24.5,p95:46,max:48});
  assert.deepEqual(stats.launcherMs,{median:39.5,p95:61,max:63});
  assert.equal(stats.queueMs.median,20000);
  assert.throws(()=>summarize(rows.slice(1),ids),/measurements differ/);
  assert.throws(()=>summarize([rows[1],...rows.slice(1)],ids),/measurements differ/);
  const late=[{...rows[0],launcherMs:15001,launcherCleanupMs:14986},...rows.slice(1)];
  assert.throws(()=>summarize(late,ids),/Unsuccessful shutdown/);
  assert.throws(()=>summarize([{...rows[0],queueMs:-1},...rows.slice(1)],ids),/Invalid shutdown timing/);
  assert.throws(()=>summarize([{...rows[0],electronExitMs:11},...rows.slice(1)],ids));
});

// Covers: tests/rc/shutdown-comparison.cjs
test('missing workers and rejected shutdowns cannot produce successful comparison timings',t=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'comparison-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  fs.writeFileSync(path.join(folder,'exit-0.jsonl'),rows.map(r=>JSON.stringify(r)).join('\r\n'));
  assert.deepEqual(measurements(folder,1),rows);
  assert.throws(()=>measurements(folder,24),/Not every worker/);
  fs.writeFileSync(path.join(folder,'failed-close-0.jsonl'),'{}');
  assert.throws(()=>measurements(folder,1),/Shutdown failed/);
});

// Covers: tests/rc/nasa.ps1 tests/rc/qualify.cjs tests/rc/shutdown-comparison.cjs
test('only the diagnostic creates a fresh unsigned pair without promotion or signing',()=>{
  const runner=source('nasa.ps1');
  assert.match(runner,/create','compare-shutdown'\) -and \(Test-Path -LiteralPath \$Folder\)/);
  assert.match(runner,/if \(\$Mode -in @\('create','qualify'\)\) \{\s+\$result=Join-Path/);
  const gate=source('qualify.cjs');
  const branch=gate.slice(gate.indexOf('async function compareShutdown'),gate.indexOf("if(mode==='test-only')"));
  assert.match(branch,/seal\(base\)[\s\S]*await recheck\(base,expected,inspect[\s\S]*compare\(base,candidateEnv\(candidate\),run\)/);
  assert.match(branch,/if\(mode==='compare-shutdown'\)[\s\S]*await compareShutdown\(base\);\s+return;/);
  assert.doesNotMatch(branch,/proof\.sign|signing\.pem|NASA\.pending\.json/);
  assert.match(source('shutdown-comparison.cjs'),/idle\.ps1[\s\S]*--workers='\+workers[\s\S]*MAPPER_EXE_UI:nonce/);
  assert.match(source('exe-ui.cjs'),/\[12,24\]\.includes\(workers\)/);
});

// Covers: tests/rc/shutdown.case.cjs tests/rc/shutdown.config.cjs
test('the isolated workload invokes the existing archived app fixture and does not use retries',()=>{
  const config=source('shutdown.config.cjs');
  assert.match(config,/testMatch:'\*\*\/shutdown\.case\.cjs'/);
  assert.match(config,/fullyParallel:true,\s+retries:0/);
  assert.match(config,/maxFailures:1/);
  assert.match(source('shutdown.case.cjs'),/desktop\(require\('@playwright\/test'\)\)[\s\S]*sample<=samples[\s\S]*await loadDemo\(page\)/);
});
