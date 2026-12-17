const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');
const {cases,attachmentOnly,edgeTypes}=require('./support/map-topology-truth.cjs');
const {verifyMapConnections}=require('./support/map-connection-checks.cjs');

async function open(page,project){
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'known-topology.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.locator('#mapSvg .vpc-group').first()).toBeAttached();
}

test('failed collector logs override stale route, transit and peering files only in their scope',async({page},info)=>{
  const {writeMapCollectorFixture,fixture}=require('./support/map-collector-truth.cjs');
  const dir=info.outputPath('synthetic-inventory');
  await writeMapCollectorFixture(dir);
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator((page.archived?'#kitChooseFolder':'#ctaImportFolder')).click()]);
  await picker.setFiles(dir);
  await expect(page.locator('#mergeBanner')).toBeVisible();
  for(const layout of ['grid','landingzone','executive'])await verifyMapConnections(page,fixture,layout);
});

test('a selected subnet highlights only its IGW when a different VPC shares the same drawing column',async({page})=>{
  const vpcs=['a','b'].map((s,i)=>({VpcId:'vpc-'+s,OwnerId:(i?'222222222222':'111111111111'),CidrBlock:'10.'+i+'.0.0/16'}));
  const subnets=vpcs.map((v,i)=>({VpcId:v.VpcId,OwnerId:v.OwnerId,SubnetId:i?'subnet-b':'subnet-a',
    ...(i?{}:{AvailabilityZone:'us-east-1a'}),CidrBlock:'10.'+i+'.1.0/24'}));
  const gateways=vpcs.map((v,i)=>({InternetGatewayId:i?'igw-b':'igw-a',OwnerId:v.OwnerId,Attachments:[{VpcId:v.VpcId,State:'available'}]}));
  const rts=vpcs.map((v,i)=>({VpcId:v.VpcId,OwnerId:v.OwnerId,RouteTableId:'rtb-'+i,Associations:[{Main:true}],
    Routes:[{State:'active',DestinationCidrBlock:'0.0.0.0/0',GatewayId:gateways[i].InternetGatewayId}]}));
  await open(page,{_format:'awsmap',textareas:{in_vpcs:{Vpcs:vpcs},in_subnets:{Subnets:subnets},
    in_rts:{RouteTables:rts},in_igws:{InternetGateways:gateways}}});
  const xs=await page.locator('#mapSvg .gw-node > circle').evaluateAll(nodes=>nodes.map(c=>c.cx.baseVal.value));
  expect(xs).toHaveLength(2);expect(xs[0]).toBeCloseTo(xs[1],0);
  await page.locator('[data-subnet-id="subnet-a"]').dispatchEvent('mouseenter');
  await expect(page.locator('.gw-node.gw-hl')).toHaveCount(1);
  await expect(page.locator('.gw-node.gw-hl')).toHaveAttribute('data-gwid','igw-a');
});

test('overlapping gateway IDs never mix two accounts on a map',async({page})=>{
  const accounts=['111111111111','222222222222'].map((id,i)=>{
    const vpc='vpc-scope-'+i,sub='subnet-scope-'+i,region='us-east-1';
    return {id,label:'Scope '+i,region,folderRegion:region,textareas:{
      in_vpcs:{Vpcs:[{VpcId:vpc,OwnerId:id,CidrBlock:'10.'+i+'.0.0/16'}]},
      in_subnets:{Subnets:[{SubnetId:sub,VpcId:vpc,OwnerId:id,AvailabilityZone:region+'a',CidrBlock:'10.'+i+'.1.0/24'}]},
      in_nats:{NatGateways:[{NatGatewayId:'nat-duplicate',VpcId:vpc,SubnetId:sub,State:'available'}]},
      in_rts:{RouteTables:[{VpcId:vpc,RouteTableId:'rtb-scope-'+i,Associations:[{Main:true}],
        Routes:[{State:'active',DestinationCidrBlock:'0.0.0.0/0',NatGatewayId:'nat-duplicate'}]}]}
    }};
  });
  await open(page,{_format:'awsmap',_version:'2.0',multiViewMode:true,accounts,textareas:{}});
  for(const layout of ['grid','landingzone','executive']){
    await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
    await expect(page.locator('#mapSvg')).toContainText(/relationships.*withheld/i);
    await expect(page.locator('#mapSvg .map-root path')).toHaveCount(0);
    for(const {id} of accounts)await expect(page.locator('#mapSvg')).toContainText(id);
  }
});

// Covers: src/app-core.js
test('a subnet without routes clears prior gateway highlights even without mouseleave',async({page})=>{
  await open(page,edgeTypes.project);
  await page.locator('#zoomLayoutSel [data-layout="grid"]').click();
  const map=page.locator('#mapSvg');
  await expect(map.locator('.subnet-node')).toHaveCount(edgeTypes.expected.subnets.length);
  await expect(map).not.toHaveClass(/map-rendering/);
  const states=await map.evaluate(svg=>{
    const select=sid=>{
      const node=svg.querySelector('.subnet-node[data-subnet-id="'+sid+'"]');
      node.dispatchEvent(new MouseEvent('mouseenter'));
      const gateways=[...svg.querySelectorAll('.gw-node.gw-hl')].map(el=>el.dataset.gwid).sort();
      return {gateways,paths:svg.querySelectorAll('.highlight-overlay path').length};
    };
    return [select('subnet-private'),select('subnet-public'),select('subnet-private')];
  });
  const routed={gateways:['eigw-out','pcx-good','vgw-office'],paths:3};
  expect(states).toEqual([routed,{gateways:[],paths:0},routed]);
});

for(const fixture of [...cases,attachmentOnly,edgeTypes])for(const layout of ['grid','landingzone','executive']){
  test(fixture.name+' matches all visible connection endpoints in '+layout,async({page})=>{
    await open(page,fixture.project);
    await verifyMapConnections(page,fixture,layout);
    if(layout!=='executive')await verifyMapConnections(page,fixture,layout,true);
  });
}
