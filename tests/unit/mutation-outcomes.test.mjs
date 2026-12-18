import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mapCollectionState, reportCount, uniqueMapInventory} from '../../src/modules/map-counts.js';
import {_budrTierCompliance} from '../../src/modules/budr-engine.js';

globalThis.localStorage={getItem:()=>null};
const {calcComplianceScore,classifyTier,estimateTotalEffort,muteKey,setMutedFindings} =
  await import('../../src/modules/compliance-view.js');
const {_rptVisibleContexts,_rptAccountLabel,_rptFilterByAccount,_rptScopedAppRows} =
  await import('../../src/modules/report-html.js');

test('report estimates preserve effort boundaries and rounding',()=>{
  for(const [low,med,high,label] of [[0,0,0,'~0 min'],[11,0,0,'~55 min'],[12,0,0,'~1 hr'],
    [0,1,0,'~2 hrs'],[5,5,0,'~8 hrs'],[6,5,0,'~1 day'],[0,0,2,'~2 days']]){
    const groups=['low','med','high'].map((effort,i)=>({findings:Array([low,med,high][i]).fill({effort})}));
    assert.equal(estimateTotalEffort(groups),label);
  }
});

test('compliance keeps exact grade boundaries and excludes only the muted finding',()=>{
  const examples = [
    [[],null,null,'#64748b'],[['CRITICAL'],0,'F','#ef4444'],[['HIGH'],50,'D','#f97316'],
    [['MEDIUM'],80,'B','#eab308'],[['LOW'],95,'A','#22c55e'],
    [['LOW','LOW','MEDIUM'],90,'A','#22c55e'],[['MEDIUM','MEDIUM','HIGH'],70,'C','#eab308'],
    [['HIGH','LOW'],73,'C','#eab308'],[['CRITICAL','LOW'],48,'F','#ef4444']
  ];
  for(const [values,score,grade,color] of examples){
    assert.deepEqual(calcComplianceScore(values.map(severity=>({severity}))),{score,grade,color});
  }
  const muted={severity:'CRITICAL',_accountId:'a',resource:'i-1',control:'test'};
  setMutedFindings(new Set([muteKey(muted)]));
  try {
    assert.equal(calcComplianceScore([muted]).score,null);
    assert.equal(calcComplianceScore([muted,{...muted,_accountId:'b',severity:'LOW'}]).score,95);
  } finally { setMutedFindings(new Set()); }
});

test('remediation effort affects high and medium severity priorities',()=>{
  for(const [severity,easy,normal] of [['CRITICAL','crit','crit'],['HIGH','crit','high'],
    ['MEDIUM','high','med'],['LOW','low','low']]){
    assert.equal(classifyTier({severity,control:'CIS 5.1'}),easy);
    assert.equal(classifyTier({severity,control:'NET-1'}),normal);
  }
});

test('critical tier compares known minutes at the boundary and reports missing evidence',()=>{
  const check=(rpo,rto)=>_budrTierCompliance('sample','critical',{rpo,rto,rtoWhy:'timing',rpoWhy:'backup'});
  assert.deepEqual(check(60,240),{status:'pass',issues:[],estRto:240,estRpo:60,targetRto:240,targetRpo:60,
    rtoWhy:'timing',rpoWhy:'backup'});
  const late=check(61,241);
  assert.equal(late.status,'warn');
  assert.deepEqual(late.issues,[
    {field:'RPO',severity:'warning',msg:'Est. RPO ~1 hr exceeds critical target of Hourly'},
    {field:'RTO',severity:'warning',msg:'Est. RTO ~4 hr exceeds critical target of 2-4 hours'}
  ]);
  assert.equal(check(Infinity,240).status,'fail');
  assert.deepEqual(check(Infinity,240).issues,[{field:'RPO',severity:'critical',msg:'No backup - RPO unrecoverable (target: Hourly)'}]);
  for(const args of [[null,0],[0,null]])assert.equal(check(...args).status,'unknown');
  for(const args of [['','critical',{}],['x','',{}],['missing','critical'],['x','missing',{}]]){
    assert.deepEqual(_budrTierCompliance(...args),{status:'unknown',issues:[]});
  }
  const zero=_budrTierCompliance('sample','critical',{rpo:0,rto:0});
  assert.equal(zero.rtoWhy,'');
  assert.equal(zero.rpoWhy,'');
  assert.equal(zero.status,'pass');
});

