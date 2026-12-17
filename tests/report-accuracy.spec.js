const {test,expect}=require('./support/browser-test');
const {BASE,openDashTab}=require('./helpers');
const fs=require('node:fs'),vm=require('node:vm');
const {getWordCounts}=require('./support/word-counts');
const x=vm.runInNewContext(fs.readFileSync('libs/xlsx.bundle.min.js','utf8')+'\nXLSX');
const VpcId='vpc-12345678',SubnetId='subnet-12345678',OwnerId='111111111111';

function inventory(status){
  const instance={VpcId,SubnetId,InstanceId:'i-11111111',State:{Name:'running'},
    Tags:[{Key:'aws:autoscaling:groupName',Value:'demo'}],
    BlockDeviceMappings:[{Ebs:{VolumeId:'vol-11111111'}}]};
  return {
    vpcs:{Vpcs:[{VpcId,OwnerId,CidrBlock:'10.1.0.0/16'}]},
    subnets:{Subnets:[{VpcId,SubnetId,AvailabilityZone:'us-east-1a',CidrBlock:'10.1.1.0/24'}]},
    'ec2-instances':{Reservations:status==='OK'?[{OwnerId,Instances:[instance]}]:[]},
    snapshots:{Snapshots:[]},
    'rds-instances':{DBInstances:[{DBInstanceIdentifier:'billing',DBInstanceStatus:'stopped',
      DBSubnetGroup:{VpcId},Engine:'postgres',MultiAZ:false,BackupRetentionPeriod:0}]},
    'lambda-functions':{Functions:[{FunctionName:'billing',VpcConfig:{VpcId,SubnetIds:[SubnetId]},Runtime:'python3.12',Timeout:3,MemorySize:128}]},
    'ecs-services':{services:[{serviceName:'api',status:'ACTIVE',desiredCount:2,runningCount:0,
      networkConfiguration:{awsvpcConfiguration:{subnets:[SubnetId]}}}]},
    'securityhub-standards':{StandardsSubscriptions:[{StandardsStatus:'INCOMPLETE'}]}
  };
}

async function upload(page,info,status,input=inventory(status)){
  const root=info.outputPath('aws-export-test'),dir=root+'/us-east-1';
  fs.mkdirSync(dir,{recursive:true});
  const log=Object.entries(input).map(([key,obj])=>{
    const file=key+'.json',count=Object.values(obj)[0].length;
    fs.writeFileSync(dir+'/'+file,JSON.stringify(obj));
    return {file,count,status:key==='ec2-instances'?status:count?'OK':'EMPTY'};
  });
  fs.writeFileSync(dir+'/_export-log.json',JSON.stringify(log));
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const chooser=page.waitForEvent('filechooser');
  await page.click((page.archived?'#kitChooseFolder':'#ctaImportFolder'));
  await (await chooser).setFiles(root);
  await expect(page.locator('.subnet-node')).toHaveCount(1);
}

async function download(page,id){
  const file=page.waitForEvent('download');
  await page.click('#'+id);
  return fs.readFileSync(await (await file).path());
}

test('export summaries disclose VPC Lambda scope and preserve S3 location evidence',async({page},info)=>{
  const data=inventory('OK');
  data['lambda-functions'].Functions.push({FunctionName:'outside'});
  data['s3-buckets']={Buckets:[
    {Name:'west',BucketRegion:'eu-west-2'}, {Name:'east',LocationConstraint:null},
    {Name:'legacy',LocationConstraint:'EU'}, {Name:'unspecified',CreationDate:'2025-01-01'}
  ]};
  await upload(page,info,'OK',data);
  await openDashTab(page,'reports');
  const book=x.read(await download(page,'rptExportXLSX'),{type:'buffer'});
  const rows=k=>x.utils.sheet_to_json(book.Sheets[k],{header:1});
  expect(rows('Summary').find(r=>r[0]==='VPC Lambda')[1]).toBe(1);
  const buckets=rows('Inventory').filter(r=>r[3]==='S3 Bucket');
  expect(Object.fromEntries(buckets.map(r=>[r[4],r[1]]))).toEqual({
    west:'eu-west-2',east:'us-east-1',legacy:'eu-west-1',unspecified:'unknown'
  });
  const html=(await download(page,'rptExportHTML')).toString();
  expect(html).toMatch(/1<\/[^>]+>\s*<[^>]+>VPC Lambda/);
  const word=await download(page,'rptExportDOCX');
  expect(await getWordCounts(page,word,'VPC Lambda')).toEqual(['1']);
});

