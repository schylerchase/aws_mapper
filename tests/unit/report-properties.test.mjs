import {test} from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import {reportCount, uniqueMapInventory} from '../../src/modules/map-counts.js';
import {enrichInventory} from '../../src/modules/inventory-accuracy.js';

const options = {seed: 815, numRuns: 100};

test('failed scans cannot turn a partial inventory into a complete count', () => {
  fc.assert(fc.property(fc.integer({min: 0, max: 100}), fc.boolean(), (count, reverse) => {
    const sources = [
      {accountId: 'a', counts: {instances: count}},
      {accountId: 'b', counts: {instances: 0}, collectionIssues: {in_ec2: 'ERROR'}}
    ];
    const ctx = {_postureSources: reverse ? sources.reverse() : sources};
    const rows = Array.from({length: count}, (_, id) => ({InstanceId: String(id)}));
    assert.equal(reportCount(ctx, 'instances', rows, 'a'), count);
    assert.equal(reportCount(ctx, 'instances', [], 'b'), 'Unknown');
    assert.equal(reportCount(ctx, 'instances', rows), count ? `${count} (partial)` : 'Unknown');
  }), {...options, examples: [[0, false], [1, true]]});
});

test('repeat imports collapse only within the same account and region', () => {
  fc.assert(fc.property(fc.uuid(), fc.integer({min: 1, max: 12}), (id, copies) => {
    const scopes = [['a', 'east'], ['b', 'east'], ['a', 'west']];
    const rows = scopes.map(([_accountId, _region]) => ({_accountId, _region, InstanceId: id}));
    const instances = rows.flatMap(row => Array.from({length: copies}, () => ({...row})));
    const actual = uniqueMapInventory({instances: instances.reverse()}).instances;
    assert.deepEqual(actual.map(r => [r._accountId, r._region]).sort(), scopes.sort());
  }), options);
});

test('renaming an unrelated function cannot change database protection', () => {
  fc.assert(fc.property(fc.uuid(), fc.boolean(), (id, reverse) => {
    const db = {id, type: 'RDS', _accountId: 'a', _region: 'east'};
    for (const name of [id, `${id}-other`]) {
      const fn = {...db, id: name, type: 'Lambda'};
      const assessments = [{...db, profile: {tier: 'at_risk'}}, {...fn, profile: {tier: 'protected'}}];
      enrichInventory([db, fn], [], reverse ? assessments.reverse() : assessments, []);
      assert.equal(db.budrTier, 'at_risk');
      assert.equal(fn.budrTier, 'protected');
    }
  }), options);
});
