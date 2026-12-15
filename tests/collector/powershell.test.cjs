const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {execFile,execFileSync}=require('node:child_process');
const {promisify}=require('node:util');
const {prepareResponses,definitions,multistep,sentinel}=require('../support/mock-collector-cli.cjs');

const root=path.resolve(__dirname,'../..');
const read=async file=>JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,''));
const filenames=[...definitions.map(d=>d[1]),...multistep.map(d=>d[0])].sort();
const globalNames=['s3-buckets.json','hosted-zones.json','r53-records.json','cloudfront.json','iam.json'];

async function setup(){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mapper-ps-collector-'));
  const powershell=execFileSync('where.exe',['pwsh.exe'],{encoding:'utf8'}).trim().split(/\r?\n/)[0];
  const fixture=await prepareResponses(dir);
  const quote=str=>"'"+str.replace(/'/g,"''")+"'";
  await fs.writeFile(path.join(dir,'aws.ps1'),'& '+quote(process.execPath)+' '+quote(require.resolve('../support/mock-collector-cli.cjs'))+' @args\nexit $LASTEXITCODE\n');
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^aws_|^path$/i.test(k)));
  Object.assign(env,{Path:[dir,path.join(env.SystemRoot,'System32')].join(';'),HOME:dir,USERPROFILE:dir,
    AWS_CONFIG_FILE:path.join(dir,'missing-config'),AWS_SHARED_CREDENTIALS_FILE:path.join(dir,'missing-credentials'),
    AWS_MAPPER_STUB_FIXTURES:fixture,AWS_MAPPER_STUB_LOG:path.join(dir,'calls.jsonl'),AWS_EC2_METADATA_DISABLED:'true',
    AWS_ENDPOINT_URL:'http://127.0.0.1:9',AWS_DEFAULT_REGION:'us-east-1'});
  return {dir,env,powershell};
}
async function run(ctx,mode,args=['-Profile','synthetic.readonly','-Region','us-east-1']){
  const out=path.join(ctx.dir,mode);
  const result=await promisify(execFile)(ctx.powershell,['-NoProfile','-NonInteractive','-File',path.join(root,'scripts/export-aws-data.ps1'),
    ...args,'-OutputDir',out,'-MaxParallel','6'],{env:{...ctx.env,AWS_MAPPER_STUB_MODE:mode},timeout:115000})
    .then(r=>({...r,code:0}),e=>({code:e.code,stdout:e.stdout,stderr:e.stderr}));
  return {out,...result};
}

test('PowerShell performs metadata-only inventory for 46 inputs and distinguishes successful empties from denied or malformed sources',
  {skip:process.platform!=='win32',timeout:160000},async()=>{
  const ctx=await setup();
  try{
    for(const mode of ['complete','empty','partial','malformed','all-error']){
      const {out,code,stdout,stderr}=await run(ctx,mode);
      assert.equal(code,mode==='all-error'?2:0,stdout+'\n'+stderr);
      const log=await read(path.join(out,'_export-log.json'));
      assert.equal(log.length,46,'one ledger entry per data source');
      const written=(await fs.readdir(out)).filter(x=>x!=='_export-log.json').sort();
      if(mode==='complete'||mode==='empty')assert.deepEqual(written,filenames);
      const errors=log.filter(r=>r.status==='ERROR').map(r=>r.file).sort();
      if(mode==='partial')assert.deepEqual(errors,['subnets.json','ecs-services.json','r53-records.json','kms-keys.json','guardduty-detectors.json'].sort());
      if(mode==='malformed')assert.deepEqual(errors,['subnets.json']);
      if(mode==='all-error')assert.equal(errors.length,46);
      for(const entry of log){
        assert.equal(written.includes(entry.file),entry.status!=='ERROR',entry.file);
        if(mode==='empty')assert.equal(entry.status,'EMPTY',entry.file);
        if(mode==='complete')assert.equal(entry.status,'OK',entry.file);
      }
      const content=await Promise.all((await fs.readdir(out)).map(name=>fs.readFile(path.join(out,name),'utf8')));
      assert.ok(!content.join('').includes(sentinel));assert.ok(!stdout.includes(sentinel));assert.ok(!stderr.includes(sentinel));
      if(mode==='complete'){
        const zones=await read(path.join(out,'r53-records.json'));assert.ok(zones.ResourceRecordSets.every(r=>r.HostedZoneId));
        const services=await read(path.join(out,'ecs-services.json'));assert.ok(services.services.every(s=>s.clusterArn&&s.serviceArn));
        const fn=(await read(path.join(out,'lambda-functions.json'))).Functions[0];
        assert.ok(Object.values(fn.Environment.Variables).includes('[REDACTED]'));
        const keys=await read(path.join(out,'kms-keys.json'));assert.ok(keys.Keys.some(k=>k.KeyRotationEnabled===false));
      }
    }
  }finally{await fs.rm(ctx.dir,{recursive:true,force:true,maxRetries:4})}
});

test('PowerShell multi-profile region discovery keeps non-VPC inventories and collects account-wide metadata once',
  {skip:process.platform!=='win32',timeout:120000},async()=>{
  const ctx=await setup();
  try{
    const {out,code,stdout}=await run(ctx,'complete',['-Profiles','synthetic.readonly,another.profile','-AllRegions']);
    assert.equal(code,0,stdout);
    for(const profile of ['synthetic.readonly','another.profile']){
      const prefix=path.join(out,profile),global=await read(path.join(prefix,'_export-log.json'));
      assert.deepEqual(global.map(s=>s.file).sort(),[...globalNames].sort());
      const west=path.join(prefix,'us-west-2'),westLog=await read(path.join(west,'_export-log.json'));
      assert.equal(westLog.length,41);
      assert.deepEqual((await read(path.join(west,'vpcs.json'))).Vpcs,[]);
      assert.ok((await read(path.join(west,'ssm-parameters.json'))).Parameters.length);
      assert.ok(!westLog.some(e=>globalNames.includes(e.file)));
    }
    const calls=(await fs.readFile(ctx.env.AWS_MAPPER_STUB_LOG,'utf8')).trim().split(/\r?\n/).map(line=>JSON.parse(line));
    assert.equal(calls.filter(r=>r.command==='iam get-account-authorization-details').length,2);
    assert.equal(calls.filter(r=>r.command==='ec2 describe-regions').length,2);
    assert.ok(calls.filter(r=>r.command==='ec2 describe-snapshots').every(r=>r.args.includes('self')));
  }finally{await fs.rm(ctx.dir,{recursive:true,force:true,maxRetries:4})}
});
