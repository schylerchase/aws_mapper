import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkChanges,validateRange} from '../../scripts/required-tests.cjs';

const app={path:'src/feature.js',before:'',after:'export const count=1'};
const spec=(after,before='')=>({path:'tests/unit/feature.test.mjs',after,before});
const link='// Covers: src/feature.js\n';
const check="test('counts',()=>{assert.equal(count,1)})";
const good=link+check;

// Covers: scripts/required-tests.cjs scripts/local-qa.cjs .github/workflows/ci.yml package.json
test('implementation needs a changed executable assertion linked to its path',()=>{
  assert.doesNotThrow(()=>checkChanges([app,spec(good)]));
  assert.doesNotThrow(()=>checkChanges([app,spec(good,good.replace('count,1','count,0'))]));
  const changes=[app,spec(check)];
  assert.throws(() => checkChanges(changes), /src\/feature.js/);
  assert.throws(()=>checkChanges([app,spec(good,check)]),/feature.js/);
  assert.throws(()=>checkChanges([app,spec(good.replace('count,1','count, 1'),good)]),/feature.js/);
  assert.throws(()=>checkChanges([app,spec(good),{path:'preload.js'}]),/preload.js/);
});

test('comments, placeholders, skipped tests, fixtures and deletions cannot satisfy the rule',()=>{
  for(const code of ['// '+check,JSON.stringify(check),check.replace('test(','test.skip('),
    "test('stub',()=>{})","test('stub',()=>{test.skip();assert.ok(1)})",
    "test('stub',{skip:true},()=>assert.ok(data))","test.describe.skip('x',()=>{"+check+"})"]){
    assert.throws(()=>checkChanges([app,spec(link+code)]),/feature.js/);
  }
  for(const path of ['tests/fixtures/demo.js','tests/support/check.js','tests/unused.test.mjs']){
    assert.throws(()=>checkChanges([app,{path,after:good}]),/feature.js/);
  }
  assert.throws(()=>checkChanges([app,spec('',good)]),/feature.js/);
});

// Covers: scripts/required-tests.cjs
test('the policy covers UI, desktop, build, collection scripts and automation, including new folders',()=>{
  const paths=['index.html','main.js','src/styles/main.css','build.js','scripts/collect.ps1',
    'scripts/collect.sh','tools/filter.py','new/engine.go','.githooks/pre-commit',
    'tests/rc/qualify.cjs','tests/rc/nasa.ps1','.github/workflows/ci.yml','package.json'];
  assert.throws(()=>checkChanges([{path:'tests/rc/cli.cjs'}]),/Missing tests for tests\/rc\/cli/);
  for(const path of paths)assert.throws(()=>checkChanges([{path}]),/Missing tests/);
  checkChanges(['README.md','docs/usage.md','dist/core.bundle.js','package-lock.json'].map(path=>({path})));
  const after='// Covers: '+paths.join(' ')+"\ntest('ui',async()=>{await expect(page.locator('button')).toBeVisible()})";
  checkChanges([...paths.map(path=>({path})),{path:'tests/ui.spec.js',after}]);
});

test('CI uses both sides of the change and fails closed on bad revisions',()=>{
  assert.throws(()=>validateRange('','HEAD'),/revision/);
  assert.throws(()=>validateRange('--output=file','HEAD'),/revision/);
  const ci=readFileSync('.github/workflows/ci.yml','utf8');
  assert.match(ci,/fetch-depth: 0/);
  assert.match(ci,/pull_request\.base\.sha/);
  assert.match(ci,/pull_request\.head\.sha/);
  assert.match(ci,/github\.event\.before/);
  assert.match(ci,/node scripts\/required-tests.cjs/);
  const pkg=JSON.parse(readFileSync('package.json','utf8'));
  assert.ok(pkg.devDependencies['@babel/parser']);
});
  const unrelated="\ntest('other',()=>assert.equal(other,2))";
  assert.throws(()=>checkChanges([app,spec(good+unrelated,good)]),/feature.js/);
  const message=good.replace('count,1',"count,1,'only a new message'");
  assert.throws(()=>checkChanges([app,spec(message,good)]),/feature.js/);
