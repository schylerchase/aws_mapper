import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {reportFixture, candidateMutation, planFixture} from '../support/mutation-fixture.cjs';
import {inspect, approvedKeys, matchReviews, validateMutation} from '../rc/mutation-review.cjs';
import {targets, patterns} from '../rc/mutation-scope.cjs';
const require = createRequire(import.meta.url);
const first = 'src/modules/recovery-estimates.js';
const key = 'durationMinutes@2:28/StringLiteral/' + 'a'.repeat(64);

// Covers: tests/rc/mutation-review.cjs
test('real Stryker event positions start at zero and a one-column drift blocks release',()=>{
  const report=reportFixture();
  const plan=planFixture(report);
  const {location}=plan.mutantPlans.find(p=>p.mutant.fileName===first).mutant;
  assert.deepEqual(location.start,{line:0,column:0});
  assert.equal(inspect(report,plan).summary.total,plan.mutantPlans.length);
  location.end.column++;
  assert.throws(()=>inspect(report,plan),/mutation plan/);
  location.end.column=-1;
  assert.throws(()=>inspect(report,plan),/Invalid plan coordinates/);
});

// Covers: stryker.config.json stryker.config.cjs package.json tests/rc/mutation-scope.cjs
test('configured Stryker run includes every risk area and runs the review gate',()=>{
  const config = require('../../stryker.config.cjs');
  assert.deepEqual(config.mutate,patterns());
  assert.equal(config.concurrency,24);
  assert.ok(config.reporters.includes('event-recorder'));
  assert.match(require('../../package.json').scripts['test:mutation'],/stryker run stryker.config.cjs && node tests\/rc\/mutation-review.cjs$/);
  assert.equal(config.coverageAnalysis,'off');
  for(const file of ['recovery-estimates','mutation-exports','mutation-outcomes','export-rule-integrity']){
    assert.ok(config.commandRunner.command.includes(file+'.test.mjs'));
  }
  for(const name of ['recoveryEstimate','calcComplianceScore','estimateTotalEffort','_budrTierCompliance',
    'uniqueMapInventory','reportCount','_rptFilterByAccount','_rptScopedAppRows','_docxAppSummary',
    '_rptBuildXlsxAppSummary','_cfnSGRuleProps'])assert.ok(Object.values(targets).flat().includes(name),name);
});

// Covers: tests/rc/mutation-review.cjs tests/rc/mutation-reviews.json tests/rc/qualify.cjs tests/rc/proof.cjs
test('an unreviewed edit blocks qualification even if the survivor count stays the same',()=>{
  const good = candidateMutation();
  assert.equal(validateMutation(good),good);
  const swapped = structuredClone(good);
  if(!swapped.keys.length){swapped.total++;swapped.survived++;}
  swapped.keys[0] = key;
  assert.throws(()=>validateMutation(swapped),/Review every new survivor/);
  for(const patch of [{timeout:1},{noCoverage:1},{policy:'old'},{total:0},{kills:{}},
    {kills:{...good.kills,reportCount:0}},{keys:[key,key]}]){
    assert.throws(()=>validateMutation({...good,...patch}));
  }
  const review = {key,reviewer:'QA',reason:'Both strings produce an unknown duration.'};
  assert.deepEqual(approvedKeys([review]),[key]);
  assert.throws(()=>matchReviews([], [review]),/Review every new survivor/);
  assert.throws(()=>matchReviews([key], []),/Review every new survivor/);
  assert.throws(()=>approvedKeys([{...review,reason:' '}]));
  assert.throws(()=>approvedKeys([{...review,reviewer:''}]));
  assert.throws(()=>approvedKeys([review,review]));
});

// Covers: tests/rc/mutation-review.cjs tests/rc/mutation-scope.cjs
test('missing source, duplicate changes, invalid status and stale code cannot qualify',()=>{
  const report = reportFixture();
  const entry = report.files[first], mutant = entry.mutants[0];
  for(const status of ['Timeout','NoCoverage','Ignored','RuntimeError','Pending']){
    mutant.status = status;
    assert.throws(()=>inspect(report),/Unverified/);
  }
  mutant.status = 'Survived';
  const original = inspect(report,planFixture(report)).summary.keys;
  assert.equal(original.length,1);
  mutant.id='999';
  entry.source=entry.source.replaceAll('\n','\r\n');
  assert.deepEqual(inspect(report,planFixture(report)).summary.keys,original);
  mutant.replacement='false';
  assert.notDeepEqual(inspect(report,planFixture(report)).summary.keys,original);
  entry.mutants.push({...mutant,id:'123'});
  assert.throws(()=>inspect(report),/Duplicate mutation/);
  entry.mutants.pop();
  entry.source+=' ';
  assert.throws(()=>inspect(report),/Wrong mutation source/);
  delete report.files[first];
  assert.throws(()=>inspect(report),/Missing or extra/);
});

// Covers: tests/rc/mutation-review.cjs stryker.config.cjs
test('removing a survivor still fails when every function has a detected mutation',()=>{
  const report=reportFixture();
  const rows=report.files[first].mutants;
  rows.push({...rows[0],id:'extra',status:'Survived',replacement:'false'});
  const plan=planFixture(report);
  const result=inspect(report,plan);
  assert.equal(result.summary.survived,1);
  assert.equal(result.survivors[0].original,'e');
  const recorded=[{key:result.summary.keys[0],reviewer:'QA',reason:'Reviewed this exact synthetic replacement.'}];
  assert.doesNotThrow(()=>matchReviews(result.summary.keys,recorded));
  rows.at(-1).replacement='true';
  assert.throws(()=>inspect(report,plan),/mutation plan/);
  const changed=inspect(report,planFixture(report)).summary;
  assert.equal(changed.total,result.summary.total);
  assert.equal(changed.survived,result.summary.survived);
  assert.throws(()=>matchReviews(changed.keys,recorded),/Review every new survivor/);
  rows.pop();
  assert.throws(()=>inspect(report,plan),/mutation plan/);
});
