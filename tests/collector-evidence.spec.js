const {test,expect}=require('./support/browser-test');
const fs=require('node:fs/promises');
const path=require('node:path');
const {BASE,openDashTab}=require('./helpers');

const owner='111111111111';
const vpc={VpcId:'vpc-test-collector-evidence',OwnerId:owner,CidrBlock:'10.72.0.0/16'};
const flow={ResourceId:vpc.VpcId,FlowLogStatus:'ACTIVE',DeliverLogsStatus:'SUCCESS',AccountId:owner};
const checked=(file,status,count)=>({file,status,count});
const failed=file=>({file,status:'ERROR',detail:'Read metadata access denied'});

async function folder(page,info,name,files){
  const root=info.outputPath(name);
  for(const [relative,body] of Object.entries(files)){
    const dest=path.join(root,relative);await fs.mkdir(path.dirname(dest),{recursive:true});
    await fs.writeFile(dest,JSON.stringify(body));
  }
  if(await page.locator('#sidebarToggle').getAttribute('aria-expanded')==='false')await page.locator('#sidebarToggle').click();
  const trigger=await page.locator((page.archived?'#kitChooseFolder':'#ctaImportFolder')).isVisible()?(page.archived?'#kitChooseFolder':'#ctaImportFolder'):(page.archived?'#importFolderBtn':'#importFolderBrowser');
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator(trigger).click()]);
  await chooser.setFiles(root);
}
async function savedProject(page){
  const [download]=await Promise.all([page.waitForEvent('download'),page.keyboard.press('Control+s')]);
  return JSON.parse(await fs.readFile(await download.path(),'utf8'));
}
async function reopen(page,project){
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'checks.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
}
test.beforeEach(async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
});

test('flat snapshots replace old evidence and never credit a file that conflicts with its export log',async({page},info)=>{
  await folder(page,info,'prior',{'vpcs.json':{Vpcs:[vpc]},'flow-logs.json':{FlowLogs:[flow]},
    'kms-keys.json':{Keys:[{KeyId:'prior-key',KeyRotationEnabled:true}]}});
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  await folder(page,info,'current',{
    'vpcs.json':{Vpcs:[vpc]},'flow-logs.json':{FlowLogs:[flow]},'log-groups.json':{logGroups:[]},
    'guardduty-detectors.json':{Detectors:[{DetectorId:'stale',Status:'ENABLED'}]},
    '_export-log.json':[checked('vpcs.json','OK',1),failed('flow-logs.json'),checked('log-groups.json','EMPTY',0),
      checked('guardduty-detectors.json','OK',3),checked('securityhub-standards.json','OK',1)]
  });
  await expect(page.locator('#folderImportDialog')).toBeHidden();
  const checkInputs=async()=>{
    await expect(page.locator('#in_flowlogs')).toHaveValue('');
    await expect(page.locator('#in_kmskeys')).toHaveValue('');
    await expect(page.locator('#in_guardduty')).toHaveValue('');
    await expect(page.locator('#in_securityhub')).toHaveValue('');
    expect(JSON.parse(await page.locator('#in_loggroups').inputValue())).toEqual({logGroups:[]});
  };
  await checkInputs();
  const project=await savedProject(page);
  expect(project.collectionIssues).toEqual({in_flowlogs:'ERROR',in_guardduty:'INVALID',in_securityhub:'MISSING'});
  await reopen(page,project);await checkInputs();
  const roundTrip=await savedProject(page);expect(roundTrip.collectionIssues).toEqual(project.collectionIssues);
  await openDashTab(page,'posture');
  for (const label of ['VPC Flow Logs','GuardDuty','Security Hub','KMS Keys']) {
    const card=page.locator('.posture-card').filter({has:page.getByText(label,{exact:false})});
    await expect(card.locator('.posture-badge')).toHaveText('UNKNOWN');
  }
  await expect(page.locator('.posture-card').filter({hasText:'Log Groups'}).locator('.posture-badge')).toHaveText('N/A');
});

