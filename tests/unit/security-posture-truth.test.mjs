import assert from 'node:assert/strict';
import {test} from 'node:test';
import {getPostureRows,validPostureSnapshots} from '../../src/modules/security-posture.js';

const a='111111111111',b='222222222222';
const filter=(items,id)=>id==='all'?items:items.filter(item=>item._accountId===id);
const service=(ctx,id,key)=>getPostureRows(ctx,id,filter).find(row=>row.key===key);
test('fully collected conflicting sources do not let an enabled detector give a disabled detector credit',()=>{
  const counts={guarddutyDetectors:1};
  const ctx={vpcs:[],guarddutyDetectors:[{_accountId:a,_region:'us-east-1',Status:'ENABLED'},
    {_accountId:b,_region:'us-west-2',Status:'DISABLED'}],
    _postureSources:[{accountId:a,region:'us-east-1',counts},{accountId:b,region:'us-west-2',counts}]};
  assert.equal(service(ctx,a,'guarddutyDetectors').status,'PASS');
  assert.equal(service(ctx,b,'guarddutyDetectors').status,'FAIL');
  assert.equal(service(ctx,'all','guarddutyDetectors').status,'PARTIAL');
});

test('a missing nested setting is unknown for a collected item without a conclusive status',()=>{
  const ctx={vpcs:[],guarddutyDetectors:[{DetectorId:'fixture'}],secrets:[{Name:'example'}],
    configRecorders:[{name:'example'}],kmsKeys:[{KeyId:'example'}],ecrRepos:[{repositoryName:'example'}]};
  for(const key of ['guarddutyDetectors','secrets','configRecorders','kmsKeys','ecrRepos'])
    assert.equal(service(ctx,'all',key).status,'UNKNOWN',key);
});

test('only supported statuses with one row per service and one snapshot per account can be reopened',()=>{
  const row={key:'guarddutyDetectors',status:'UNKNOWN',details:'Collection failed'};
  const snap={account:a,rows:[row]};
  assert.equal(validPostureSnapshots([snap]),true);
  assert.equal(validPostureSnapshots([snap,snap]),false);
  assert.equal(validPostureSnapshots([{...snap,rows:[row,row]}]),false);
  assert.equal(validPostureSnapshots([{...snap,rows:[{...row,status:'PROBABLY'}]}]),false);
});
