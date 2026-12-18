const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {targets, source, ranges} = require('./mutation-scope.cjs');
const reviews = require('./mutation-reviews.json');
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const reportPath = 'test-results/mutation/results.json';
const names = Object.values(targets).flat();
const normalize = text => text.replaceAll('\r\n', '\n');

function originalText(lines, {start, end}) {
  for (const {line, column} of [start, end]) {
    assert.ok(line <= lines.length && column <= lines[line-1].length + 1, 'Outside source bounds');
  }
  const parts = lines.slice(start.line-1, end.line);
  parts[parts.length-1] = parts.at(-1).slice(0, end.column-1);
  parts[0] = parts[0].slice(start.column-1);
  return parts.join('\n');
}

function signature(file, {id, mutatorName, location:{start, end}, replacement}, offset=0) {
  assert.ok(typeof id === 'string' && id.length);
  const coordinates = [start.line, start.column, end.line, end.column];
  assert.ok(coordinates.every(n => Number.isSafeInteger(n) && n >= 0), 'Invalid plan coordinates');
  const position = coordinates.map(value => value + offset);
  return JSON.stringify([file, id, mutatorName, ...position, replacement]);
}

function reconcile(report, plan) {
  // Stryker records zero-based positions in events and one-based positions in the JSON report.
  const planned = plan.mutantPlans.map(({mutant}) =>
    signature(path.relative(process.cwd(), mutant.fileName).replaceAll('\\', '/'), mutant, 1));
  const observed = Object.entries(report.files).flatMap(([file, entry]) =>
    entry.mutants.map(m => signature(file.replaceAll('\\', '/'), m)));
  assert.ok(planned.length && new Set(planned).size === planned.length, 'Empty or duplicate mutation plan');
  const digest = hash(planned.sort());
  assert.equal(hash(observed.sort()), digest, 'Reported edits differ from the mutation plan');
  return digest;
}

function readPlan() {
  const folder = path.join(path.dirname(reportPath), 'events');
  const files = fs.readdirSync(folder).filter(file => file.endsWith('-onMutationTestingPlanReady.json'));
  assert.equal(files.length, 1, 'Expected one Stryker discovery plan');
  return JSON.parse(fs.readFileSync(path.join(folder, files[0]), 'utf8'));
}

function identify(file, sourceHash, mutant, functions) {
  const {start, end} = mutant.location;
  const location = [start.line, start.column, end.line, end.column];
  assert.ok(location.every(n => Number.isSafeInteger(n) && n > 0), 'Invalid mutation coordinates');
  assert.ok(end.line > start.line || end.line === start.line && end.column > start.column);
  const block = functions.find(f => f.start <= start.line && f.end >= end.line);
  assert.ok(block, 'Mutation outside selected functions in ' + file + ' at ' + location);
  assert.ok(typeof mutant.mutatorName === 'string' && mutant.mutatorName.trim());
  assert.equal(typeof mutant.replacement, 'string');
  const fingerprint = hash([file, sourceHash, location, mutant.mutatorName, mutant.replacement]);
  const key = block.name + '@' + start.line + ':' + start.column + '/' + mutant.mutatorName + '/' + fingerprint;
  return {key, name:block.name};
}

function inspectFile(file, entry, state) {
  const text = source(file);
  assert.ok(normalize(entry.source) === text, 'Wrong mutation source ' + file);
  const sourceHash = hash(text);
  const functions = ranges(file, text);
  const lines = text.split('\n');
  assert.ok(Array.isArray(entry.mutants) && entry.mutants.length, 'Empty mutation file ' + file);
  for (const m of entry.mutants) {
    assert.ok(['Killed', 'Survived'].includes(m.status), 'Unverified mutation outcome ' + m.status + ' in ' + file);
    const {key, name} = identify(file, sourceHash, m, functions);
    const original = originalText(lines, m.location);
    assert.ok(!state.seen.has(key), 'Duplicate mutation ' + key);
    state.seen.add(key);
    if (m.status === 'Killed') state.kills[name]++;
    else state.survivors.push({key, file, location:m.location, original, replacement:m.replacement});
  }
}

function inspect(report, plan) {
  const paths = Object.keys(report.files);
  const normalized = paths.map(file => file.replaceAll('\\', '/')).sort();
  assert.deepEqual(normalized, Object.keys(targets).sort(), 'Missing or extra mutation file');
  const kills = Object.fromEntries(names.map(name => [name, 0]));
  const state = {kills, survivors:[], seen:new Set()};
  for (const file of paths) inspectFile(file.replaceAll('\\', '/'), report.files[file], state);
  const keys = state.survivors.map(row => row.key).sort();
  const total = state.seen.size;
  const summary = {total, killed:total-keys.length, survived:keys.length, noCoverage:0, timeout:0,
    kills, keys, plan:reconcile(report, plan ?? readPlan()), policy:hash([targets, reviews])};
  return {summary, survivors:state.survivors};
}

function approvedKeys(records) {
  assert.ok(Array.isArray(records));
  const approved = records.map(({key, reviewer, reason}) => {
    assert.match(key, /^[\w$]+@\d+:\d+\/\w+\/[a-f0-9]{64}$/);
    assert.ok(typeof reviewer === 'string' && reviewer.trim(), 'Missing mutation reviewer');
    assert.ok(typeof reason === 'string' && reason.trim().length >= 20, 'Explain why the change is harmless');
    return key;
  });
  assert.equal(new Set(approved).size, approved.length, 'Duplicate survivor review');
  return approved.sort();
}

function matchReviews(actual, records) {
  const approved = approvedKeys(records);
  assert.deepEqual(actual, approved, 'Review every new survivor and remove obsolete reviews');
}

function validateMutation(result) {
  assert.equal(result.policy, hash([targets, reviews]), 'Missing or outdated mutation policy');
  assert.match(result.plan, /^[a-f0-9]{64}$/);
  assert.deepEqual(Object.keys(result.kills).sort(), [...names].sort(), 'Missing mutation target');
  for (const [name, count] of Object.entries(result.kills)) {
    assert.ok(Number.isSafeInteger(count) && count > 0, 'No mutation detected in ' + name);
  }
  assert.equal(result.timeout, 0);
  assert.equal(result.noCoverage, 0);
  assert.equal(result.killed, Object.values(result.kills).reduce((a,b) => a+b, 0));
  assert.equal(result.survived, result.keys.length);
  assert.equal(result.total, result.killed + result.survived);
  matchReviews(result.keys, reviews);
  return result;
}

function mutationResults(report) {
  return validateMutation(inspect(report).summary);
}

function check() {
  const result = inspect(JSON.parse(fs.readFileSync(reportPath, 'utf8')), readPlan());
  const output = process.env.MAPPER_EVIDENCE || path.dirname(reportPath);
  const file = path.join(output, 'mutation-review.json');
  fs.writeFileSync(file, JSON.stringify(result, null, 2), {flag:process.env.MAPPER_EVIDENCE ? 'wx' : 'w'});
  const approved = new Set(approvedKeys(reviews));
  for (const row of result.survivors) {
    if (!approved.has(row.key)) console.error('Needs review', row.key, JSON.stringify(row.replacement));
  }
  console.log('Mutation review', file, result.summary.killed, 'detected of', result.summary.total);
  validateMutation(result.summary);
}

if (require.main === module) {
  if (process.argv[2] === '--prepare') fs.rmSync(reportPath, {force:true});
  else check();
}

module.exports = {inspect, approvedKeys, matchReviews, validateMutation, mutationResults};