test('an empty network cannot erase an open map on flat import',async({page},info)=>{
  await upload(page,info,'OK');
  const loaded=await page.evaluate(()=>importFolder({_structure:'flat',files:{
    'vpcs.json':{Vpcs:[]},'subnets.json':{Subnets:[]},'s3-buckets.json':{Buckets:[{Name:'archive'}]}
  }}));
  expect(loaded).toBe(false);
  await expect(page.locator('.subnet-node')).toHaveCount(1);
  await expect(page.locator('#uploadStatus')).toContainText('preserved');
});

test('saved inventory with duplicate labels keeps distinct account identifiers',async({page},info)=>{
  await upload(page,info,'OK');
  const ids=[OwnerId,'222222222222'];
  const result=await page.evaluate(ids=>{
    _loadedContexts=ids.map(accountId=>({accountId,accountLabel:'prod',visible:true}));
    _inventoryData=ids.map(_accountId=>({_accountId,account:'prod',type:'RDS',id:'billing',region:'us-east-1'}));
    const doc=new DOMParser().parseFromString(_rptInventory(null,{}),'text/html');
    return {options:_rptAccountOptions(),rows:[...doc.querySelectorAll('tr[data-account]')].map(r=>
      [r.dataset.account,r.cells[0].textContent])};
  },ids);
  expect(result.options).toEqual(ids.map(id=>({id,label:`prod (${id})`})));
  expect(result.rows).toEqual(ids.map(id=>[id,`prod (${id})`]));
});

async function checkInventory(page){
  await openDashTab(page,'budr');
  const b=JSON.parse(await download(page,'budrExportJSON'));
  expect(b.summary.at_risk).toBe(3);
  expect(b.summary.protected).toBe(1);
  await openDashTab(page,'inventory');
  const row=type=>page.locator('tr[data-inv-row]').filter({has:page.getByText(type,{exact:true})});
  await expect(row('RDS')).toContainText('At Risk');
  await expect(row('RDS')).toContainText('critical');
  await expect(row('Lambda')).toContainText('Protected');
  await expect(row('Lambda')).toContainText('Unknown');
  await expect(row('Lambda')).toContainText('6/7');
  await expect(row('ECS')).toContainText('At Risk');
  await expect(row('EC2')).toContainText('At Risk');
}

for(const [status,count] of [['ERROR','Unknown'],['EMPTY',0],['OK',1]]){
  // Covers: src/exports/exports-docx.js src/exports/exports-xlsx.js src/modules/export-utils.js
  test('exported totals and resource states with EC2 '+status,async({page},info)=>{
    await upload(page,info,status);
    if(await page.locator('#sidebarToggle').getAttribute('aria-expanded')==='false')await page.locator('#sidebarToggle').click();
    await page.locator('#viewImportSummary').click();
    await expect(page.locator('#sidebarSummary')).toContainText(count+' EC2');
    await page.locator('#summaryEditBtn').click();
    if(status==='OK')await checkInventory(page);
    await openDashTab(page,'reports');
    const html=(await download(page,'rptExportHTML')).toString();
    const values=await page.evaluate(text=>{
      const doc=new DOMParser().parseFromString(text,'text/html');
      return [...doc.querySelectorAll('.stat-box')].map(r=>r.textContent.trim());
    },html);
    expect(values).toContain(count+'EC2');
    const book=x.read(await download(page,'rptExportXLSX'),{type:'buffer'});
    const rows=k=>x.utils.sheet_to_json(book.Sheets[k],{header:1});
    expect(rows('Summary').find(r=>r[0]==='EC2 Instances')[1]).toBe(count);
    expect(rows('Security Posture').find(r=>r[0]==='Security Hub')[1]).toBe('PARTIAL');
    const byType=type=>rows('Inventory').find(r=>r[3]===type);
    expect(byType('RDS')[7]).toBe('stopped');
    expect(byType('Lambda')[7]).toBe('Unknown');
    expect(byType('VPC')[7]).toBe('Unknown');
    expect(byType('ECS').slice(6,9)).toEqual(['Unknown','ACTIVE','0/2 tasks']);
    expect(byType('RDS')[0]).toBe(OwnerId);
    expect(rows('Rule Results').find(r=>r[1]==='BUDR-HA-3')[2]).toBe('FAIL');
    const lambdaRules=rows('Rule Results').filter(r=>r[5]==='billing' &&
      ['ARCH-C3','ARCH-C4','ARCH-C5','SOC2-CC6.10','PCI-6.3.1'].includes(r[1]));
    expect(lambdaRules.filter(r=>r[2]==='PASS')).toHaveLength(4);
    expect(lambdaRules.filter(r=>r[2]==='FAIL')).toHaveLength(1);
    const word=await download(page,'rptExportDOCX');
    expect(await getWordCounts(page,word,'EC2 Instances')).toEqual([String(count)]);
  });
}

