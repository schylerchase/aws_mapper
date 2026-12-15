const {test, expect} = require('./support/browser-test');
const {BASE, loadDemo} = require('./helpers');

const igw = 'igw-00000000000000071';
const tgw = 'tgw-00000000000000072';
const secondIgw = 'igw-00000000000000074';
const peer = 'pcx-00000000000000073';

function routeProject() {
  const vpcs = ['vpc-example-a', 'vpc-example-b'].map((id,i)=>({
    VpcId:id, OwnerId:'111111111111', CidrBlock:'10.'+i+'.0.0/16'
  }));
  const subnets = vpcs.map((v,i)=>({
    VpcId:v.VpcId, SubnetId:'subnet-example-'+i, CidrBlock:'10.'+i+'.1.0/24', AvailabilityZone:'us-east-1a'
  }));
  const routeTables = subnets.map((s,i)=>({
    VpcId:s.VpcId, RouteTableId:'rtb-example-'+i, Associations:[{SubnetId:s.SubnetId}],
    Routes:[
      {DestinationCidrBlock:vpcs[i].CidrBlock, GatewayId:'local'},
      {DestinationCidrBlock:'10.42.0.0/16', TransitGatewayId:tgw},
      {DestinationCidrBlock:'10.43.0.0/16', TransitGatewayId:tgw},
      {DestinationCidrBlock:'10.44.0.0/16', VpcPeeringConnectionId:peer},
      ...(i===0?[{DestinationCidrBlock:'0.0.0.0/0',GatewayId:igw}]:[])
    ]
  }));
  return {_format:'awsmap',textareas:{
    in_vpcs:{Vpcs:vpcs},in_subnets:{Subnets:subnets},in_rts:{RouteTables:routeTables},
    in_igws:{InternetGateways:[{InternetGatewayId:igw,Attachments:[{VpcId:vpcs[0].VpcId}],
      Tags:[{Key:'Name',Value:'Example internet gateway'}]},
      {InternetGatewayId:secondIgw,Attachments:[{VpcId:vpcs[1].VpcId}],Tags:[{Key:'Name',Value:'Other internet gateway'}]}]}
  }};
}

async function openCountedGatewayList(page) {
  const chip = page.locator('#statsBar [data-type="Gateways"]');
  await expect(chip).toBeVisible();
  const total = Number(await chip.locator('b').innerText());
  await chip.click();
  await expect(page.locator('#dpTitle')).toContainText('Gateways');
  await expect(page.locator('#dpSub')).toHaveText(total+' total');
  const rows = page.locator('#rlItems .rl-row');
  await expect(rows).toHaveCount(total);
  return rows;
}

async function importRouteProject(page) {
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'gateways.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(routeProject()))});
}

test('the demo gateway count includes the shared transit gateway in its list',async({page})=>{
  await loadDemo(page);
  await expect(page.locator('#statsBar [data-type="Gateways"] b')).toHaveText('209');
  await expect(page.locator('#mapSvg .gw-node[data-gwid="tgw-enterprise01"]')).toHaveCount(1);
  const rows = await openCountedGatewayList(page);
  const transit = rows.filter({has:page.locator('dd').filter({hasText:/^tgw-enterprise01$/})});
  await expect(transit).toHaveCount(1);
  await expect(transit.getByText('TGW',{exact:true})).toBeVisible();
  await expect(rows.filter({has:page.getByText('tgw-example-west',{exact:true}).and(page.locator('dd'))})).toHaveCount(1);
});

test('imported gateways and repeated route references produce the same distinct list in both map layouts',async({page})=>{
  await importRouteProject(page);
  for(const layout of ['grid','landingzone']){
    if(layout!=='grid')await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
    const rows = await openCountedGatewayList(page);
    await expect(rows).toHaveCount(4);
    for(const [id,type] of [[igw,'IGW'],[secondIgw,'IGW'],[tgw,'TGW'],[peer,'PCX']]){
      const row = rows.filter({has:page.getByText(id,{exact:true}).and(page.locator('dd'))});
      await expect(row).toHaveCount(1);
      await expect(row.getByText(type,{exact:true}).and(page.locator('dd'))).toBeVisible();
      if(id===igw)await expect(row.getByRole('button',{name:'Example internet gateway',exact:true})).toBeVisible();
    }
    await page.locator('#dpClose').click();
  }
});


test('executive gateway drilldowns match the selected transit or VPC subtotal',async({page})=>{
  await importRouteProject(page);
  await page.locator('#zoomLayoutSel [data-layout="executive"]').click();
  const map = page.locator('#mapSvg');
  const label = map.locator('g:has(> .hdr-stat-bg)').filter({has:page.locator('text').filter({hasText:/^TGW$/})});
  await label.click();
  const rows = page.locator('#rlItems .rl-row');
  await expect(rows).toHaveCount(1);
  await expect(page.locator('#dpSub')).toContainText('1 total');
  await expect(rows.locator('dd').filter({hasText:/^TGW$/})).toBeVisible();
  await expect(rows.locator('dd').filter({hasText:new RegExp('^'+tgw+'$')})).toBeVisible();
  await page.locator('#dpClose').click();

  const subtotal=map.locator('.exec-card[data-vpc-id="vpc-example-a"] text').filter({hasText:/^\d+ gateways?$/});
  const advertised=parseInt(await subtotal.textContent(),10);
  await subtotal.click();
  await expect(page.locator('#detailPanel')).toBeVisible();
  await expect(rows).toHaveCount(advertised);
  await expect(page.locator('#dpSub')).toContainText(advertised+' total');
  await expect(rows.filter({hasText:'Example internet gateway'})).toHaveCount(1);
  await expect(rows.filter({hasText:'Other internet gateway'})).toHaveCount(0);
});

test('the gateway drawer excludes blackhole routes from connected subnets',async({page})=>{
  const project=routeProject(), data=project.textareas;
  const active=data.in_subnets.Subnets[0], retired={...active,SubnetId:'subnet-retired',CidrBlock:'10.0.2.0/24'};
  data.in_subnets.Subnets.push(retired);
  data.in_rts.RouteTables[0].Routes.find(route=>route.GatewayId===igw).State='active';
  data.in_rts.RouteTables.push({RouteTableId:'rtb-retired',VpcId:retired.VpcId,Associations:[{SubnetId:retired.SubnetId}],
    Routes:[{GatewayId:igw,DestinationCidrBlock:'0.0.0.0/0',State:'blackhole'}]});
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'blackhole.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(project))});
  await page.locator('.gw-node[data-gwid="'+igw+'"] > circle').first().click();
  await page.locator('#dpExpandAll').click();
  const connected=page.locator('#dpBody .record-relations [data-act="sub"]');
  await expect(connected).toHaveCount(1);
  await expect(connected).toHaveAttribute('data-id',active.SubnetId);
  const stale=page.locator('.gateway-route-group').filter({hasText:'rtb-retired'});
  await expect(stale).toContainText('blackhole');
});
