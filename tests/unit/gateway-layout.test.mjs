import { test } from 'node:test';
import assert from 'node:assert/strict';
import { positionVpcGateways } from '../../src/modules/gateway-layout.js';

const radius = 20, clearance = 80;
function layout(rows, ids, height = 600) {
  const subnets = rows.map(([port], i) => ({sub:{SubnetId:'subnet-' + i}, y:port-6, h:64}));
  const tables = Object.fromEntries(rows.map(([,targets], i) => [
    'subnet-' + i, {Routes:targets.map(id => ({NatGatewayId:id}))}
  ]));
  return positionVpcGateways({y:0,h:height,subs:subnets}, ids.map(id=>({id})), tables, radius, clearance)
    .map(({gw,gy}) => [gw.id,gy]);
}

test('multiple destinations on one subnet count as one gateway junction', () => {
  assert.deepEqual(layout([[100,['nat','nat','nat']], [160,['nat']], [240,['nat']]], ['nat']), [['nat',160]]);
});

test('an even gateway fan-in chooses an actual central junction; one connector stays straight', () => {
  assert.deepEqual(layout([[90,['a']], [130,['a']], [231,['a']], [475,['a']], [360,['b']]], ['a','b']),
    [['a',231], ['b',360]]);
});

test('neighboring gateways use other eligible ports; a cramped lane stays within the VPC', () => {
  assert.deepEqual(layout([[100,['a','b']], [130,['a','b']], [220,['a','b']]], ['a','b']), [['a',130], ['b',220]]);
  assert.deepEqual(layout([[70,['a','b','c']]], ['a','b','c'], 150), [['a',40], ['b',80], ['c',120]]);
});