test('Spotlight keeps missing evidence, direct VPC membership and resource types distinct',async({page},info)=>{
  await upload(page,info,'OK');
  const result=await page.evaluate(()=>{
    const db=_rlCtx.rdsInstances[0],fn=_rlCtx.lambdaFns[0],subnet=_rlCtx.subnets[0];
    const card=(type,record)=>_gatherResourceInfo('billing',{type,record,subnet,rid:'billing'});
    const rds=card('RDS',db),lambda=card('Lambda',fn);
    const details=info=>Object.fromEntries(info.details);
    const missing=details(lambda)['Code Size'];
    fn.CodeSize=0;
    _rlCtx.subnets=[];
    const vpc=details(_gatherResourceInfo(subnet.VpcId));
    return {db:details(rds),missing,zero:details(card('Lambda',fn))['Code Size'],
      instances:vpc.Instances,foreign:lambda.findings.filter(f=>f.resourceType==='RDS').length};
  });
  expect(result.db).toMatchObject({'Multi-AZ':'No',Encrypted:'Unknown'});
  expect(result).toMatchObject({missing:'Unknown',zero:'0.0 KB',instances:'1',foreign:0});
});

function incompleteProject(){
  const arn='arn:aws:iam::'+OwnerId+':';
  return {_format:'awsmap',_version:'2.0',textareas:{
    in_vpcs:{Vpcs:[{VpcId,OwnerId,CidrBlock:'10.1.0.0/16'}]},
    in_subnets:{Subnets:[{VpcId,SubnetId,CidrBlock:'10.1.1.0/24',AvailabilityZone:'us-east-1a'}]},
    in_sgs:{SecurityGroups:[{VpcId,GroupId:'sg-partial',GroupName:'partial'}]},
    in_nacls:{NetworkAcls:[{VpcId,NetworkAclId:'acl-partial'}]},
    in_rts:{RouteTables:[{VpcId,RouteTableId:'rtb-partial',Associations:[]}]},
    in_iam:{RoleDetailList:[{RoleName:'shared',Arn:arn+'role/shared',RolePolicyList:[],
      AttachedManagedPolicies:[],AssumeRolePolicyDocument:{Statement:[{Effect:'Allow',
        Principal:{AWS:[arn+'root','arn:aws:iam::222222222222:root']}}]}}],
      UserDetailList:[{UserName:'shared',Arn:arn+'user/shared',
        UserPolicyList:[{PolicyName:'local',PolicyDocument:{Statement:[]}}],
        AttachedManagedPolicies:[],LoginProfile:{}},{UserName:'empty',MFADevices:[],LoginProfile:null}]}
  }};
}

test('IAM and firewall evidence survives filtering and report downloads',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'partial.awsmap',
    mimeType:'application/json',buffer:Buffer.from(JSON.stringify(incompleteProject()))});
  await expect(page.locator('.subnet-node')).toHaveCount(1);
  await openDashTab(page,'iam');
  await page.selectOption('#govPerPage','0');
  await page.fill('#govSearch','nothing-matches');
  await expect(page.locator('[data-iam-row]')).toHaveCount(0);
  await page.fill('#govSearch','');
  await expect(page.locator('[data-iam-row]')).toHaveCount(3);
  await openDashTab(page,'reports');
  const book=x.read(await download(page,'rptExportXLSX'),{type:'buffer'});
  const sheet=name=>x.utils.sheet_to_json(book.Sheets[name]);
  const iam=sheet('IAM Review');
  expect(iam.find(r=>r.Name==='shared'&&r.Type==='User')).toMatchObject({MFA:'Unknown',Console:'Yes'});
  expect(iam.find(r=>r.Name==='empty')).toMatchObject({MFA:'No',Console:'No'});
  expect(iam.find(r=>r.Type==='Role')['Cross-Account Trusts']).toBe('222222222222');
  expect(sheet('Security Groups')[0]).toMatchObject({'Inbound Rules':'Unknown','Open to Internet':'Unknown'});
  expect(sheet('NACLs')[0]).toMatchObject({Rules:'Unknown',Default:'Unknown'});
  expect(sheet('Route Tables')[0]).toMatchObject({Routes:'Unknown',Subnets:'No explicit subnets'});
  const assessed=sheet('Rule Results').filter(r=>r.Rule==='IAM-7');
  expect(assessed).toEqual(expect.arrayContaining([
    expect.objectContaining({Resource:'User: shared',Result:'FAIL'}),
    expect.objectContaining({Resource:'Role: shared',Result:'PASS'})
  ]));
  const html=(await download(page,'rptExportHTML')).toString();
  expect(html).toContain('<td>shared</td><td>Unknown</td><td>Yes</td><td>Unknown</td>');
});
