const { test, expect } = require('./support/browser-test');
const { BASE } = require('./helpers');

const vpc='vpc-00000000000000071', subnet='subnet-00000000000000072', owner='111111111111';
const ids={IGW:'igw-00000000000000073',NAT:'nat-00000000000000074',TGW:'tgw-00000000000000075',
  VGW:'vgw-00000000000000076',VPCE:'vpce-00000000000000077',PCX:'pcx-00000000000000078'};
const tags=name=>[{Key:'Name',Value:name}];
const condition='example-'+'long-account-scope-'.repeat(6)+'end';
const tagKey='DeploymentWorkspaceIdentifier', tagValue='region-one-'+('project-infrastructure-').repeat(4)+'blue';
const ipv4Cidr='10.100.104.0/21', ipv6Cidr='2001:db8:ffff:ffff::/64';
const endpoint={VpcId:vpc,OwnerId:owner,Region:'us-east-1',CidrBlock:'10.71.0.0/16'};

const resources=['arn:aws:s3:::example-data/*','arn:aws:s3:::ledger/*','arn:aws:s3:::archive/*'];
function exampleProject(){
  const role={RoleName:'ExampleAuditRole',Arn:'arn:aws:iam::111111111111:role/ExampleAuditRole',RolePolicyList:[
    {PolicyName:'SyntheticRead',PolicyDocument:{Statement:[
      {Effect:'Allow',Action:'s3:GetObject',Resource:resources.slice(0,2)},
      {Effect:'Allow',Action:'s3:GetObject',Resource:resources.slice(1)}
    ]}}],
    AssumeRolePolicyDocument:{Statement:{Effect:'Allow',Action:'sts:AssumeRole',Principal:{Service:'ec2.amazonaws.com',AWS:owner},
      Condition:{StringEquals:{'example:condition':condition}}}},AttachedManagedPolicies:[]};
  return {_format:'awsmap',textareas:{
    in_vpcs:{Vpcs:[{VpcId:vpc,OwnerId:owner,State:'available',CidrBlock:endpoint.CidrBlock,Tags:tags('Example VPC')}]},
    in_subnets:{Subnets:[{SubnetId:subnet,VpcId:vpc,CidrBlock:'10.71.1.0/24',AvailabilityZone:'us-east-1a',Tags:tags('Example subnet')}]},
    in_igws:{InternetGateways:[{InternetGatewayId:ids.IGW,Attachments:[{VpcId:vpc,State:'available'}],Tags:[...tags('Test & internet'),{Key:tagKey,Value:tagValue}]}]},
    in_nats:{NatGateways:[{NatGatewayId:ids.NAT,VpcId:vpc,SubnetId:subnet,ConnectivityType:'public',State:'available',
      Tags:[...tags('Example NAT'),{Key:'Owner',Value:'Example team'}],NatGatewayAddresses:[{PublicIp:'192.0.2.7',PrivateIp:'10.71.1.7'}]}]},
    in_rts:{RouteTables:[{RouteTableId:'rtb-00000000000000079',VpcId:vpc,Tags:tags('IPv6 routes'),Associations:[{SubnetId:subnet}],
      Routes:[{DestinationCidrBlock:ipv4Cidr,GatewayId:'local'},{DestinationCidrBlock:'0.0.0.0/0',NatGatewayId:ids.NAT},
        {DestinationIpv6CidrBlock:ipv6Cidr,TransitGatewayId:ids.TGW},{DestinationIpv6CidrBlock:'::/0',GatewayId:ids.IGW}]}]},
    in_tgwatt:{TransitGatewayAttachments:[{TransitGatewayAttachmentId:'tgw-attach-00000000000000071',TransitGatewayId:ids.TGW,
      ResourceType:'vpc',ResourceId:vpc,State:'available',Association:{TransitGatewayRouteTableId:'tgw-rtb-example'}}]},
    in_vpn:{VpnConnections:[{VpnConnectionId:'vpn-00000000000000072',VpnGatewayId:ids.VGW,Type:'ipsec.1',State:'available',CustomerGatewayId:'cgw-00000000000000073'}]},
    in_vpces:{VpcEndpoints:[{VpcEndpointId:ids.VPCE,VpcId:vpc,ServiceName:'com.amazonaws.us-east-1.s3',State:'available',VpcEndpointType:'Gateway'}]},
    in_peer:{VpcPeeringConnections:[{VpcPeeringConnectionId:ids.PCX,Status:{Code:'active'},RequesterVpcInfo:endpoint,
      AccepterVpcInfo:{VpcId:'vpc-00000000000000079',CidrBlock:'10.72.0.0/16',OwnerId:'222222222222'}}]},
    in_iam:{RoleDetailList:[role],UserDetailList:[{UserName:'ExampleUser',UserPolicyList:[],AttachedManagedPolicies:[]}]}
  }};
}

