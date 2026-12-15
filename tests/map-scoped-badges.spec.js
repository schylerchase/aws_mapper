const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');

const a='vpc-example-blue', b='vpc-example-green';
const endpoint='vpce-blue-catalog', referenced='vpce-blue-route';
const zone='ZEXAMPLEBLUE';
const note=(text,category)=>({text,category});
function project(){
  return {_format:'awsmap',annotations:{
    [a]:[note('Blue note','info'),note('Follow up','todo')],
    [b]:[note('This note mentions '+a,'info')]
  },textareas:{
    in_vpcs:{Vpcs:[{VpcId:a,CidrBlock:'10.1.0.0/16'},{VpcId:b,CidrBlock:'10.2.0.0/16'}]},
    in_subnets:{Subnets:[a,b].map((VpcId,i)=>({VpcId,SubnetId:'subnet-example-'+i,
      CidrBlock:'10.'+(i+1)+'.0.0/24',AvailabilityZone:'us-east-1a'}))},
    in_rts:{RouteTables:[{RouteTableId:'rtb-example-blue',VpcId:a,Associations:[{Main:true}],
      Routes:[{DestinationPrefixListId:'pl-example',GatewayId:referenced}]}]},
    in_vpces:{VpcEndpoints:[{VpcId:a,VpcEndpointId:endpoint},{VpcId:b,VpcEndpointId:'vpce-green'}]},
    in_r53:{HostedZones:[
      {Id:'/hostedzone/'+zone,Name:'blue.example.',Config:{PrivateZone:true},ResourceRecordSetCount:7,VPCs:[{VPCId:a},{VPCId:a}]},
      {Id:'ZSHARED',Name:'shared.example.',Config:{PrivateZone:true},VPCs:[{VPCId:a},{VPCId:b}]},
      {Id:'ZPUBLIC',Name:'public.example.',Config:{PrivateZone:false}}]},
    in_r53records:{ResourceRecordSets:[
      {HostedZoneId:'/hostedzone/'+zone,Name:'a.blue.example.',Type:'A',TTL:0,ResourceRecords:[{Value:'192.0.2.1'}]},
      {HostedZoneId:zone,Name:'b.blue.example.',Type:'CNAME',TTL:90,ResourceRecords:[{Value:'example.invalid.'}]},
      {HostedZoneId:'ZPUBLIC',Name:'unrelated.example.',Type:'TXT',TTL:30,ResourceRecords:[{Value:'example'}]}]}
  }};
}

async function loadProject(page){
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'badges.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(project()))});
  await expect(page.locator('.vpc-group').first()).toBeVisible();
}

test('VPC endpoint and private DNS badges open only their own rows in Grid and Hub-Spoke',async({page})=>{
  await loadProject(page);
  const rows=page.locator('#detailPanel.open #rlItems .rl-row');
  for(const layout of ['grid','landingzone']){
    if(layout==='landingzone')await page.locator('#zoomLayoutSel [data-layout="landingzone"]').click();
    const endpoints=page.locator('.vpce-summary').filter({hasText:/^2 VPCE$/});
    await endpoints.dispatchEvent('click');
    await expect(rows).toHaveCount(2);
    for(const id of [endpoint,referenced])await expect(rows.filter({hasText:id})).toHaveCount(1);
    await page.locator('#dpClose').click();
    await page.locator('.dns-summary').filter({hasText:/^2 DNS$/}).dispatchEvent('click');
    await expect(rows).toHaveCount(2);
    for(const name of ['blue.example.','shared.example.'])await expect(rows.filter({hasText:name})).toHaveCount(1);
    await page.locator('#dpClose').click();
    const zoneCard=page.locator('.dns-section g').filter({has:page.locator('text').filter({hasText:/^blue\.example\.$/})});
    await expect(zoneCard).toContainText('2 loaded / 7 reported');
    await zoneCard.dispatchEvent('click');
    await expect(page.locator('#dpSub')).toContainText('2 loaded / 7 reported');
    await expect(rows).toHaveCount(2);
    for(const name of ['a.blue.example.','b.blue.example.'])await expect(rows.filter({hasText:name})).toHaveCount(1);
    await page.locator('#dpClose').click();
  }
});

test('a resource note badge opens its exact notes regardless of prior filters or mentions',async({page})=>{
  await loadProject(page);
  const badge=page.locator('.note-badge').filter({hasText:/^2$/});
  await badge.click();
  const cards=page.locator('#notesPanel.open .note-card');
  await expect(cards).toHaveCount(2);
  await expect(cards.locator('.note-text').filter({hasText:'This note mentions'})).toHaveCount(0);
  await page.locator('#notesCatFilter').selectOption('todo');
  await expect(cards).toHaveCount(1);
  await page.locator('#notesPanelClose').click();
  await badge.click();
  await expect(cards).toHaveCount(2);
  await expect(page.locator('#noteCount')).toContainText('2');
  for (const card of await cards.all()) await expect(card).toHaveAttribute('data-rid',a);
});

