import {test} from 'node:test';
import assert from 'node:assert/strict';
import {durationMinutes, recoveryEstimate} from '../../src/modules/recovery-estimates.js';

test('duration units convert to minutes without rounding unknown values to zero', () => {
  for (const [text, expected] of [
    ['0', 0], ['30 seconds', 0.5], ['~ 8 HR', 480], ['2 days', 2880],
    ['1 week', 10080], ['1.5 min', 1.5], ['10s', 1/6], ['2m', 2],
    ['1h', 60], ['1d', 1440], ['1w', 10080], ['1.5 hours', 90],
    [' 1.25 hour ', 75], ['60 sec', 1], ['1 day', 1440],
    ['unknown', null], ['-1h', null], ['8', null], ['2h extra', null], [null, null]
  ]) assert.equal(durationMinutes(text), expected, String(text));
});

function snapshot(age) {
  return {type: 'EC2', profile: {tier: 'protected', rto: '2 hr'},
    signals: {Snapshots: true, SnapAgeMinutes: age}};
}

// Covers: src/modules/recovery-rules.js stryker.config.json
test('snapshot protection changes only after seven days and unknown age stays unknown', () => {
  for (const [age, tier] of [[0, 'protected'], [10080, 'protected'],
    [10081, 'at_risk'], [undefined, 'unknown']]) {
    const row = snapshot(age);
    const result = recoveryEstimate(row, {rto: 120}, null, String);
    assert.equal(row.profile.tier, tier);
    assert.equal(row.profile.rpo, age == null ? 'Unknown' : `${age} since backup`);
    assert.equal(result.rpo, age ?? null);
    assert.match(result.rpoWhy, /snapshot/i);
    assert.equal(result.rto, 120);
    assert.equal(row.overridden, false);
    assert.equal(row.autoProfile, undefined);
  }
});

test('manual duration changes preserve the automatic assessment and the other target', () => {
  const row = snapshot(20);
  const result = recoveryEstimate(row, {rto: 120}, {rto: '8 hr'}, String);
  assert.equal(row.overridden, true);
  assert.equal(row.autoProfile.rto, '2 hr');
  assert.equal(row.autoProfile.rpo, '20 since backup');
  assert.equal(row.profile.rto, '8 hr');
  assert.equal(result.rto, 480);
  assert.equal(result.rpo, 20);
  assert.equal(result.rtoWhy, 'Manual estimate.');
});

test('missing evidence never borrows a snapshot age from an unrelated resource', () => {
  for (const row of [{...snapshot(10), type: 'RDS'}, {...snapshot(10), signals: {Snapshots: false}}]) {
    const profile = row.profile;
    assert.deepEqual(recoveryEstimate(row, {rpo: 60}, null, String), {rpo: 60});
    assert.equal(row.profile, profile, 'An unchanged assessment must retain its original profile');
    const manual = recoveryEstimate(row, {rpo: 60}, {rto: '8 hr'}, String);
    assert.equal(manual.rpo, 60);
    assert.equal(row.autoProfile.rpo, undefined);
    const invalid = recoveryEstimate(row, {rpo: 60}, {rpo: 'unknown'}, String);
    assert.equal(invalid.rpo, null);
    assert.equal(invalid.rpoWhy, 'Unrecognized manual duration.');
  }
});

test('saving an unchanged duration preserves its original explanation', () => {
  const defaults = {rto: 120, rtoWhy: 'Policy estimate'};
  const result = recoveryEstimate(snapshot(10), defaults, {rto: '2 hr'}, String);
  assert.equal(result.rtoWhy, defaults.rtoWhy);
});
