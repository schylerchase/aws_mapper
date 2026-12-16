const fs=require('node:fs/promises');
const path=require('node:path');
const {expect}=require('@playwright/test');
const {cases}=require('../support/map-topology-truth.cjs');
const {verifyEditable}=require('../support/editable-map-truth.cjs');
const {verifyMapConnections}=require('../support/map-connection-checks.cjs');
const {verifyMapImages}=require('../support/map-image-checks.cjs');

async function verifyNativeCounts(page,fixture,layout){
  const hasInventory=Boolean(fixture.project.textareas.in_ec2);
  if(layout==='executive'){
    const spoke=page.locator('.exec-card[data-vpc-id="vpc-spoke"]');
    await expect(spoke.getByText('1 subnet',{exact:true})).toBeVisible();
    await expect(spoke.getByText('3 listed',{exact:true})).toHaveCount(hasInventory?1:0);
    return;
  }
  const counts=hasInventory?{VPCs:3,Subnets:4,Public:1,Private:3,Gateways:5,RTs:4,Peering:2,Endpoints:1,EC2:1,ENIs:1,Volumes:1}
    :{VPCs:3,Subnets:4,Unknown:4};
  const chips=page.locator('#statsBar .stat-group:not(.stat-group-health) .stat-chip[data-type]');
  await expect(chips).toHaveCount(Object.keys(counts).length);
  for(const [type,count] of Object.entries(counts)){
    await expect(page.locator('#statsBar [data-type="'+type+'"] b')).toHaveText(String(count));
  }
}

async function verifyFailedCollector(root,app,page,setDialogPath){
  const {writeMapCollectorFixture,fixture}=require('../support/map-collector-truth.cjs');
  const dir=path.join(root,'map-native-collector');
  await writeMapCollectorFixture(dir);
  await page.evaluate(()=>{localStorage.clear();sessionStorage.clear();localStorage.setItem('aws_mapper_onboarded','1');});
  await page.reload();
  await setDialogPath(app,'open',dir);
  await page.getByRole('button',{name:'Upload folder',exact:true}).click();
  await expect(page.locator('#mergeBanner')).toBeVisible();
  for(const layout of ['grid','landingzone','executive']){
    await verifyMapConnections(page,fixture,layout);
    if(layout==='executive')continue;
    await expect(page.locator('#statsBar [data-type="VPCs"] b')).toHaveText('5');
    await expect(page.locator('#statsBar [data-type="Subnets"] b')).toHaveText('6');
    await expect(page.locator('#statsBar [data-type="Unknown"] b')).toHaveText('2');
    await expect(page.locator('#statsBar [data-type="RTs"]')).toContainText('loaded');
  }
}
async function verifyInventoryWorkbook(root,app,page,setDialogPath,writtenFile){
  const kinds=[['app','application','ALB'],['net','network','NLB'],['gateway','gateway','GWLB'],['unknown',undefined,'LB']];
  const vpc='vpc-native-map',sub='subnet-native-map';
  const project={_format:'awsmap',layout:'grid',textareas:{in_vpcs:{Vpcs:[{VpcId:vpc,OwnerId:'111111111111',CidrBlock:'10.48.0.0/16'}]},
    in_subnets:{Subnets:[{SubnetId:sub,VpcId:vpc,CidrBlock:'10.48.1.0/24',AvailabilityZone:'us-east-1a'}]},
    in_albs:{LoadBalancers:kinds.map(([id,Type])=>({LoadBalancerName:'lb-'+id,Type,VpcId:vpc,Scheme:'internal',AvailabilityZones:[{SubnetId:sub,ZoneName:'us-east-1a'}]}))}}};
  await page.evaluate(()=>{localStorage.clear();sessionStorage.clear();localStorage.setItem('aws_mapper_onboarded','1');});
  await page.reload();
  const file=path.join(root,'subtype-fixture.awsmap');
  await fs.writeFile(file,JSON.stringify(project));
  await setDialogPath(app,'open',file);
  await page.locator('#loadProjectBtn').evaluate(b=>b.click());
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  await page.evaluate(()=>openUnifiedDash('inventory'));
  for(const [id,,type] of kinds)await expect(page.locator('tr[data-inv-row]').filter({hasText:'lb-'+id}).locator('.inv-type-label')).toHaveText(type);
  await page.evaluate(()=>openUnifiedDash('reports'));
  const saved=await writtenFile(root,app,page,'#rptExportXLSX','native-subtypes.xlsx');
  const lib=await fs.readFile(require.resolve('../../libs/xlsx.bundle.min.js'),'utf8');
  const xlsx=require('node:vm').runInNewContext(lib+'\nXLSX');
  const book=xlsx.read(await fs.readFile(saved),{type:'buffer'}), rows=xlsx.utils.sheet_to_json(book.Sheets.Inventory);
  for(const [id,,type] of kinds)expect(rows.filter(r=>r.ID==='lb-'+id).map(r=>r.Type)).toEqual([type]);
  expect(rows.find(r=>r.ID===sub)?.Details).toBe('Unknown');
}

