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

const update=id=>`refs/heads/local ${id} refs/heads/target ${'0'.repeat(id.length)}\n`;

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
  mkdirSync(join(cwd,'node_modules'));
  const write=(name,value)=>writeFileSync(join(cwd,name),value);
  const scripts={'build:web':'node check.cjs','test:all':'node check.cjs'};
  write('package.json',JSON.stringify({scripts}));
  write('check.cjs',`if(require('node:fs').readFileSync('count','utf8')==='wrong')throw Error('bad count detected')`);
  write('count','wrong');
  git('add','--','package.json','check.cjs','count');
  const tree=git('write-tree');
  write('count','correct');
  return {cwd,env,git,tree};
}

test('an unstaged correction cannot hide a broken staged or outgoing count',t=>{
  const {cwd,env,git,tree}=fixture(t);
  for(const stage of ['commit','push']){
    if(stage==='push')git('add','--','count');
    const result=spawnSync(process.execPath,[resolve('scripts/local-qa.cjs'),stage],
      {cwd,env,input:update(tree),encoding:'utf8',timeout:30000});
    assert.ifError(result.error);
    assert.equal(result.status,1,result.stdout+result.stderr);
    assert.match(result.stderr,/bad count detected/);
    assert.match(result.stderr,new RegExp(stage+' blocked'));
    assert.equal(readFileSync(join(cwd,'count'),'utf8'),'correct');
    assert.equal(git('show',':count'),stage==='commit'?'wrong':'correct');
  }
});