test('partial collection, absent sources and explicit empty inventories stay distinct',()=>{
  const ctx={_postureSources:[
    {accountId:'a',region:'east',counts:{instances:0,s3bk:0}},
    {accountId:'b',region:'west',counts:{instances:1},collectionIssues:{in_ec2:'ERROR'}}
  ]};
  assert.equal(reportCount(ctx,'instances',[],'b'),'Unknown');
  assert.equal(reportCount(ctx,'instances',[],'a'),0);
  assert.equal(reportCount(ctx,'instances',[{}]),'1 (partial)');
  assert.equal(reportCount(ctx,'instances',[]),'Unknown');
  assert.equal(reportCount(ctx,'instances',[{}],'a'),1);
  assert.equal(reportCount({},'instances',[]),'Unknown');
  assert.equal(reportCount({instances:[]},'instances',[]),0);
  const state=(resource,service='instances')=>mapCollectionState(ctx,service,resource);
  assert.equal(state({OwnerId:'a',_accountId:'b'}),'complete');
  assert.equal(state({_accountId:'a',_region:'west'}),'unknown');
  assert.equal(state({_accountId:'default',_region:'unknown'}),'partial');
  assert.equal(state({_region:'east'}),'complete');
  assert.equal(state({_region:'west'}),'unknown');
  assert.equal(state({_region:'west'},'s3bk'),'partial');
  assert.equal(state({OwnerId:'z'}),'unknown');
  ctx._postureSources=[{counts:{instances:0}}];
  assert.equal(state({_accountId:'a',_region:'west'}),'complete');
});

test('resource counts respect account and region, global identities and missing IDs',()=>{
  const a={InstanceId:'i-1',_accountId:'a',_region:'east'};
  const b={...a,_accountId:'b'}, west={...a,_region:'west'}, distinct={...a,InstanceId:'i-2'};
  const update={...a,Name:'updated'};
  const input=[a,b,west,distinct,update,null,42];
  assert.deepEqual(uniqueMapInventory({instances:input}).instances,[update,b,west,distinct]);
  assert.equal(input.length,7);
  const unknown=[{x:1},{x:2}];
  assert.equal(uniqueMapInventory({instances:unknown}).instances,unknown);
  for(const field of ['OwnerId','AccountId','_accountId','Region','_region','AvailabilityZone']){
    const pair=['east-1a','west-1b'].map(value=>({InstanceId:'i-1',[field]:value}));
    assert.equal(uniqueMapInventory({instances:pair}).instances.length,2,field);
  }
  const zones=[{Id:'/hostedzone/Z',_region:'east'},{Id:'Z',_region:'west'},{Id:'Z',OwnerId:'b'}];
  assert.deepEqual(uniqueMapInventory({zones}).zones,zones.slice(1));
});

test('service-specific fallback identifiers collapse only repeated copies',()=>{
  for(const [service,field] of [['albs','LoadBalancerName'],['tgs','TargetGroupName'],['ecsServices','serviceArn'],
    ['wafAcls','ARN'],['wafAcls','WebACLArn'],['wafAcls','WebACLId'],['wafAcls','Id']]){
    const rows=['one','one','two'].map(id=>({[field]:id}));
    assert.deepEqual(uniqueMapInventory({[service]:rows})[service],rows.slice(1));
  }
  const ecsServices=['a','b','b'].map(clusterArn=>({clusterArn,serviceName:'api'}));
  assert.deepEqual(uniqueMapInventory({ecsServices}).ecsServices,ecsServices.slice(0,2));
  const endpoint={OwnerId:'a',Region:'east',VpcId:'vpc-1'};
  const peer={VpcPeeringConnectionId:'pcx',RequesterVpcInfo:endpoint,AccepterVpcInfo:{...endpoint,VpcId:'vpc-2'}};
  const peerings=[peer,{...peer,_accountId:'b'}];
  for(const end of ['RequesterVpcInfo','AccepterVpcInfo']){
    for(const field of ['OwnerId','Region','VpcId'])peerings.push({...peer,[end]:{...peer[end],[field]:'other'}});
  }
  assert.deepEqual(uniqueMapInventory({peerings}).peerings,peerings.slice(1));
});