test.beforeEach(async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'network-identity.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(exampleProject()))});
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
});

async function checkBothModes(page,record,field){
  const panel=page.locator('#detailPanel');
  await panel.locator('#dpExpandAll').click();
  await expect(record.getByText(field,{exact:true}).first()).toBeVisible();
  await panel.locator('#dpFullscreen').click();
  await expect(panel).toHaveClass(/fullscreen/);
  await expect(record.getByText(field,{exact:true}).first()).toBeVisible();
  await page.setViewportSize({width:430,height:800});
  await expect.poll(()=>panel.locator('#dpBody').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  const header=record.locator('button.dp-sec-hdr').first();
  await header.press('Space');await expect(header).toHaveAttribute('aria-expanded','false');
  await header.press('Space');await expect(header).toHaveAttribute('aria-expanded','true');
}

for(const [type,value] of [['IGW','::/0'],['NAT','192.0.2.7'],['TGW','tgw-rtb-example'],
  ['VGW','cgw-00000000000000073'],['VPCE','com.amazonaws.us-east-1.s3'],['PCX','222222222222']]){
  test(type+' detail keeps fields readable in drawer and full screen',async({page})=>{
    await page.setViewportSize({width:1954,height:1253});
    if(type==='NAT') await page.locator('.gw-node[data-gwid="'+ids.NAT+'"]').first().dispatchEvent('click');
    else await page.evaluate(([type,id])=>_openDetailForSearch(type,id),[type,ids[type]]);
    const record=page.locator('.network-record');
    await checkBothModes(page,record,value);
    if(type==='NAT'){
      await record.getByRole('button',{name:'Test & internet ('+ids.IGW+')'}).press('Enter');
      await expect(page.locator('#dpTitle')).toContainText('Test & internet');
    }
    if(type==='PCX'){
      await expect(record.locator('.dp-sec-title')).toHaveText(['VPC peering','Requester VPC','Accepter VPC']);
      const copy=record.locator('button.copyable[data-copy="222222222222"]');
      await copy.focus();await expect(copy).toBeFocused();
    }
    if(type==='IGW') await expect(page.locator('#dpTitle')).toContainText('Test & internet');
  });
}


async function expectFitsDrawer(panel,locator){
  const bounds=await panel.boundingBox();
  await expect(locator).toBeVisible();
  const extents=await locator.evaluate(element=>{
    const range=element.ownerDocument.createRange();
    range.selectNodeContents(element);
    return [...range.getClientRects()].filter(rect=>rect.width).map(rect=>[rect.left,rect.right]);
  });
  expect(extents.length).toBeGreaterThan(0);
  for(const [left,right] of extents){
    expect(left).toBeGreaterThanOrEqual(bounds.x-1);
    expect(right).toBeLessThanOrEqual(bounds.x+bounds.width+1);
  }
}

async function checkGatewayTextScale(panel,ipv4){
  const lineCount=await ipv4.evaluate(element=>{
    const range=element.ownerDocument.createRange();
    range.selectNodeContents(element);
    return new Set([...range.getClientRects()].filter(rect=>rect.width).map(rect=>Math.round(rect.top))).size;
  });
  expect(lineCount,'IPv4 CIDR fits on one line at normal drawer width').toBe(1);
  const initialSize=await ipv4.evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
  await panel.locator('#dpSizeUp').click();
  await expect.poll(()=>ipv4.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThan(initialSize);
}

test('Internet gateway detail preserves long values, route destinations and navigation',async({page})=>{
  await page.setViewportSize({width:2068,height:893});
  const sidebar=page.locator('#sidebarToggle');
  if(await sidebar.getAttribute('aria-expanded')!=='true')await sidebar.click();
  const panel=page.locator('#detailPanel');
  await page.locator('.gw-node[data-gwid="'+ids.IGW+'"]').first().dispatchEvent('click');
  await panel.locator('#dpExpandAll').click();
  const record=panel.locator('.network-record');
  const ipv4=record.getByText(ipv4Cidr,{exact:true}), ipv6=record.getByText(ipv6Cidr,{exact:true});
  await expect(record.locator('.gateway-route-id')).toHaveText('rtb-00000000000000079');
  await expect(record.locator('tr[data-current-gateway]')).toHaveCount(1);
  await expect(record.locator('tr[data-current-gateway]')).toContainText('::/0');
  await expect(record.getByText(tagKey,{exact:true})).toBeVisible();
  await expectFitsDrawer(panel,record.getByText(tagValue,{exact:true}));
  await checkGatewayTextScale(panel,ipv4);
  await page.setViewportSize({width:430,height:800});
  for(const value of [ipv4,ipv6,record.getByText(tagValue,{exact:true})])await expectFitsDrawer(panel,value);
  await expect.poll(()=>panel.locator('#dpBody').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await panel.locator('#dpFullscreen').click();
  await expect(panel).toHaveClass(/fullscreen/);
  await expectFitsDrawer(panel,ipv6);
  const next=record.locator('button[data-gwid="'+ids.NAT+'"]');
  await next.press('Enter');
  await expect(panel.locator('#dpTitle')).toContainText('Example NAT');
  await panel.locator('#dpBack').press('Enter');
  await expect(panel.locator('#dpTitle')).toContainText('Test & internet');
  await panel.locator('#dpClose').click();
  await expect(page.locator('#dataSidebar')).toBeVisible();
  await expect(sidebar).toHaveAttribute('aria-expanded','true');
});

for(const [kind,name,field] of [['role','ExampleAuditRole','GetObject'],['user','ExampleUser','Not reported']]){
  // Covers: src/modules/governance.js src/modules/iam-principal-record.js
  test('IAM '+kind+' retains readable fact labels and full values in both modes',async({page})=>{
    await page.setViewportSize({width:1954,height:1253});
    await page.locator('#statsBar .compliance-chip').filter({hasText:/IAM/}).click();
    await page.locator('#dpBody [data-iam-'+kind+']').filter({hasText:name}).click();
    await expect(page.locator('#dpTitle')).toContainText(name);
    const record=page.locator('.iam-record');
    await checkBothModes(page,record,field);
    await expect(page.locator('#dpTraceFrom')).toBeHidden();
    if(kind==='role'){
      const scope=record.locator('.record-rules tbody tr').filter({has:page.getByText('GetObject',{exact:true})}).locator('td:last-child');
      await expect(scope).toHaveText(resources.join(', '));
      await expect(record.getByText(condition,{exact:false})).toBeVisible();
      await expect(record.getByText('ec2.amazonaws.com',{exact:true})).toBeVisible();
      await expect(record.getByText(owner,{exact:true})).toBeVisible();
    }else await expect(page.locator('#dpTitle')).not.toContainText('NO MFA');
  });
}


const removedId='nat-00000000000000081';
for(const [category,key,field] of [['added',ids.NAT,ids.NAT],['removed',removedId,removedId],['modified',vpc,'10.73.0.0/16']]){
  test('comparison detail shows '+category+' record in both modes',async({page})=>{
    await page.setViewportSize({width:1954,height:1253});
    const baseline=exampleProject();
    baseline.textareas.in_vpcs.Vpcs[0].CidrBlock='10.73.0.0/16';
    baseline.textareas.in_vpcs.Vpcs[0].IsDefault=false;
    delete baseline.textareas.in_vpcs.Vpcs[0].State;
    baseline.textareas.in_nats.NatGateways[0].NatGatewayId=removedId;
    await page.locator('#diffFileInput').setInputFiles({name:'baseline.awsmap',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(baseline))});
    const row=page.locator('#diffDash tr[data-dd-idx]').filter({has:page.getByText(key,{exact:true})}).filter({has:page.getByText(category,{exact:true})}).first();
    await row.getByRole('button',{name:'Detail',exact:true}).press('Enter');
    const record=page.locator('.diff-record');
    await checkBothModes(page,record,field);
    await expect(page.locator('#dpTitle .dp-diff-badge')).toHaveText(category);
    await expect(page.locator('#dpTraceFrom')).toBeHidden();
    await expect(page.locator('#dpBreadcrumbs')).toBeHidden();
    await expect(page.locator('#dpSub button.copyable')).toHaveAttribute('data-copy',key);
    if(category==='modified'){
      const changed=(field)=>record.locator('.record-group').filter({has:record.page().getByRole('heading',{name:field})});
      await expect(changed('IsDefault structural').locator('dd')).toHaveText(['false','Not present']);
      await expect(changed('State structural').locator('dd')).toHaveText(['Not present','available']);
      await expect(record.getByLabel('Current JSON')).toContainText('10.71.0.0/16');
      await expect(record.getByLabel('Baseline JSON')).toContainText('10.73.0.0/16');
    }else await expect(record.locator('.record-json')).toHaveCount(1);
  });
}
