import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import qa from '../../scripts/local-qa.cjs';

test('commit checks build fresh bundles and push checks use the native collector',()=>{
  assert.deepEqual(qa.getChecks('commit','darwin'),['build:web','test:unit']);
  for(const platform of ['darwin','linux','win32']){
    const collector=platform==='win32'?'powershell':'bash';
    assert.deepEqual(qa.getChecks('push',platform),['test:all',`test:collector:${collector}`,'test:mutation']);
  }
});

const update=(id,base='0'.repeat(id.length))=>`refs/heads/local ${id} refs/heads/target ${base}\n`;

test('push checks every distinct tree once, skips deletions and rejects malformed IDs',()=>{
  const input=['a','b','0','c'].map(c=>update(c.repeat(40))).join('');
  const trees=qa.getPushTrees(input,id=>id[0]==='b'?'a':id[0]);
  assert.deepEqual([...trees],['a','c']);
  assert.equal(qa.getPushTrees(update('0'.repeat(64)),assert.fail).size,0);
  assert.throws(()=>qa.getPushTrees(update('bad'),assert.fail),/Invalid Git push input/);
});

function fixture(t){
  const cwd=mkdtempSync(join(tmpdir(),'qa example '));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const env={...process.env,TMPDIR:cwd,TEMP:cwd,TMP:cwd};
  for(const key of Object.keys(env))if(key.startsWith('GIT_'))delete env[key];
  const git=(...args)=>execFileSync('git',args,{cwd,env,encoding:'utf8'}).trim();
  git('init','--quiet','--template=');
  const base=git('write-tree');
  mkdirSync(join(cwd,'node_modules'));
  mkdirSync(join(cwd,'tests/unit'),{recursive:true});
  writeFileSync(join(cwd,'tests/unit/count.test.mjs'),`import {test} from 'node:test';
    import assert from 'node:assert/strict';
    import {readFileSync} from 'node:fs';
    // Covers: package.json count check.cjs tests/parallels/run.cjs
    test('correct count',()=>assert.equal(readFileSync('count','utf8'),'correct'))`);
  git('add','--','tests');
  const write=(name,value)=>writeFileSync(join(cwd,name),value);
  const scripts={'build:web':'node check.cjs','test:all':'node check.cjs'};
  write('package.json',JSON.stringify({scripts}));
  write('check.cjs',`if(require('node:fs').readFileSync('count','utf8')==='wrong')throw Error('bad count detected')`);
  write('count','wrong');
  git('add','--','package.json','check.cjs','count');
  const tree=git('write-tree');
  write('count','correct');
  return {cwd,env,git,tree,base};
}

test('an unstaged correction cannot hide a broken staged or outgoing count',t=>{
  const {cwd,env,git,tree,base}=fixture(t);
  for(const stage of ['commit','push']){
    if(stage==='push')git('add','--','count');
    const result=spawnSync(process.execPath,[resolve('scripts/local-qa.cjs'),stage],
      {cwd,env,input:update(tree,base),encoding:'utf8',timeout:30000});
    assert.ifError(result.error);
    assert.equal(result.status,1,result.stdout+result.stderr);
    assert.match(result.stderr,/bad count detected/);
    assert.match(result.stderr,new RegExp(stage+' blocked'));
    assert.equal(readFileSync(join(cwd,'count'),'utf8'),'correct');
    assert.equal(git('show',':count'),stage==='commit'?'wrong':'correct');
  }
});

test('opted-in Windows failures block the outgoing tree even when the local runner passes',t=>{
  const {cwd,env,git,base}=fixture(t);
  const runner='tests/parallels/run.cjs';
  mkdirSync(join(cwd,'tests/parallels'),{recursive:true});
  const checks=['test:all','test:collector:bash','test:mutation'];
  const scripts=Object.fromEntries(checks.map(name=>[name,'node check.cjs']));
  writeFileSync(join(cwd,'package.json'),JSON.stringify({scripts}));
  mkdirSync(join(cwd,'tests/collector'),{recursive:true});
  writeFileSync(join(cwd,'tests/collector/powershell.test.cjs'),'');
  writeFileSync(join(cwd,runner),"if(process.argv[2]==='fixture'&&process.env.MAPPER_PARALLELS_START==='false')throw Error('guest failed')");
  git('add','--','tests','count','package.json');
  const input=update(git('write-tree'),base);
  writeFileSync(join(cwd,runner),'');
  const run=()=>spawnSync(process.execPath,[resolve('scripts/local-qa.cjs'),'push'],{cwd,env,input,encoding:'utf8',timeout:60000});
  assert.equal(run().status,0);
  git('config','--local','mapper.parallelsPrePush','true');
  git('config','--local','mapper.parallelsVm','fixture');
  const failure=run();
  assert.equal(failure.status,1);
  assert.match(failure.stderr,/guest failed/);
  assert.match(failure.stderr,/push blocked/);
});

// Covers: .gitattributes scripts/local-qa.cjs .githooks/pre-commit .githooks/pre-push
test('unstaged tests cannot satisfy commit or push and every destination is compared',t=>{
  const {cwd,env,git,base}=fixture(t);
  git('rm','--cached','-f','--','tests/unit/count.test.mjs');
  const tree=git('write-tree');
  for(const stage of ['commit','push']){
    const result=spawnSync(process.execPath,[resolve('scripts/local-qa.cjs'),stage],
      {cwd,env,input:update(tree,base),encoding:'utf8',timeout:30000});
    assert.ifError(result.error);
    assert.equal(result.status,1);
    assert.match(result.stderr,/Missing tests for check.cjs/);
  }
  const seen=[];
  qa.getPushTrees(update(tree,base)+update(tree,tree),id=>id,(from,to)=>seen.push([from,to]));
  assert.deepEqual(seen,[[base,tree],[tree,tree]]);
});

test('hook interpreters and shell commands retain LF endings across checkouts',()=>{
  assert.match(readFileSync('.gitattributes','utf8'), /^\.githooks\/\* text eol=lf$/m);
  for (const hook of ['pre-commit','pre-push']) {
    assert.doesNotMatch(readFileSync('.githooks/'+hook,'utf8'), /\r/);
  }
});
