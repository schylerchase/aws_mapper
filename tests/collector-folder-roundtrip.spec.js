const {test,expect}=require('./support/browser-test');
const fs=require('node:fs/promises');
const {isDeepStrictEqual}=require('node:util');
const path=require('node:path');
const {BASE}=require('./helpers');
const {checkDemoTransitions,expectVisibleVpcs}=require('./support/live-workspace.cjs');

// Explicit expected output filenames keep collector/mapper renames observable.
const filenames={
  "vpcs": "vpcs",
  "subnets": "subnets",
  "rts": "route-tables",
  "sgs": "security-groups",
  "nacls": "network-acls",
  "enis": "network-interfaces",
  "igws": "internet-gateways",
  "nats": "nat-gateways",
  "vpces": "vpc-endpoints",
  "ec2": "ec2-instances",
  "rds": "rds-instances",
  "ecs": "ecs-services",
  "lambda": "lambda-functions",
  "elasticache": "elasticache-clusters",
  "redshift": "redshift-clusters",
  "albs": "load-balancers",
  "tgs": "target-groups",
  "peer": "vpc-peering",
  "vpn": "vpn-connections",
  "tgwatt": "tgw-attachments",
  "vols": "volumes",
  "snaps": "snapshots",
  "s3": "s3-buckets",
  "r53": "hosted-zones",
  "r53records": "r53-records",
  "waf": "waf-web-acls",
  "cf": "cloudfront",
  "iam": "iam",
  "cloudtrail": "cloudtrail-trails",
  "cwalarms": "cloudwatch-alarms",
  "loggroups": "log-groups",
  "flowlogs": "flow-logs",
  "configrecorders": "config-recorders",
  "configrules": "config-rules",
  "configconformance": "config-conformance-packs",
  "securityhub": "securityhub-standards",
  "accessanalyzer": "access-analyzers",
  "kmskeys": "kms-keys",
  "guardduty": "guardduty-detectors",
  "secrets": "secrets",
  "ssmparams": "ssm-parameters",
  "ecr": "ecr-repositories",
  "asg": "auto-scaling-groups",
  "apigw": "api-gateways",
  "sns": "sns-topics",
  "sqs": "sqs-queues"
};
function withoutMapperMetadata(value){
  return JSON.parse(JSON.stringify(value,(key,item)=>key.startsWith('_')?undefined:item));
}

async function checkVisibleCollections(page,accounts){
  await checkDemoTransitions(page);
  for(const account of accounts){
    const expected=JSON.parse(JSON.stringify(account.textareas));
    const other=accounts.find(candidate=>candidate.accountId!==account.accountId);
    const chip=page.locator('#mergeAcctChips .merge-acct-chip').filter({hasText:other.accountId});
    await chip.click();
    await expect(chip).toHaveClass(/hidden-chip/);
    await expectVisibleVpcs(page,account.textareas.in_vpcs.Vpcs.map(v=>v.VpcId));
    await expect.poll(async()=>{
      const actual=await page.locator('textarea.ji').evaluateAll(fields=>
        Object.fromEntries(fields.map(field=>[field.id,field.value?JSON.parse(field.value):null])));
      return Object.keys(expected).filter(id=>!isDeepStrictEqual(withoutMapperMetadata(actual[id]),expected[id]));
    },{timeout:30000,message:'Visible collection values match '+account.accountId+' and '+account.folderRegion}).toEqual([]);
    await chip.click();
    await expect(chip).not.toHaveClass(/hidden-chip/);
    await expectVisibleVpcs(page,accounts.flatMap(a=>a.textareas.in_vpcs.Vpcs.map(v=>v.VpcId)));
  }
}

// Covers: src/app-core.js
test('a busy browser still refreshes the selected account before showing its inventory',async({page})=>{
  await page.addInitScript(()=>{
    const idle=window.requestIdleCallback.bind(window);
    window.requestIdleCallback=(task,options)=>{
      if(options?.timeout!==100)return idle(task,options);
      window.expiredWorkspaceBatches=(window.expiredWorkspaceBatches||0)+1;
      return setTimeout(()=>task({didTimeout:true,timeRemaining:()=>0}),10);
    };
  });
  await page.goto(BASE);
  if(page.archived)await page.locator('#helpBtn').click({button:'right'});
  await page.locator('#onboardSkip').click();
  await expect(page.locator('#onboardOverlay')).toBeHidden();
  await page.locator('#landingDemo').click();
  const chips=page.locator('#mergeAcctChips .merge-acct-chip');
  const other=chips.filter({hasText:'444455556666'});
  await expect(page.locator('textarea.ji.valid')).toHaveCount(46,{timeout:20000});
  const before=await page.evaluate(()=>window.expiredWorkspaceBatches||0);
  await other.click();
  await expect(other).toHaveClass(/hidden-chip/);
  await expect.poll(()=>page.evaluate(()=>window.expiredWorkspaceBatches||0)).toBeGreaterThan(before+5);
  await expect.poll(()=>page.locator('#in_vpcs').evaluate(el=>
    [...new Set(JSON.parse(el.value).Vpcs.map(v=>v.OwnerId))])).toEqual(['111122223333']);
});

test('collector directories round-trip all 46 datasets under both original accounts and regions',async({page},info)=>{
  test.setTimeout(180000);
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));await page.goto(BASE);
  const routed=await page.evaluate(names=>Object.fromEntries(Object.values(names).map(basename=>
    [basename,matchFile(basename+'.json')])),filenames);
  expect(routed).toEqual(Object.fromEntries(Object.entries(filenames).map(([key,basename])=>[basename,'in_'+key])));
  const accounts=await page.evaluate(()=>window.AppModules.generateDemoContexts());
  const root=info.outputPath('collector-output');
  for(const account of accounts){
    const dir=path.join(root,account.accountId,account.folderRegion);
    await fs.mkdir(dir,{recursive:true});
    expect(Object.keys(account.textareas).sort()).toEqual(Object.keys(filenames).map(k=>'in_'+k).sort());
    for(const [key,filename] of Object.entries(filenames)){
      await fs.writeFile(path.join(dir,filename+'.json'),JSON.stringify(account.textareas['in_'+key]));
    }
  }
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#ctaImportFolder').click()]);
  await picker.setFiles(root);
  await expect(page.locator('#mergeBanner')).toBeVisible();
  await expect(page.locator('textarea.ji.valid')).toHaveCount(46,{timeout:20000});
  if(process.env.AWS_MAPPER_LIVE_WORKSPACE==='1')await checkVisibleCollections(page,accounts);
  const [saved]=await Promise.all([page.waitForEvent('download'),page.locator('#saveProjectBtn').click()]);
  const project=JSON.parse(await fs.readFile(await saved.path(),'utf8'));
  expect(project.accounts).toHaveLength(2);
  for(const account of accounts){
    const result=project.accounts.find(a=>a.id===account.accountId && a.folderRegion===account.folderRegion);
    expect(result,account.accountLabel).toBeDefined();
    for(const [key,expected] of Object.entries(account.textareas)){
      const data=result.textareas[key];
      expect(withoutMapperMetadata(typeof data==='string'?JSON.parse(data):data),account.accountId+' '+key).toEqual(expected);
    }
  }
});
