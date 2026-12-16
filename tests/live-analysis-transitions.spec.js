const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');
const {paceDownloads}=require('./dashboard-workflow-helpers');
const {readScreen,compareRows,readSheet,readDocument}=require('./support/rule-report-checks.cjs');
const JSZip=require('../libs/jszip.min.js');
const fs=require('node:fs');
const vm=require('node:vm');
const XLSX=vm.runInNewContext(fs.readFileSync(require.resolve('../libs/xlsx.bundle.min.js'),'utf8')+'\nXLSX');
const scopes=[
  {key:'orchard',id:'611111111111',region:'us-east-1',result:'PASS'},
  {key:'harbor',id:'622222222222',region:'us-west-2',result:'FAIL'},
  {key:'ridge',id:'633333333333',region:'eu-west-1',result:'UNKNOWN'}
];
const tabs={classification:'Classification',appsummary:'App Summary',iam:'IAM Review',compliance:'Compliance',
  firewall:'Firewall',budr:'BUDR',inventory:'Inventory',posture:'Security Posture',reports:'Reports'};

function projectAccount(scope,index){
  const {key,id,region,result}=scope, VpcId='vpc-'+key, SubnetId='subnet-'+key,GroupId='sg-'+key;
  const Tags=[{Key:'Name',Value:key+' service'},{Key:'Application',Value:key+'-app'}];
  const inputs={
    in_vpcs:{Vpcs:[{VpcId,OwnerId:id,CidrBlock:`10.${index}.0.0/16`,Tags}]},
    in_subnets:{Subnets:[{VpcId,SubnetId,OwnerId:id,AvailabilityZone:region+'a',CidrBlock:`10.${index}.1.0/24`,Tags}]},
    in_sgs:{SecurityGroups:[{GroupId,VpcId,OwnerId:id,GroupName:key+'-group',IpPermissions:[],IpPermissionsEgress:[],Tags}]},
    in_ec2:{Reservations:[{OwnerId:id,Instances:[{InstanceId:'i-'+key,SubnetId,VpcId,Tags,
      State:{Name:'running'},InstanceType:'t3.micro',Placement:{AvailabilityZone:region+'a'},SecurityGroups:[{GroupId}]}]}]},
    in_iam:{RoleDetailList:[{RoleName:key+'-reader',RoleId:'role-'+key,Arn:`arn:aws:iam::${id}:role/${key}-reader`}]}
  };
  if(result!=='UNKNOWN')inputs.in_flowlogs={FlowLogs:result==='FAIL'?[]:[{ResourceId:VpcId,FlowLogStatus:'ACTIVE',DeliverLogsStatus:'SUCCESS'}]};
  return {id,label:key,folderRegion:region,visible:true,textareas:inputs,collectorSnapshot:true,
    collectionIssues:result==='UNKNOWN'?{in_flowlogs:'ERROR'}:{}};
}
async function openTab(page,key){
  await page.locator('#udashTabs').getByRole('button',{name:tabs[key],exact:true}).click();
  await expect(page.locator('#udash')).toHaveAttribute('data-view',key);
}
function checkScopes(text,active,where){
  for(const scope of scopes.filter(s=>!active.includes(s))){
    expect.soft(text.includes(scope.key),where+' includes hidden '+scope.key).toBe(false);
    expect.soft(text.includes(scope.id),where+' includes hidden '+scope.id).toBe(false);
  }
}
async function scopedDownload(page,selector,active){
  await paceDownloads(page);
  const [file]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);
  expect(await file.failure()).toBeNull();
  checkScopes(file.suggestedFilename(),active,selector+' download filename');
  return fs.promises.readFile(await file.path());
}
const rowsFor={
  classification: ['#govExport','id'], appsummary: ['#appExport','name'], iam: ['#govExport','name'],
  inventory: ['#invExport','id'], budr: ['#budrExport','id']
};
function expectedIds(tab,active){
  const prefixes={classification:['vpc-','subnet-','sg-','i-'],inventory:['vpc-','subnet-','sg-','i-'],
    firewall:['sg-'],budr:['i-']};
  if(tab==='appsummary'||tab==='iam')return active.map(s=>s.key+(tab==='iam'?'-reader':'-app')).sort();
  return active.flatMap(s=>prefixes[tab].map(prefix=>prefix+s.key)).sort();
}
async function checkTabRecords(page,active,tab){
  const sets={classification:['.gov-override-select','data-res-id'],appsummary:['tr[data-app-idx] .analysis-name'],
    iam:['tr[data-iam-row] .analysis-entity-button'],firewall:['button[data-fw-action=open]','data-fw-id'],
    budr:['.budr-override-form','data-rid'], inventory:['tr[data-inv-row] .inv-identity']};
  const [selector,attr]=sets[tab];
  const ids=await page.locator('#udashBody '+selector).evaluateAll((cells,attr)=>cells.map(c=>
    attr?c.getAttribute(attr):(c.querySelector('small')||c).textContent.trim()),attr);
  expect(ids.sort(),tab+' displayed identities').toEqual(expectedIds(tab,active));
  if(!rowsFor[tab])return;
  const [button,key]=rowsFor[tab];
  const csv=await scopedDownload(page,button+'CSV',active);
  const rowObjects=XLSX.utils.sheet_to_json(XLSX.read(csv,{type:'buffer',raw:true}).Sheets.Sheet1);
  expect(rowObjects.length,tab+' CSV rows').toBe(ids.length);
  checkScopes(csv.toString(),active,tab+' CSV');
  const text=(await scopedDownload(page,button+'JSON',active)).toString();
  const data=JSON.parse(text);
  const values=tab==='budr'?data.assessments:data;
  expect(values.map(row=>row[key]).sort(),tab+' JSON identities').toEqual(expectedIds(tab,active));
  checkScopes(text,active,tab+' JSON');
}
async function checkTabs(page,active){
  for(const [tab,mark] of Object.entries({classification:' service',appsummary:'-app',iam:'-reader',firewall:'-group',budr:'',inventory:''})){
    await openTab(page,tab);
    const body=page.locator('#udashBody');
    await checkTabRecords(page,active,tab);
    for(const s of active)await expect.soft(body,tab+' contains '+s.key).toContainText(s.key+mark);
    checkScopes(await body.innerText(),active,tab);
  }
  await openTab(page,'posture');
  const badge=page.locator('.posture-card').filter({hasText:'VPC Flow Logs'}).locator('.posture-badge');
  const results=new Set(active.map(s=>s.result));
  await expect(badge).toHaveText(results.size===1?active[0].result:'PARTIAL');
}