test('account filtering respects raw IDs, unique labels, duplicate names and ID collisions',()=>{
  const a={accountId:'a',accountLabel:'Data'},b={accountId:'b',accountLabel:'Ops'};
  const hidden={accountId:'c',visible:false,accountLabel:'Data'};
  globalThis.window={_loadedContexts:[a,b,hidden]};
  assert.deepEqual(_rptVisibleContexts(),[a,b]);
  const rows=[{account:'Data'},{_raw:{_accountId:'a'},_accountId:'b'},{_accountId:'a',account:'b'},
    {account:'a'},{account:'Ops'},{_accountId:'b'},{}];
  assert.equal(_rptFilterByAccount(rows,'all'),rows);
  assert.equal(_rptFilterByAccount(rows,''),rows);
  assert.deepEqual(_rptFilterByAccount(rows,'a'),rows.slice(1,4));
  assert.deepEqual(_rptFilterByAccount(rows,'b'),rows.slice(4,6));
  window._loadedContexts=[a,b,{accountId:'Ops'}];
  assert.deepEqual(_rptFilterByAccount(rows,'b'),[rows[5]]);
  window._loadedContexts=[a,{accountId:'b',accountLabel:'Data'}];
  assert.equal(_rptAccountLabel('a'),'Data (a)');
  assert.deepEqual(_rptFilterByAccount(rows,'a'),rows.slice(1,4));
  window._loadedContexts=[a,{accountId:'b',accountLabel:'east',region:'east'}];
  assert.equal(_rptAccountLabel('a'),'Data');
  assert.equal(_rptAccountLabel('b'),'b');
  assert.equal(_rptAccountLabel(''),'');
  assert.equal(_rptAccountLabel('other'),'other');
  delete window._loadedContexts;
  assert.deepEqual(_rptFilterByAccount(rows,'a'),rows.slice(1,4));
});

test('only matched resources in the selected account determine application tier',()=>{
  const resources=['low','high','medium','critical'].map((tier,i)=>({tier,_accountId:i===3?'b':'a'}));
  const app={name:'Auto'},fixed={name:'Fixed',tier:'low'}, empty={name:'None'};
  globalThis.window={_appRegistry:[app,fixed,empty],_matchAppResources:a=>a===empty?[]:resources};
  assert.deepEqual(_rptScopedAppRows('a'),[
    {app,matched:resources.slice(0,3),tier:'high'},{app:fixed,matched:resources.slice(0,3),tier:'low'}
  ]);
  assert.deepEqual(_rptScopedAppRows('all').map(row=>row.tier),['critical','low','low']);
  window._loadedContexts=[{accountId:'c',visible:false}];
  assert.equal(_rptScopedAppRows('all').length,2);
  window._appRegistry=[];
  assert.deepEqual(_rptScopedAppRows('all'),[]);
});

test('missing identities stay separate and service aliases never leak across collections',()=>{
  for(const field of ['LoadBalancerName','TargetGroupName','ARN','serviceArn']){
    const instances=[{[field]:'shared'},{[field]:'shared'}];
    assert.deepEqual(uniqueMapInventory({instances}).instances,instances);
  }
  for(const item of [{clusterArn:'a'},{serviceName:'b'},{}]){
    const ecsServices=[item,{...item}];
    assert.deepEqual(uniqueMapInventory({ecsServices}).ecsServices,ecsServices);
  }
  const ecsServices=[{clusterArn:'a',serviceName:'bc'},{clusterArn:'ab',serviceName:'c'}];
  const zones=[{Id:1},{Id:'part/hostedzone/Z'},{Id:'partZ'},{Name:'missing'}];
  const instances=[{InstanceId:'/hostedzone/Z'},{InstanceId:'Z'}];
  const inventory={ecsServices,zones,instances};
  assert.deepEqual(uniqueMapInventory(inventory),inventory);
});

test('peering identity needs both endpoints and is separate from a regional resource ID',()=>{
  const requester={VpcId:'vpc-a'},accepter={VpcId:'vpc-b'};
  for(const info of [{},{RequesterVpcInfo:requester},{AccepterVpcInfo:accepter}]){
    const peerings=['a','b','b'].map(OwnerId=>({VpcPeeringConnectionId:'pcx',OwnerId,...info}));
    assert.deepEqual(uniqueMapInventory({peerings}).peerings,peerings.slice(0,2));
  }
  const shared={RequesterVpcInfo:requester,AccepterVpcInfo:accepter};
  const instances=['a','b'].map(OwnerId=>({InstanceId:'i',OwnerId,...shared}));
  assert.deepEqual(uniqueMapInventory({instances}).instances,instances);
  const peerings=[{VpcPeeringConnectionId:'pcx',...shared},{VpcPeeringConnectionId:'pcx',...shared}];
  assert.deepEqual(uniqueMapInventory({peerings}).peerings,[peerings[1]]);
});

