const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path');
const {fixture}=require('../support/bash-collector-fixture.cjs');
const {definitions,multistep,operations,sentinel}=require('../support/mock-collector-cli.cjs');

const files=[...definitions.map(([,file,,collection])=>[file,collection]),...multistep.map(([file,,collection])=>[file,collection])];
const profile='synthetic.readonly';
const flag=(args,name)=>args.includes(name)?args[args.indexOf(name)+1]:undefined;
async function records(file){return JSON.parse((await fs.readFile(file,'utf8')).replace(/^\ufeff/,''));}
async function tree(dir){
  const result=[];
  for(const entry of await fs.readdir(dir,{withFileTypes:true})){
    const file=path.join(dir,entry.name);
    if(entry.isDirectory())result.push(...await tree(file));else result.push(file);
  }
  return result;
}
function checkRun(run){
  assert.equal(run.error,undefined,run.error?.message);
  assert.equal(run.status,0,(run.stderr+run.stdout).slice(-2200));
  assert.ok(!run.stdout.includes(sentinel)&&!run.stderr.includes(sentinel),'collector disclosed a field value to the terminal');
}
async function calls(file,profiles=[profile]){
  const text=await fs.readFile(file,'utf8');
  const calls=text.trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
  assert.ok(calls.length>=42,'expected to exercise direct and multi-step collectors');
  for(const c of calls){
    assert.ok(operations.has(c.command),c.command);
    assert.ok(profiles.includes(flag(c.args,'--profile')),c.command+' profile');
    if(c.command==='configure get')assert.ok(c.args.includes('region'),'only the selected region may be read from config');
    else assert.equal(flag(c.args,'--output'),'json',c.command+' JSON output');
    assert.ok(!c.args.includes('--no-paginate'),c.command+' must retain normal AWS CLI pagination');
  }
  return calls;
}

test('standalone Bash exports readable metadata for all 46 collections and strips sensitive fields', {timeout:240000},async t=>{
  const f=await fixture(t);
  const run=f.run(['-p',profile,'-r','us-east-1','-o','single'],'complete');checkRun(run);
  const dir=path.join(f.dir,'single'),exports=await tree(dir);
  assert.equal(files.length,46);
  const source=await fs.readFile(path.join(__dirname,'../../src/app-core.js'),'utf8');
  const inputs=source.slice(source.indexOf('const inputSections=['),source.indexOf('// Account detection'));
  const keys=[...inputs.matchAll(/id:'in_(\w+)'/g)].map(m=>m[1]).sort();
  assert.deepEqual([...definitions.map(d=>d[2]),...multistep.map(d=>d[1])].sort(),keys);
  const log=await records(path.join(dir,'_export-log.json'));
  for(const [name] of files)assert.ok(log.some(r=>r.file===name&&r.status==='OK'),name+' missing OK status');
  for(const [filename,key] of files){
    const file=exports.find(file=>path.basename(file)===filename);assert.ok(file,filename);
    const json=await records(file),list=key.split('.').reduce((o,k)=>o?.[k],json)??(filename==='r53-records.json'?json.RecordSets:null);
    assert.ok(Array.isArray(list)&&list.length>0,filename+' / '+key);
  }
  for(const file of exports){
    assert.ok(!(await fs.readFile(file,'utf8')).includes(sentinel),path.basename(file)+' leaked synthetic marker');
  }
  const seen=await calls(f.log);
  for(const [command,file] of definitions){
    const invocation=seen.find(c=>c.command===command);
    assert.ok(invocation,file+' operation');assert.equal(flag(invocation.args,'--region'),'us-east-1',command);
  }
  assert.equal(flag(seen.find(c=>c.command==='ec2 describe-snapshots').args,'--owner-ids'),'self');
  assert.equal(flag(seen.find(c=>c.command==='wafv2 list-web-acls').args,'--scope'),'REGIONAL');
  const fn=(await records(path.join(dir,'lambda-functions.json'))).Functions[0];
  assert.ok(fn.FunctionName&&fn.Runtime&&fn.VpcConfig?.VpcId,'lambda metadata');
  assert.equal(fn.Environment.Variables.FAKE_PASSWORD,'[REDACTED]');
  const vpn=(await records(path.join(dir,'vpn-connections.json'))).VpnConnections[0];
  assert.ok(vpn.VpnConnectionId&&vpn.VpnGatewayId);assert.equal(vpn.CustomerGatewayConfiguration,undefined);
  const logGroup=(await records(path.join(dir,'log-groups.json'))).logGroups[0];assert.ok(logGroup.retentionInDays);
  for(const filename of ['r53-records.json','kms-keys.json','ecs-services.json','guardduty-detectors.json']){
    const obj=await records(path.join(dir,filename)),rows=Object.values(obj).find(Array.isArray);
    if(filename==='r53-records.json'){
      assert.ok(rows.every(r=>r.HostedZoneId),'record sets must keep their zone ID');
      assert.ok(rows.some(r=>r.Type==='TXT'&&r.ResourceRecords[0].Value==='[REDACTED]'));
      assert.ok(rows.some(r=>r.Type==='SPF'&&r.ResourceRecords[0].Value==='[REDACTED]'));
      assert.ok(rows.some(r=>r.Type==='A'&&r.ResourceRecords[0].Value==='192.0.2.1'),'non-secret record content');
    }
    if(filename==='kms-keys.json')assert.ok(rows.some(r=>r.KeyRotationEnabled===false),'known false key rotation');
    if(filename==='guardduty-detectors.json')assert.ok(rows.every(r=>r.DetectorId),'detectors must retain their list IDs');
  }
});

