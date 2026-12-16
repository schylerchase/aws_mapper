import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkVersion,semanticChanges} from '../../scripts/version-policy.cjs';

function contents(version){
  return {
    'package.json':JSON.stringify({version,name:'mapper'}),
    'package-lock.json':JSON.stringify({version,packages:{'':{version}}}),
    'index.html':'<span class="brand-ver">v'+version+'</span><div class="landing-footer">v'+version+' &middot;',
    'README.md':'badge/version-'+version+'-blue'
  };
}
function check(next,message='fix(map): correct counts',files=['src/app-core.js']){
  checkVersion(files,contents('2.8.35'),contents(next),message);
}

// Covers: scripts/version-policy.cjs scripts/required-tests.cjs .githooks/commit-msg
test('shipped fixes, features and breaking changes need an appropriate increase before commit',()=>{
  assert.throws(()=>check('2.8.35'),/patch/);
  assert.throws(()=>check('2.7.99'),/patch/);
  assert.throws(()=>check('2.8.036'),/Invalid/);
  assert.throws(()=>check('2.8.35-beta'),/Invalid/);
  assert.doesNotThrow(()=>check('2.8.36'));
  assert.throws(()=>check('2.8.36','feat(ui): add view'),/minor/);
  assert.doesNotThrow(()=>check('2.9.0','feat: add view'));
  assert.throws(()=>check('2.9.0','fix(api)!: replace format'),/major/);
  assert.throws(()=>check('2.9.0','feat: replace\n\nBREAKING CHANGE: removed field'),/major/);
  assert.doesNotThrow(()=>check('3.0.0','feat!: new schema'));
  assert.match(readFileSync('.githooks/commit-msg','utf8'),/node scripts\/required-tests\.cjs --message "\$1"/);
});

test('every shipped surface is versioned, while test and documentation changes can stand alone',()=>{
  for(const file of ['src/styles/main.css','main.js','preload.js','scripts/export-aws-data.ps1','index.html',
    'scripts/check-aws-access.ps1','build.js','dist/core.bundle.js','libs/lib.js','scan-access.cjs']){
    assert.throws(()=>check('2.8.35','fix: correct',[file]),/patch/);
  }
  assert.doesNotThrow(()=>check('2.8.35','test: coverage',['tests/ui.spec.js','README.md','scripts/local-qa.cjs']));
});

test('both lock versions, both UI locations and the README badge match before rebuilding',()=>{
  const old=contents('2.8.35'),release=contents('2.8.36');
  for(const file of ['index.html','README.md','package-lock.json']){
    assert.throws(()=>checkVersion(['main.js'],old,{...release,[file]:old[file]}),/mismatch/);
  }
  const lock=JSON.parse(release['package-lock.json']);
  lock.packages[''].version='2.8.35';
  assert.throws(()=>checkVersion(['main.js'],old,{...release,'package-lock.json':JSON.stringify(lock)}),/mismatch/);
});

test('version injection does not hide unrelated changes or demand tests for generated values',()=>{
  const old=contents('2.8.35'),next=contents('2.8.36');
  const changes=['index.html','package.json'].map(path=>({path,before:old[path],after:next[path]}));
  assert.deepEqual(semanticChanges(changes),[]);
  changes[0].after+='<button>Go</button>';
  changes[1].after=JSON.stringify({version:'2.8.36',scripts:{start:'node app.js'}});
  assert.deepEqual(semanticChanges(changes),changes);
});