test('an all-error region remains represented across refresh and project reopen',async({page},info)=>{
  function sources(withFlow){
    return {
      'example/us-east-1/vpcs.json':{Vpcs:[vpc]},
      'example/us-east-1/flow-logs.json':{FlowLogs:[flow]},
      'example/us-east-1/_export-log.json':[checked('vpcs.json','OK',1),withFlow?checked('flow-logs.json','OK',1):failed('flow-logs.json')],
      'example/us-west-2/_export-log.json':[failed('vpcs.json'),failed('flow-logs.json')]
    };
  }
  await folder(page,info,'multi-before',sources(true));
  await expect(page.locator('#mergeBanner .merge-acct-chip')).toHaveCount(2);
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  await folder(page,info,'multi-after',sources(false));
  await expect(page.locator('#folderImportDialog')).toBeHidden();
  await expect(page.locator('#in_flowlogs')).toHaveValue('');
  await expect(page.locator('#mergeBanner .merge-acct-chip')).toHaveCount(2);
  const project=await savedProject(page);
  function check(p){
    expect(p.accounts).toHaveLength(2);
    expect(p.accounts.map(a=>a.id)).toEqual([owner,owner]);
    const west=p.accounts.find(a=>a.folderRegion==='us-west-2'),east=p.accounts.find(a=>a.folderRegion==='us-east-1');
    expect(west.textareas).toEqual({});
    expect(west.collectionIssues).toEqual({in_vpcs:'ERROR',in_flowlogs:'ERROR'});
    expect(east.textareas.in_flowlogs).toBeUndefined();expect(east.collectionIssues.in_flowlogs).toBe('ERROR');
  }
  check(project);await reopen(page,project);check(await savedProject(page));
});


test('selected JSON files honor their collector manifest; an all-error selection preserves the open map',async({page})=>{
  async function choose(files){
    await page.locator('#fileInput').setInputFiles(Object.entries(files).map(([name,payload])=>({
      name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(payload))
    })));
  }
  await choose({'vpcs.json':{Vpcs:[vpc]},'flow-logs.json':{FlowLogs:[flow]},'_export-log.json':[
    checked('vpcs.json','OK',1),failed('flow-logs.json')]});
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  await expect(page.locator('#in_flowlogs')).toHaveValue('');
  await choose({'vpcs.json':{Vpcs:[]},'_export-log.json':[failed('vpcs.json')]});
  await expect(page.locator('#uploadStatus')).toContainText('open project was preserved');
  await expect(page.locator('.vpc-group')).toHaveAttribute('data-vpc-id',vpc.VpcId);
});

test('changing which region completed an empty collection updates findings with identical merged payloads',async({page},info)=>{
  const other={...vpc,VpcId:'vpc-test-west'};
  function snapshot(ok){
    const files={};
    for(const [region,resource] of [['us-east-1',vpc],['us-west-2',other]]){
      files['profile/'+region+'/vpcs.json']={Vpcs:[resource]};
      files['profile/'+region+'/_export-log.json']=[checked('vpcs.json','OK',1),region===ok?checked('flow-logs.json','EMPTY',0):failed('flow-logs.json')];
      if(region===ok)files['profile/'+region+'/flow-logs.json']={FlowLogs:[]};
    }
    return files;
  }
  for(const [i,known] of ['us-east-1','us-west-2'].entries()){
    await folder(page,info,'refresh-'+i,snapshot(known));
    await expect(page.locator('#folderImportDialog')).toBeHidden();
    await expect(page.locator('.vpc-group')).toHaveCount(2);
    await expect.poll(()=>page.evaluate(()=>window._complianceFindings.filter(f=>f.control==='CIS-2.7').map(f=>f.resource))).toEqual([
      i===0?vpc.VpcId:other.VpcId
    ]);
    await expect(page.locator('#in_flowlogs')).toHaveValue(JSON.stringify({FlowLogs:[]}));
  }
});


test('flat collector corrections replace a failed collection through the raw-field editor',async({page},info)=>{
  await folder(page,info,'correction',{'vpcs.json':{Vpcs:[vpc]},'_export-log.json':[checked('vpcs.json','OK',1),failed('flow-logs.json')]});
  await expect(page.locator('.vpc-group')).toHaveCount(1);
  await page.locator('#sidebarToggle').click();
  const field=page.locator('#in_flowlogs');
  await field.evaluate(el=>{const body=el.closest('.sec-body');if(body?.classList.contains('hidden'))body.previousElementSibling.click()});
  await field.fill(JSON.stringify({FlowLogs:[flow]}));await page.locator('#renderBtn').click();
  await expect(page.locator('#mapSvg')).not.toHaveClass(/map-rendering/);
  const project=await savedProject(page);
  expect(project.collectionIssues?.in_flowlogs).toBeUndefined();
  expect(project.textareas.in_flowlogs.FlowLogs[0].ResourceId).toBe(vpc.VpcId);
  await reopen(page,project);await openDashTab(page,'posture');
  await expect(page.locator('.posture-card').filter({hasText:'VPC Flow Logs'}).locator('.posture-badge')).toHaveText('PASS');
});