test('all-regions export retains a useful region with no VPCs and writes global collections once',{timeout:240000},async t=>{
  const f=await fixture(t);checkRun(f.run(['-p',profile,'-a','-o','regions'],'complete'));
  const paths=await tree(path.join(f.dir,'regions'));
  function get(region,name){const found=paths.find(p=>p.endsWith(path.sep+region+path.sep+name));assert.ok(found,region+'/'+name);return records(found);}
  assert.ok((await get('us-east-1','vpcs.json')).Vpcs.length>0);
  assert.deepEqual((await get('us-west-2','vpcs.json')).Vpcs,[]);
  assert.ok((await get('us-west-2','snapshots.json')).Snapshots.length>0);
  for(const name of ['iam.json','hosted-zones.json','r53-records.json','cloudfront.json','s3-buckets.json']){
    assert.equal(paths.filter(p=>path.basename(p)===name).length,1,name);
  }
  const seen=await calls(f.log);assert.ok(seen.some(c=>c.command==='ec2 describe-regions'));
  assert.ok(seen.some(c=>c.command==='ec2 describe-snapshots'&&flag(c.args,'--region')==='us-west-2'));
});

test('empty successful fan-outs retain count evidence; denied children never become empty results',{timeout:240000},async t=>{
  const f=await fixture(t);
  checkRun(f.run(['-p',profile,'-r','us-east-1','-o','empty'],'empty'));
  const multiFiles=multistep.map(([file])=>file);
  const emptyDir=path.join(f.dir,'empty'),emptyLog=await records(path.join(emptyDir,'_export-log.json'));
  for(const name of multiFiles){
    const obj=await records(path.join(emptyDir,name));assert.ok(Object.values(obj).some(v=>Array.isArray(v)&&!v.length),name);
    assert.ok(emptyLog.some(row=>row.file===name&&row.status==='EMPTY'),name+' did not record EMPTY');
  }
  const existing=path.join(f.dir,'existing','subnets.json');
  await fs.mkdir(path.dirname(existing));const previous='{"Subnets":[{"SubnetId":"fixture-previous"}]}';
  await fs.writeFile(existing,previous);
  const reuse=f.run(['-p',profile,'-r','us-east-1','-o','existing'],'partial');
  assert.equal(reuse.error,undefined);assert.notEqual(reuse.status,0);
  assert.equal(await fs.readFile(existing,'utf8'),previous);
  checkRun(f.run(['-p',profile,'-r','us-east-1','-o','partial'],'partial'));
  const part=path.join(f.dir,'partial'), log=await records(path.join(part,'_export-log.json'));
  for(const name of ['subnets.json',...multiFiles]){
    assert.ok(log.some(row=>row.file===name&&row.status==='ERROR'),'expected failure for '+name);
    await assert.rejects(fs.access(path.join(part,name)),{code:'ENOENT'});
  }
  assert.ok((await records(path.join(part,'vpcs.json'))).Vpcs.length>0);
});


test('all refused reads fail explicitly and malformed data is never imported as successful', {timeout:240000},async t=>{
  const f=await fixture(t);
  const denied=f.run(['--profile',profile,'--region','us-east-1','--output','denied'],'all-error');
  assert.equal(denied.error,undefined);assert.notEqual(denied.status,0);
  const out=path.join(f.dir,'denied');
  const names=await fs.readdir(out).catch(()=>[]);
  assert.ok(!files.some(([name])=>names.includes(name)),'no fabricated resource files on failure');
  const bad=f.run(['-p',profile,'-r','us-east-1','-o','malformed'],'malformed');checkRun(bad);
  const log=await records(path.join(f.dir,'malformed','_export-log.json'));
  assert.ok(log.some(r=>r.file==='subnets.json'&&r.status==='ERROR'));
  await assert.rejects(fs.access(path.join(f.dir,'malformed','subnets.json')),{code:'ENOENT'});
});

test('multiple profiles preserve configured flags and separate their regional and global results',{timeout:240000},async t=>{
  const f=await fixture(t),profiles=[profile,'synthetic_other'];
  checkRun(f.run(['-P',profiles.join(','),'--all-regions','-j','2','-o','multi-profile'],'complete'));
  for(const name of profiles){
    const profileDir=path.join(f.dir,'multi-profile',name);
    assert.ok((await records(path.join(profileDir,'iam.json'))).RoleDetailList.length>0);
    assert.ok((await records(path.join(profileDir,'us-east-1','vpcs.json'))).Vpcs.length>0);
    assert.deepEqual((await records(path.join(profileDir,'us-west-2','vpcs.json'))).Vpcs,[]);
    assert.ok((await records(path.join(profileDir,'us-west-2','snapshots.json'))).Snapshots.length>0);
  }
  const seen=await calls(f.log,profiles);
  for(const name of profiles){
    const per=seen.filter(c=>flag(c.args,'--profile')===name);
    assert.equal(per.filter(c=>c.command==='iam get-account-authorization-details').length,1);
    assert.ok(per.some(c=>c.command==='ec2 describe-volumes'&&flag(c.args,'--region')==='us-west-2'));
  }
});
