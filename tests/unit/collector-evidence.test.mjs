import assert from 'node:assert/strict';
import test from 'node:test';
import {reconcileCollectorDirectory} from '../../src/modules/collector-evidence.js';

const name='flow-logs.json',id='in_flowlogs',match=file=>file===name?id:null;
const flow={ResourceId:'vpc-example',FlowLogStatus:'ACTIVE',DeliverLogsStatus:'SUCCESS'};
const list={FlowLogs:[flow]},empty={FlowLogs:[]};
function read(log,payload){
  const files={'_export-log.json':log};
  if(payload!==undefined)files[name]=payload;
  return reconcileCollectorDirectory(files,match);
}
test('only matching successful collector records supply evidence',()=>{
  for(const [status,count,payload] of [['EMPTY',0,empty],['OK',1,list]]){
    const result=read([{file:name,status,count}],JSON.stringify(payload));
    assert.deepEqual(result,{textareas:{[id]:payload},issues:{},snapshot:true});
  }
  for(const [status,count,payload,issue] of [
    ['ERROR',1,list,'ERROR'],['PARTIAL',1,list,'ERROR'],['OK',2,list,'INVALID'],['EMPTY',0,list,'INVALID'],
    ['OK',1,undefined,'MISSING'],['EMPTY',0,{},'INVALID'],['OK',1,{FlowLogs:[null]},'INVALID'],
    ['OK',0,empty,'INVALID'],['EMPTY','0',empty,'INVALID']
  ]){
    const result=read([{file:name,status,count}],payload);assert.deepEqual(result.textareas,{});
    assert.equal(result.issues[id],issue);
  }
});
test('ambiguous, malformed and absent manifest entries cannot credit orphaned data files',()=>{
  const row={file:name,status:'OK',count:1};
  for(const log of [[],null,'{broken',[row,row],[{file:'unrelated.json',status:'OK',count:1}]]){
    assert.deepEqual(read(log,list).textareas,{});
  }
  assert.deepEqual(read([{label:'VPC Flow Logs',status:'EMPTY',bytes:15}],empty).textareas,{[id]:empty});
  assert.deepEqual(reconcileCollectorDirectory({[name]:JSON.stringify(list)},match).textareas,{[id]:list});
});


test('the collector contract reconciles every input across completed, empty and failed runs',async()=>{
  const {readFile}=await import('node:fs/promises');
  const catalog=JSON.parse(await readFile(new URL('../../scripts/collector-catalog.json',import.meta.url),'utf8'));
  assert.equal(catalog.length,46);
  for(const spec of catalog){
    const accepted={},empty={};
    for(const path of spec.paths){
      const keys=path.split('.');
      let filledParent=accepted,emptyParent=empty;
      for(const key of keys.slice(0,-1)){
        filledParent=filledParent[key]??={}; emptyParent=emptyParent[key]??={};
      }
      filledParent[keys.at(-1)]=path==='QueueUrls'?['https://example.invalid/test-queue']:[{Id:'example'}];
      emptyParent[keys.at(-1)]=[];
    }
    for(const [status,payload,count] of [['OK',accepted,spec.paths.length],['EMPTY',empty,0],['ERROR',accepted,0]]){
      const files={'_export-log.json':[{file:spec.file,status,count}],[spec.file]:payload};
      const result=reconcileCollectorDirectory(files,()=>spec.file);
      assert.deepEqual(result.textareas,status==='ERROR'?{}:{[spec.file]:payload},spec.file+' '+status);
      assert.deepEqual(result.issues,status==='ERROR'?{[spec.file]:'ERROR'}:{});
    }
  }
});