test('a raw correction belongs to the single visible scope and never repairs the neighboring failed source',async({page},info)=>{
  const other={...vpc,VpcId:'vpc-west-correction'};
  const files={};
  for(const [region,resource] of [['us-east-1',vpc],['us-west-2',other]]){
    files['profile/'+region+'/vpcs.json']={Vpcs:[resource]};
    files['profile/'+region+'/_export-log.json']=[checked('vpcs.json','OK',1),failed('flow-logs.json')];
  }
  await folder(page,info,'scoped-correction',files);
  await expect(page.locator('.vpc-group')).toHaveCount(2);
  await page.locator('#sidebarToggle').click();
  const field=page.locator('#in_flowlogs');
  await field.evaluate(el=>{const body=el.closest('.sec-body');if(body?.classList.contains('hidden'))body.previousElementSibling.click()});
  await field.fill(JSON.stringify({FlowLogs:[flow]}));
  await expect(page.locator('#uploadStatus')).toContainText('multiple sources');
  await page.locator('#renderBtn').click();await expect(field).toHaveValue('');
  await page.locator('#mergeBanner .merge-acct-chip').filter({hasText:'us-west-2'}).click();
  await expect(page.locator('.vpc-group')).toHaveCount(1);
  await field.fill(JSON.stringify({FlowLogs:[flow]}));await page.locator('#renderBtn').click();
  await expect.poll(()=>page.evaluate(()=>window._complianceFindings.some(f=>f.control==='CIS-2.7'))).toBe(false);
  const project=await savedProject(page);
  const east=project.accounts.find(a=>a.folderRegion==='us-east-1'),west=project.accounts.find(a=>a.folderRegion==='us-west-2');
  expect(east.collectionIssues?.in_flowlogs).toBeUndefined();
  expect(west.collectionIssues.in_flowlogs).toBe('ERROR');
  expect(west.textareas.in_flowlogs).toBeUndefined();
  const savedValue=typeof east.textareas.in_flowlogs==='string'?JSON.parse(east.textareas.in_flowlogs):east.textareas.in_flowlogs;
  expect(savedValue.FlowLogs[0].ResourceId).toBe(vpc.VpcId);
  await reopen(page,project);await openDashTab(page,'posture');
  await expect(page.locator('.posture-card').filter({hasText:'VPC Flow Logs'}).locator('.posture-badge')).toHaveText('PASS');
});

async function checkFlowReport(page,expected){
  await openDashTab(page,'reports');
  await page.locator('#udashAcctBar button[data-account="all"]').click();
  const report=page.waitForEvent('download');
  await page.locator('#rptExportHTML').click();
  const html=await fs.readFile(await (await report).path(),'utf8');
  const result=await page.evaluate(source=>{
    const doc=new DOMParser().parseFromString(source,'text/html');
    const row=[...doc.querySelectorAll('#s-security-posture tbody tr')].find(tr=>tr.cells[0].textContent==='VPC Flow Logs');
    const snapshots=JSON.parse(doc.querySelector('#rpt-embedded-data').textContent).postureSnapshots;
    return {displayed:row?.cells[1].textContent,accounts:Object.fromEntries(snapshots.map(s=>[
      s.account,s.rows.find(service=>service.key==='flowLogs')?.status
    ]))};
  },html);
  expect(result).toEqual({displayed:expected.all,accounts:expected});
}

test('a scoped refresh where all 46 collectors fail replaces old evidence in just that account',async({page},info)=>{
  const other='222222222222', region='us-east-1', initial={};
  for(const id of [owner,other]){
    const dir=id+'/'+region+'/';
    const resource={...vpc,OwnerId:id,VpcId:'vpc-scope-'+id};
    initial[dir+'vpcs.json']={Vpcs:[resource]};
    initial[dir+'flow-logs.json']={FlowLogs:[{...flow,ResourceId:resource.VpcId,AccountId:id}]};
    initial[dir+'_export-log.json']=[checked('vpcs.json','OK',1),checked('flow-logs.json','OK',1)];
  }
  await folder(page,info,'healthy-accounts',initial);
  const nodes=page.locator('#mapSvg .vpc-group');
  await expect(nodes).toHaveCount(2);
  const posture=page.locator('.posture-card').filter({hasText:'VPC Flow Logs'}).locator('.posture-badge');
  await openDashTab(page,'posture');
  await expect(posture).toHaveText('PASS');
  await page.locator('#udashClose').click();

  const catalog=require('../scripts/collector-catalog.json');
  expect(catalog).toHaveLength(46);
  await folder(page,info,'failed-account',{[owner+'/'+region+'/_export-log.json']:catalog.map(s=>failed(s.file))});
  await expect(nodes).toHaveCount(1);
  await expect(nodes).toHaveAttribute('data-vpc-id','vpc-scope-'+other);
  await expect(page.locator('#uploadStatus')).toContainText('46 unavailable');
  const project=await savedProject(page);
  expect(project.accounts).toHaveLength(2);
  const failedAccount=project.accounts.find(a=>a.id===owner);
  expect(failedAccount.textareas).toEqual({});
  expect(Object.values(failedAccount.collectionIssues)).toEqual(Array(46).fill('ERROR'));
  await reopen(page,project);
  await openDashTab(page,'posture');
  await expect(posture).toHaveText('PARTIAL');
  await page.locator('#udashAcctBar button').filter({hasText:owner}).click();
  await expect(posture).toHaveText('UNKNOWN');
  await page.locator('#udashAcctBar button').filter({hasText:other}).click();
  await expect(posture).toHaveText('PASS');
  await checkFlowReport(page,{all:'PARTIAL',[owner]:'UNKNOWN',[other]:'PASS'});
});