test('zone suffixes collapse to a region while regional tags and malformed suffixes stay distinct',()=>{
  const instances=[
    {InstanceId:'i',AvailabilityZone:'us-east-1a'},{InstanceId:'i',_region:'us-east-1'},
    {InstanceId:'i',AvailabilityZone:'us-east-1'},{InstanceId:'i',AvailabilityZone:'us-east-2a'}
  ];
  assert.deepEqual(uniqueMapInventory({instances}).instances,instances.slice(2));
});

test('all accounts and omitted filters use the full evidence for empty collections',()=>{
  const ctx={_postureSources:[{accountId:'a',counts:{instances:0}},{accountId:'b',counts:{instances:0}}]};
  assert.equal(reportCount(ctx,'instances',[], 'all'),0);
  assert.equal(reportCount(ctx,'instances',[]),0);
  assert.equal(mapCollectionState({},'instances'),'unknown');
  assert.equal(mapCollectionState({instances:[]},'instances'),'complete');
  ctx._postureSources[1].collectionIssues={in_ec2:'denied'};
  assert.equal(reportCount(ctx,'instances',[{}],'all'),'1 (partial)');
  assert.equal(reportCount(ctx,'instances',[],'b'),'Unknown');
});

test('a missing scope never inherits a user label or collapses with a literal placeholder',()=>{
  // Include the observed injected fallback as an adversarial imported label.
  const labels=['Unknown','unassigned','N/A','Stryker was here!'];
  for(const label of labels){
    globalThis.window={_loadedContexts:[{accountId:'a',accountLabel:label}]};
    const named={account:label};
    assert.deepEqual(_rptFilterByAccount([{},named],'a'),[named]);
    for(const field of ['_accountId','_region']){
      const instances=[{InstanceId:'i'},{InstanceId:'i',[field]:label}];
      assert.deepEqual(uniqueMapInventory({instances}).instances,instances,field);
    }
    for(const field of ['OwnerId','Region']){
      const peer={VpcPeeringConnectionId:'pcx',RequesterVpcInfo:{VpcId:'a'},AccepterVpcInfo:{VpcId:'b'}};
      const peerings=[peer,{...peer,RequesterVpcInfo:{VpcId:'a',[field]:label}}];
      assert.deepEqual(uniqueMapInventory({peerings}).peerings,peerings,field);
    }
  }
});

test('blank or unclassified resource tiers never override the default application tier',()=>{
  globalThis.window={_appRegistry:[{name:'App'}],_matchAppResources:()=>[{}, {tier:''},{tier:'unrated'}]};
  assert.equal(_rptScopedAppRows('all')[0].tier,'low');
});

test('account names require unambiguous visible context, including an ID reused as a label',()=>{
  globalThis.window={};
  assert.deepEqual(_rptVisibleContexts(),[]);
  assert.equal(_rptAccountLabel(null),'');
  const a={accountId:'a',accountLabel:'Operations',region:'east'};
  const rows=[{account:'a'},{account:'Operations'},{}];
  window._loadedContexts=[a,{accountId:'b',accountLabel:'Dev',region:'west'}];
  assert.equal(_rptAccountLabel('a'),'Operations');
  assert.deepEqual(_rptFilterByAccount(rows,'a'),rows.slice(0,2));
  window._loadedContexts.push({accountId:'Operations',accountLabel:'Another name'});
  assert.deepEqual(_rptFilterByAccount(rows,'a'),[rows[0]]);
  window._loadedContexts=[{accountId:'a',accountLabel:'a'},{accountId:'b',accountLabel:'a'}];
  assert.equal(_rptAccountLabel('a'),'a');
  window._loadedContexts=[{accountId:'a',accountLabel:'',region:''}];
  assert.equal(_rptAccountLabel('a'),'a');
});

test('unfiltered applications include unmatched rows, absent registries stay empty and medium outranks low',()=>{
  globalThis.window={_matchAppResources:()=>[]};
  assert.deepEqual(_rptScopedAppRows('all'),[]);
  const app={name:'Empty'},mixed={name:'Mixed'};
  const matched=[{tier:'low'},{tier:'medium'},{tier:'medium'}];
  window._appRegistry=[app,mixed];
  window._matchAppResources=row=>row===mixed?matched:[];
  window._loadedContexts=[{accountId:'a',visible:true}];
  assert.deepEqual(_rptScopedAppRows('all'),[{app,matched:[],tier:'low'},{app:mixed,matched,tier:'medium'}]);
  delete window._loadedContexts;
  assert.equal(_rptScopedAppRows('all').length,2);
});
