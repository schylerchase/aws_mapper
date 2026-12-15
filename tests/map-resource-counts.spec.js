const {test, expect} = require('./support/browser-test');
const {BASE, loadDemo} = require('./helpers');

const lists = {
  VPCs:'VPCs', Subnets:'Subnets', Public:'Public Subnets', Private:'Private Subnets', Unknown:'Subnets with unknown visibility', Gateways:'Gateways',
  RTs:'Route Tables', NACLs:'Network ACLs', SGs:'Security Groups', EC2:'EC2 Instances', ENIs:'ENIs',
  ALBs:'Load Balancers', TGs:'Target Groups', RDS:'RDS Instances', ECS:'ECS Services',
  Lambda:'Lambda Functions (VPC)', Cache:'ElastiCache Clusters', Redshift:'Redshift Clusters',
  Peering:'VPC Peering', VPNs:'VPN Connections', Endpoints:'VPC Endpoints', Volumes:'EBS Volumes',
  Snapshots:'EBS Snapshots', S3:'S3 Buckets', R53:'Route 53 Hosted Zones', WAF:'WAF WebACLs', CF:'CloudFront Distributions'
};
const executiveLists = {
  VPCs:'VPCs', Subnets:'Subnets', EC2:'EC2', LB:'ALBs', RDS:'RDS', ECS:'ECS', 'VPC Lambda':'Lambda',
  ENI:'ENIs', SG:'SGs', VOL:'Volumes', S3:'S3', R53:'R53', CloudFront:'CF', TGW:'Transit Gateways',
  VPN:'VPNs', Peering:'Peering', Snapshots:'Snapshots', WAF:'WAF', ElastiCache:'Cache', Redshift:'Redshift'
};

async function readCountedList(page, trigger, title, count) {
  await trigger.click();
  const drawer = page.locator('#detailPanel .resource-list');
  await expect(drawer).toBeVisible();
  await expect(drawer).toHaveAttribute('aria-label',title);
  await expect(page.locator('#dpSub')).toHaveText(new RegExp('^'+count+' total(?:$| \\|)'));
  const rows = drawer.locator('#rlItems > .rl-row:visible');
  await expect(rows).toHaveCount(count);
  const entries = await rows.evaluateAll(elements=>elements.map(row=>{
    const name=row.querySelector('.rl-open, .rl-disclose:not([aria-label])').textContent;
    const facts=Object.fromEntries([...row.querySelectorAll('.rl-facts > div')].map(pair=>[
      pair.querySelector('dt').textContent,pair.querySelector('dd').textContent
    ]));
    return {name, id:facts.ID || '', type:facts.Type || '', visibility:facts.Visibility || ''};
  }));
  await page.locator('#dpClose').click();
  return entries;
}

function keys(entries) {
  return entries.map(entry=>JSON.stringify([entry.name,entry.id])).sort();
}

async function readGlobalMapInventory(page, layout){
  if(layout==='landingzone')await page.locator('#zoomLayoutSel [data-layout="landingzone"]').click();
  await expect(page.locator('#statsBar .stat-group:not(.stat-group-health) > .stat-chip[data-type]')).toHaveCount(Object.keys(lists).length-1);
  const inventory={};
  for(const [type,title] of Object.entries(lists)){
    if(type==='Unknown'){inventory[type]=[];continue;}
    inventory[type]=await test.step(layout+' '+type,async()=>{
      const chip=page.locator('#statsBar .stat-chip[data-type="'+type+'"]');
      const count=Number(await chip.locator('b').textContent());
      return readCountedList(page,chip,title,count);
    });
  }
  return inventory;
}

async function verifyExecutiveInventory(page,inventory){
  await page.locator('#zoomLayoutSel [data-layout="executive"]').click();
  const totals=page.locator('#mapSvg g:has(> .hdr-stat-bg)');
  await expect(totals).toHaveCount(Object.keys(executiveLists).length);
  for(const [label,type] of Object.entries(executiveLists)){
    await test.step('Executive '+label,async()=>{
      const card=totals.filter({has:page.getByText(label,{exact:true})});
      const count=Number(await card.locator('text').first().textContent());
      const entries=await readCountedList(page,card,lists[type] || type,count);
      const expected=label==='TGW'?inventory.Gateways.filter(entry=>entry.type==='TGW'):inventory[type];
      expect(keys(entries)).toEqual(keys(expected));
    });
  }
}