async function verifyRepeatedDatabase(root,app,page,setDialogPath){
  const {placementProject,subnets}=require('../support/map-placement-truth.cjs');
  const {verifySelection,examples,fit}=require('../support/map-placement-checks.cjs');
  const file=path.join(root,'repeat-selection.awsmap');
  await fs.writeFile(file,JSON.stringify(placementProject()));
  await page.evaluate(()=>{localStorage.clear();sessionStorage.clear();localStorage.setItem('aws_mapper_onboarded','1');});
  await page.reload();
  await setDialogPath(app,'open',file);
  await page.locator('#loadProjectBtn').evaluate(button=>button.click());
  await expect(page.locator('#statsBar')).toBeVisible();
  for(const layout of ['grid','landingzone']){
    await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
    await page.locator('#btnExpand').click();
    await fit(page);
    await verifySelection(page,subnets[1],examples.RDS);
    await fit(page);
    await verifySelection(page,subnets[0],examples.RDS,{keyboard:true});
  }
}

async function verifyNativeMaps(root,app,page,{setDialogPath,writtenFile}){
  await page.emulateMedia({reducedMotion:'reduce'});
  for(const [i,fixture] of cases.entries()){
    const file=path.join(root,'map-truth-'+i+'.awsmap');
    await fs.writeFile(file,JSON.stringify(fixture.project));
    await page.evaluate(()=>{localStorage.clear();sessionStorage.clear();localStorage.setItem('aws_mapper_onboarded','1');});
    await page.reload();
    await setDialogPath(app,'open',file);
    await page.locator('#loadProjectBtn').evaluate(btn=>btn.click());
    await expect(page.locator('.vpc-group')).toHaveCount(fixture.expected.vpcs.length);
    for(const layout of ['grid','landingzone','executive']){
      const save=async(sel,ext)=>fs.readFile(await writtenFile(root,app,page,sel,'map-'+i+'-'+layout+'.'+ext));
      await verifyMapConnections(page,fixture,layout);
      await verifyNativeCounts(page,fixture,layout);
      if(!await page.locator('#expPng').isVisible())await page.locator('#ebToggle').click();
      await verifyEditable(page,save,fixture,layout);
      await verifyMapImages(page,fixture,layout,save);
      await page.locator('#udashClose').click();
    }
  }
  await verifyRepeatedDatabase(root,app,page,setDialogPath);
  await verifyFailedCollector(root,app,page,setDialogPath);
  await verifyInventoryWorkbook(root,app,page,setDialogPath,writtenFile);
}
async function verifyNativeAccountSwitch(root,app,page,{setDialogPath,writtenFile}){
  const {writeMapCollectorFixture,fixture}=require('../support/map-collector-truth.cjs');
  const {expectVisibleVpcs,setWorkspaceLayout}=require('../support/live-workspace.cjs');
  const alpha='111111111111',bravo='222222222222';
  const chip=owner=>page.locator('#mergeAcctChips .merge-acct-chip').filter({hasText:owner});
  const expectedVpcs=['vpc-stale-a','vpc-stale-b'];
  const dir=path.join(root,'live-scope-collector');
  await writeMapCollectorFixture(dir);
  await page.evaluate(()=>{localStorage.clear();sessionStorage.clear();localStorage.setItem('aws_mapper_onboarded','1')});
  await page.reload();
  await setDialogPath(app,'open',dir);
  await page.getByRole('button',{name:'Upload folder',exact:true}).click();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(fixture.expected.vpcs.length,{timeout:30000});
  await expectVisibleVpcs(page,fixture.expected.vpcs);
  await chip(bravo).click();
  await expectVisibleVpcs(page,cases[0].expected.vpcs);
  await setWorkspaceLayout(page,'landingzone');
  await expectVisibleVpcs(page,cases[0].expected.vpcs);
  await chip(bravo).click();
  await expectVisibleVpcs(page,fixture.expected.vpcs);
  await chip(alpha).click();
  await expectVisibleVpcs(page,expectedVpcs);
  await setWorkspaceLayout(page,'executive');
  await expectVisibleVpcs(page,expectedVpcs);
  await page.locator('#reportsBtn').click();
  const file=await writtenFile(root,app,page,'#rptExportHTML','visible-account.html');
  await checkNativeReportScope(page,file,bravo,expectedVpcs);
  await page.locator('#udashClose').click();
  await chip(alpha).click();
  await expectVisibleVpcs(page,fixture.expected.vpcs);
  await setWorkspaceLayout(page,'grid');
  await expectVisibleVpcs(page,fixture.expected.vpcs);
}
async function checkNativeReportScope(page,file,owner,expectedVpcs){
  const html=await fs.readFile(file,'utf8');
  const payload=await page.evaluate(text=>JSON.parse(new DOMParser().parseFromString(text,'text/html')
    .querySelector('#rpt-embedded-data').textContent),html);
  const ids=payload.inventoryData.map(row=>row.id).filter(id=>id?.startsWith('vpc-')).sort();
  expect(ids).toEqual([...expectedVpcs].sort());
  expect(payload.contexts.map(scope=>scope.accountId)).toEqual([owner]);
  expect(payload.inventoryData.map(row=>row.id).filter(id=>id?.startsWith('subnet-')).sort()).toEqual(['subnet-stale-a','subnet-stale-b']);
  for(const id of cases[0].expected.vpcs)expect(html).not.toContain(id);
}
module.exports={verifyNativeMaps,verifyNativeAccountSwitch};