async function ruleRows(page,active){
  await openTab(page,'compliance');
  await page.locator('#compViewToggle [data-view=rules]').click();
  const rows=await readScreen(page);
  const flowRows=rows.filter(row=>row[1]==='CIS-2.7');
  expect(flowRows.map(row => [row[3], row[5], row[2]]).sort()).toEqual(
    active.map(scope => [scope.id, `vpc-${scope.key}`, scope.result]).sort()
  );
  const csv=await scopedDownload(page,'#udashFooter button:last-child',active);
  compareRows(rows,readSheet(csv,true),'scoped CSV');
  checkScopes(csv.toString(),active,'CSV');
  return rows;
}

async function checkExports(page,active,rows){
  await openTab(page,'reports');
  expect.soft(await page.locator('#rpt-section-exec-summary-desc').innerText()).toBe(
    `${active.length} ${active.length===1?'VPC':'VPCs'}, ${active.length} EC2`);
  expect.soft(await page.locator('#rpt-section-app-summary-desc').innerText()).toBe(active.length+(active.length===1?' app defined':' apps defined'));
  const html=await scopedDownload(page,'#rptExportHTML',active);
  const book=await scopedDownload(page,'#rptExportXLSX',active);
  compareRows(rows,await readDocument(page,html,false),'scoped HTML');
  compareRows(rows,readSheet(book,false),'scoped Excel');
  const embedded=await page.evaluate(text=>JSON.parse(new DOMParser().parseFromString(text,'text/html')
    .querySelector('#rpt-embedded-data').textContent),html.toString());
  expect(embedded.contexts.map(c=>c.accountId).sort()).toEqual(active.map(s=>s.id).sort());
  const ids=expectedIds('inventory',active);
  expect(embedded.inventoryData.map(row=>row.id).sort()).toEqual(ids);
  const wb=XLSX.read(book,{type:'buffer'});
  expect(Array.from(XLSX.utils.sheet_to_json(wb.Sheets.Inventory),row=>row.ID).sort()).toEqual(ids);
  expect(embedded.appRegistry.map(row=>row.name).sort()).toEqual(expectedIds('appsummary',active));
  checkScopes(html.toString(),active,'HTML');
  const zip=await JSZip.loadAsync(book);
  for(const entry of zip.file(/^(xl\/(worksheets\/sheet\d+|sharedStrings)|docProps\/(core|app))\.xml$/))
    checkScopes(await entry.async('string'),active,'Excel '+entry.name);
  for(const tone of ['technical','executive']){
    await page.locator('#rptDocxTone').selectOption(tone);
    const doc=await scopedDownload(page,'#rptExportDOCX',active);
    compareRows(rows,await readDocument(page,doc,true),tone+' Word');
    const word=await JSZip.loadAsync(doc);
    for(const entry of word.file(/^(word\/document|docProps\/(core|app))\.xml$/))
      checkScopes(await entry.async('string'),active,tone+' Word '+entry.name);
  }
}
async function checkWalk(page,active,filter,layout){
  await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
  await expect(page.locator('#zoomLayoutSel [data-layout="'+layout+'"]')).toHaveAttribute('aria-pressed','true');
  await page.locator('#reportsBtn').click();
  if(filter)await page.locator('#udashAcctBar [data-account="'+filter.id+'"]').click();
  const selected=filter?[filter]:active;
  await checkTabs(page,selected);
  const rows=await ruleRows(page,selected);
  await checkExports(page,selected,rows);
  await page.locator('#udashClose').click();
}
async function checkEmptyReport(page){
  await page.locator('#reportsBtn').click();
  await expect(page.locator('#rptAccountFilter')).toHaveCount(0);
  const html=await scopedDownload(page,'#rptExportHTML',[]);
  const empty=await page.evaluate(text=>JSON.parse(new DOMParser().parseFromString(text,'text/html')
    .querySelector('#rpt-embedded-data').textContent),html.toString());
  for(const key of ['contexts','inventoryData','appRegistry','iamReviewData','budrAssessments','findings']){
    expect(empty[key],key+' after hiding all accounts').toEqual([]);
  }
  checkScopes(html.toString(),[],'all hidden HTML');
  const book=await scopedDownload(page,'#rptExportXLSX',[]);
  const zip=await JSZip.loadAsync(book);
  for(const entry of zip.file(/^xl\/(worksheets\/sheet\d+|sharedStrings)\.xml$/))
    checkScopes(await entry.async('string'),[],'all hidden Excel '+entry.name);
  await page.locator('#udashClose').click();
}
async function visibility(page,s,visible){
  const chip=page.locator('#mergeAcctChips .merge-acct-chip').filter({hasText:s.key});
  await chip.click();
  if(visible)await expect(chip).not.toHaveClass(/hidden-chip/);
  else await expect(chip).toHaveClass(/hidden-chip/);
}
async function openFixture(page,initiallyHidden){
  await page.setViewportSize({width:1600,height:1000});
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const saved={_format:'awsmap',_version:'2.0',multiViewMode:true,textareas:{},accounts:scopes.map((s,i)=>({...projectAccount(s,i),visible:s!==initiallyHidden}))};
  await page.locator('#loadProjectInput').setInputFiles({name:'three-scopes.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(saved))});
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(scopes.length-(initiallyHidden?1:0));
}
test('an account hidden in the saved project gains its tagged applications when first revealed',async({page})=>{
  await openFixture(page,scopes[2]);
  await page.locator('#reportsBtn').click();
  await openTab(page,'appsummary');
  await expect(page.locator('tr[data-app-idx] .analysis-name')).toHaveCount(2);
  await page.locator('#udashClose').click();
  await visibility(page,scopes[2],true);
  await page.locator('#reportsBtn').click();
  await openTab(page,'appsummary');
  await expect(page.locator('tr[data-app-idx] .analysis-name')).toHaveCount(3);
  expect((await page.locator('tr[data-app-idx] .analysis-name').allTextContents()).sort())
    .toEqual(expectedIds('appsummary',scopes));
  await page.locator('#appClearAutoBtn').click();
  await expect(page.locator('tr[data-app-idx]')).toHaveCount(0);
  await page.locator('#udashClose').click();
  await visibility(page,scopes[2],false);
  await visibility(page,scopes[2],true);
  await page.locator('#reportsBtn').click();
  await openTab(page,'appsummary');
  await expect(page.locator('tr[data-app-idx]')).toHaveCount(0);
});
test('one open project keeps all nine analysis tabs, CSV and reports scoped through account and layout transitions',async({page})=>{
  test.setTimeout(120000);
  await openFixture(page);
  await checkWalk(page,scopes,null,'grid');
  await checkWalk(page,scopes,scopes[1],'landingzone');
  await visibility(page,scopes[0],false);
  await visibility(page,scopes[1],false);
  await checkWalk(page,[scopes[2]],null,'executive');
  await visibility(page,scopes[0],true);
  await checkWalk(page,[scopes[0],scopes[2]],scopes[0],'grid');
  await visibility(page,scopes[1],true);
  await checkWalk(page,scopes,null,'landingzone');
  for(const s of scopes)await visibility(page,s,false);
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(0);
  await checkEmptyReport(page);
  await visibility(page,scopes[1],true);
  await checkWalk(page,[scopes[1]],null,'grid');
});