test('global map resource counts open the full matching inventories in all three layouts',async({page})=>{
  test.setTimeout(120000);
  await loadDemo(page);
  const grid=await readGlobalMapInventory(page,'grid');
  const hub=await readGlobalMapInventory(page,'landingzone');
  for(const type of Object.keys(lists))expect(keys(hub[type])).toEqual(keys(grid[type]));
  expect(keys([...grid.Public,...grid.Private])).toEqual(keys(grid.Subnets));
  expect(grid.Public.every(entry=>entry.visibility==='Public')).toBe(true);
  expect(grid.Private.every(entry=>entry.visibility==='Private')).toBe(true);
  await verifyExecutiveInventory(page,grid);
});

function sparseFixture(){
  const vpc='vpc-count-example', vol='vol-count-example', subnet='subnet-count-private';
  const missing='subnet-count-missing', route='rtb-count-orphan', igw='igw-count-example';
  const importedEndpoint='vpce-count-imported', routeEndpoint='vpce-count-route-only';
  const textareas={
    in_vpcs:{Vpcs:[{VpcId:vpc,CidrBlock:'10.60.0.0/16'}]},
    in_subnets:{Subnets:[{VpcId:vpc,SubnetId:subnet,CidrBlock:'10.60.1.0/24',AvailabilityZone:'us-east-1a'}]},
    in_rts:{RouteTables:[{VpcId:vpc,RouteTableId:route,Associations:[{SubnetId:missing}],Routes:[
      {DestinationCidrBlock:'0.0.0.0/0',GatewayId:igw},{DestinationPrefixListId:'pl-example',GatewayId:routeEndpoint}
    ]}]},
    in_vpces:{VpcEndpoints:[{VpcId:vpc,VpcEndpointId:importedEndpoint,VpcEndpointType:'Interface'}]},
    in_vols:{Volumes:[{VolumeId:vol,Attachments:[]}]},
    in_snaps:{Snapshots:['snap-example-a','snap-example-b'].map(SnapshotId=>({SnapshotId,VolumeId:vol}))},
    in_r53:{HostedZones:[{Id:'/hostedzone/ZEXAMPLE',Name:'example.test.',Config:{PrivateZone:false},ResourceRecordSetCount:2}]},
    in_r53records:{ResourceRecordSets:['a.example.test.','b.example.test.'].map(Name=>({HostedZoneId:'ZEXAMPLE',Type:'A',Name,TTL:60,ResourceRecords:[{Value:'192.0.2.1'}]}))}
  };
  const expected={
    VPCs:[vpc],Subnets:[subnet],Unknown:[subnet],RTs:[route],Endpoints:[importedEndpoint,routeEndpoint],
    Gateways:[igw,importedEndpoint,routeEndpoint],Volumes:[vol],Snapshots:['snap-example-a','snap-example-b'],R53:['example.test.']
  };
  return {textareas,expected};
}

test('sparse input omits zero counts and separates snapshot and hosted-zone rows from nested records', async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const {textareas,expected}=sparseFixture();
  await page.locator('#loadProjectInput').setInputFiles({name:'sparse-counts.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({_format:'awsmap',textareas}))});
  const chip=type=>page.locator('#statsBar [data-type="'+type+'"]');
  for(const layout of ['grid','landingzone']){
    if(layout==='landingzone')await page.locator('#zoomLayoutSel [data-layout="landingzone"]').click();
    await expect(chip('VPCs')).toBeVisible();
    expect(await page.locator('#statsBar .stat-group:not(.stat-group-health) > .stat-chip[data-type]').evaluateAll(nodes=>nodes.map(n=>n.dataset.type).sort()))
      .toEqual(Object.keys(expected).sort());
    for(const [type,names] of Object.entries(expected)){
      await expect(chip(type).locator('b')).toHaveText(String(names.length));
      const entries=await readCountedList(page,chip(type),lists[type],names.length);
      expect(entries.map(entry=>entry.name).sort()).toEqual(names);
      if(type==='Endpoints')expect(entries.map(entry=>entry.id).sort()).toEqual(names);
    }
    await chip('R53').click();
    await expect(page.locator('#rlItems .rl-dns tbody tr')).toHaveCount(2);
    await page.locator('#dpClose').click();
  }
});

