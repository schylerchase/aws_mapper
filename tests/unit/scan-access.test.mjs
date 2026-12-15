import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import access from '../../scan-access.cjs';

const region = 'us-east-1';
const keys = {mode:'keys',region,key:randomBytes(10).toString('hex').toUpperCase(),
  secret:randomBytes(30).toString('base64'),token:randomBytes(30).toString('base64')};
const result = {stdout:JSON.stringify({Account:'111122223333',Arn:'arn:aws:sts::111122223333:assumed-role/Reader/session'})};

test('key check and scan use the same private environment exactly once', async () => {
  const sender = {};
  const base = {AWS_PROFILE:'ambient',AWS_WEB_IDENTITY_TOKEN_FILE:'ambient',AWS_ENDPOINT_URL:'untrusted'};
  const identity = await access.check(sender,keys,base,async (args, {env}) => {
    assert.deepEqual(args,['sts','get-caller-identity','--output','json','--region',region]);
    assert.ok(env.AWS_SECRET_ACCESS_KEY === keys.secret && env.AWS_SESSION_TOKEN === keys.token);
    assert.ok(!env.AWS_PROFILE && !env.AWS_WEB_IDENTITY_TOKEN_FILE && !env.AWS_ENDPOINT_URL);
    return result;
  });
  assert.deepEqual(identity,{account:'111122223333',principal:'assumed-role/Reader'});
  assert.equal(access.consume({}, {region}),undefined);
  assert.ok(access.consume(sender,{region}).env.AWS_SECRET_ACCESS_KEY === keys.secret);
  assert.equal(access.consume(sender,{region}),undefined);
  assert.equal(base.AWS_PROFILE,'ambient');
  assert.ok(!base.AWS_SECRET_ACCESS_KEY);
});

test('SSO uses the requested profile and rejects changed scope',async () => {
  const sender = {}, commands = [], profile = 'read.only';
  await access.check(sender,{mode:'sso',region,profile},{AWS_SECRET_ACCESS_KEY:keys.secret},async(args,{env})=>{
    assert.ok(!env.AWS_SECRET_ACCESS_KEY);
    commands.push(args);
    return result;
  });
  assert.deepEqual(commands[0],['sso','login','--profile',profile]);
  assert.deepEqual(commands[1].slice(-2),['--profile',profile]);
  assert.equal(access.consume(sender,{region:'us-west-2',profile}),undefined);
  assert.equal(access.consume(sender,{region,profile}),undefined);
});

test('invalid, root, canceled and failed checks cannot start scans or leak CLI errors',async()=>{
  const sender = {};
  for(const invalid of [{mode:'profile',region,profile:'../test'}, {...keys,region:'--help'}, {...keys,secret:''}]){
    assert.ok((await access.check(sender,invalid,{},async()=>result)).error);
  }
  const denied = await access.check(sender,keys,{},async()=>{throw Error(keys.secret)});
  assert.ok(denied.error && !denied.error.includes(keys.secret));
  const root = await access.check(sender,keys,{},async()=>({stdout:JSON.stringify({Account:'111122223333',Arn:'arn:aws:iam::111122223333:root'})}));
  assert.match(root.error,/Root/);
  const late = access.check(sender,keys,{},async()=>result);
  access.discard(sender);
  assert.ok((await late).error);
  assert.equal(access.consume(sender,{region}),undefined);
});
