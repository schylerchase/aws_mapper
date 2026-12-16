import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import qa from '../../scripts/local-qa.cjs';

const update=(id,base='0'.repeat(id.length),ref='refs/heads/target')=>'refs/heads/local '+id+' '+ref+' '+base+'\n';
const revision='a'.repeat(40),zero='0'.repeat(40);

// Covers: scripts/local-qa.cjs tests/parallels/run.cjs
test('only the dedicated transfer namespace can carry unqualified code',()=>{
  const transfer=update(revision,zero,'refs/heads/qa/nasa-2.8.38');
  const check=input=>qa.checkPush(input,()=>{},id=>id,()=>{throw Error('No NASA result')});
  assert.doesNotThrow(()=>check(transfer));
  for(const ref of ['refs/heads/main','refs/heads/qa/nasa-','refs/heads/qa/nasa-dev/main','refs/tags/v2.8.38']){
    assert.throws(()=>check(transfer+update(revision,zero,ref)),/No NASA result/);
  }
  assert.throws(()=>qa.checkPush(transfer,()=>{throw Error('missing tests')},id=>id),/missing tests/);
  assert.doesNotThrow(()=>check(update(zero)));
  assert.throws(()=>check(update('bad')),/Invalid Git/);
});

test('a release tag must match the NASA receipt for the peeled commit',()=>{
  const seen=[];
  const verify=id=>{seen.push(id);return {version:'2.8.38'}};
  const tag=v=>update('c'.repeat(40),zero,'refs/tags/v'+v);
  qa.checkPush(update(revision)+tag('2.8.38'),()=>{},()=>revision,verify);
  assert.deepEqual(seen,[revision]);
  assert.throws(()=>qa.checkPush(tag('2.8.39'),()=>{},()=>revision,verify),/Tag differs/);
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
    // Covers: package.json count check.cjs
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
  qa.checkPush(update(tree,base)+update(tree,tree),(from,to)=>seen.push([from,to]),id=>id,()=>({}));
  assert.deepEqual(seen,[[base,tree],[tree,tree]]);
});

test('hook interpreters and shell commands retain LF endings across checkouts',()=>{
  assert.match(readFileSync('.gitattributes','utf8'), /^\.githooks\/\* text eol=lf$/m);
  for (const hook of ['pre-commit','pre-push']) {
    assert.doesNotMatch(readFileSync('.githooks/'+hook,'utf8'), /\r/);
  }
});