async function dismissFolderError(page){
  if(page.archived){
    await expect(page.locator('#folderImportDialog')).toBeHidden();
    await expect(page.locator('#uploadStatus')).toContainText('open project was preserved');
  }else await page.locator('#folderImportCancel').click();
}

test('unidentified failures and invalid manifests preserve the current scope',async({page},info)=>{
  const dir=owner+'/us-east-1/';
  await folder(page,info,'known-account',{[dir+'vpcs.json']:{Vpcs:[vpc]},
    [dir+'_export-log.json']:[checked('vpcs.json','OK',1)]});
  await expect(page.locator('.vpc-group')).toHaveAttribute('data-vpc-id',vpc.VpcId);
  for(const [name,folderPath,log] of [
    ['unknown-profile','different-profile/us-east-1/',[failed('vpcs.json')]],
    ['missing-file',dir,[checked('vpcs.json','OK',1)]],
    ['bad-manifest',dir,{unrecognized:true}]
  ]){
    await folder(page,info,name,{[folderPath+'_export-log.json']:log});
    await expect(page.locator('#uploadStatus')).toContainText('open project was preserved');
    await expect(page.locator('.vpc-group')).toHaveAttribute('data-vpc-id',vpc.VpcId);
    await dismissFolderError(page);
  }
});
test('the last healthy scope failing clears the old map counts and posture result',async({page},info)=>{
  const dir='project-profile/us-east-1/';
  const healthy={
    [dir+'vpcs.json']:{Vpcs:[vpc]},[dir+'flow-logs.json']:{FlowLogs:[flow]},
    [dir+'_export-log.json']:[checked('vpcs.json','OK',1),checked('flow-logs.json','OK',1)]
  };
  await folder(page,info,'only-healthy',healthy);
  const vpcCount=page.locator('#statsBar .stat-chip').filter({hasText:/VPCs/});
  await expect(vpcCount).toBeVisible();
  await folder(page,info,'only-failed',{[dir+'_export-log.json']:require('../scripts/collector-catalog.json').map(s=>failed(s.file))});
  await expect(page.locator('#folderImportDialog')).toBeHidden();
  await expect(page.locator('#uploadStatus')).toContainText('46 unavailable');
  await expect(page.locator('#mapSvg .vpc-group:visible')).toHaveCount(0);
  await expect(vpcCount).toBeHidden();
  const project=await savedProject(page);
  expect(project.accounts).toHaveLength(1);
  expect(project.accounts[0].id).toBe(owner);
  expect(project.accounts[0].textareas).toEqual({});
  await openDashTab(page,'posture');
  await expect(page.locator('.posture-card').filter({hasText:'VPC Flow Logs'}).locator('.posture-badge')).toHaveText('UNKNOWN');
});
test('a mixed collection with an ambiguous failed profile preserves both real accounts',async({page},info)=>{
  const alias='shared-profile/us-east-1/', other='222222222222';
  function valid(dir,id){
    return {[dir+'vpcs.json']:{Vpcs:[{...vpc,OwnerId:id,VpcId:'vpc-'+id}]},
      [dir+'_export-log.json']:[checked('vpcs.json','OK',1)]};
  }
  for(const [index,id] of [owner,other].entries()){
    await folder(page,info,'initial-'+index,valid(alias,id));
    await expect(page.locator('.vpc-group')).toHaveCount(index+1);
  }
  await folder(page,info,'ambiguous-mixed',{...valid('333333333333/us-east-1/','333333333333'),
    [alias+'_export-log.json']:[failed('vpcs.json')]});
  await expect(page.locator('#uploadStatus')).toContainText('open project was preserved');
  await dismissFolderError(page);
  const project=await savedProject(page);
  expect(project.accounts.map(account=>account.id).sort()).toEqual([owner,other]);
  expect(await page.locator('.vpc-group').evaluateAll(groups=>groups.map(g=>g.dataset.vpcId).sort())).toEqual(['vpc-'+owner,'vpc-'+other]);
});
