const {test,expect}=require('./support/browser-test');
const {BASE,openDashTab}=require('./helpers');
const {browserSave}=require('./support/rule-report-checks.cjs');
const fs=require('node:fs'),vm=require('node:vm');
const xlsx=vm.runInNewContext(fs.readFileSync(require.resolve('../libs/xlsx.bundle.min.js'),'utf8')+'\nXLSX');

test('map details, inventory and reports agree on load balancer types and missing routes',async({page})=>{
  const vpc='vpc-sales-test',sub='subnet-sales-test',label='Field '+String.fromCharCode(8212)+' example';
  const kinds=[['a','application','ALB'],['n','network','NLB'],['g','gateway','GWLB'],['u',undefined,'LB']];
  const project={_format:'awsmap',textareas:{
    in_vpcs:{Vpcs:[{VpcId:vpc,OwnerId:'111111111111',CidrBlock:'10.8.0.0/16'}]},
    in_subnets:{Subnets:[{SubnetId:sub,VpcId:vpc,Tags:[{Key:'Name',Value:label}],AvailabilityZone:'us-east-1a',CidrBlock:'10.8.1.0/24'}]},
    in_albs:{LoadBalancers:kinds.map(([id,Type])=>({LoadBalancerName:'lb-sales-'+id,Type,VpcId:vpc,Scheme:'internal',AvailabilityZones:[{SubnetId:sub,ZoneName:'us-east-1a'}]}))}
  }};
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'inventory.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await page.locator('.subnet-node').dispatchEvent('click');
  await expect(page.locator('#dpTitle')).toHaveText(label+' UNKNOWN');
  await page.locator('#dpClose').click();
  await openDashTab(page,'inventory');
  for(const [id,,kind] of kinds)await expect(page.locator('tr[data-inv-row]').filter({hasText:'lb-sales-'+id}).locator('.inv-type-label')).toHaveText(kind);
  await expect(page.locator('tr[data-inv-row]').filter({hasText:label})).toContainText('10.8.1.0/24 unknown');
  await openDashTab(page,'reports');
  const book=xlsx.read(await browserSave(page,'#rptExportXLSX'),{type:'buffer'});
  const rows=xlsx.utils.sheet_to_json(book.Sheets.Inventory);
  for(const [id,,kind] of kinds)expect(rows.find(r=>r.ID==='lb-sales-'+id)?.Type).toBe(kind);
  expect(rows.find(r=>r.ID===sub)).toMatchObject({Name:label,Details:'Unknown'});
});
