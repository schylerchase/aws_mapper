const {test,expect}=require('./support/browser-test');
const {sample,openSample,subnet,vpc,jsonDownload}=require('./map-workflow-fixture.cjs');

test.beforeEach(async({page},info)=>{
  const project=sample();
  if(info.title.startsWith('the IGW design')){
    project.textareas.in_igws.InternetGateways=[];
    project.textareas.in_rts.RouteTables[0].Routes.pop();
  }
  await openSample(page,project);await page.locator('#designToggle').click();
});
async function vpcForm(page,pattern){
  await page.locator('#statsBar [data-type=VPCs]').click();
  await page.locator('#detailPanel .design-toolbar').getByRole('button',{name:pattern}).first().click();
}
async function subnetForm(page,name){
  await page.locator('.subnet-node[data-subnet-id="'+subnet+'"]').dispatchEvent('click');
  await page.locator('#detailPanel .design-toolbar').getByRole('button',{name,exact:true}).click();
}
async function inputData(page,id){return JSON.parse(await page.locator('#'+id).inputValue())}
async function apply(page){await page.locator('#df_ok').click();await expect(page.locator('.design-form:visible')).toHaveCount(0)}

test('designs a VPC with validation, preserves the region and undoes the new map node',async({page})=>{
  await page.locator('#designBannerClose').click();
  await expect(page.locator('#designBanner')).toBeHidden();
  await vpcForm(page,/^\+ VPC$/);
  await page.locator('#df_vpcname').fill('Example planned VPC');
  await page.locator('#df_vpccidr').fill('999.4.4.0/30');await expect(page.locator('#df_ok')).toBeDisabled();
  await page.locator('#df_vpccidr').fill('10.48.0.0/16');await page.locator('#df_vpcregion').selectOption('us-west-2');
  await apply(page);await expect(page.locator('.vpc-group').filter({hasText:'Example planned VPC'})).toBeVisible();
  const planned=await jsonDownload(page,()=>page.keyboard.press('e'));
  expect(planned.region).toBe('us-west-2');expect(JSON.stringify(planned)).toContain('Example planned VPC');
  const newVpc=(await inputData(page,'in_vpcs')).Vpcs.find(v=>v.Tags?.some(t=>t.Value==='Example planned VPC'));
  expect(newVpc.CidrBlock).toBe('10.48.0.0/16');
  await page.locator('#changeLog').getByRole('button',{name:'Undo',exact:true}).click();
  await expect(page.locator('.vpc-group')).toHaveCount(1);
  await expect(page.locator('.vpc-group[data-vpc-id="'+vpc+'"]')).toBeVisible();
  await expect(page.locator('.vpc-group').filter({hasText:'Example planned VPC'})).toHaveCount(0);
  await page.locator('#designToggle').click();await expect(page.locator('#designToggle')).toHaveText('Design');
});

test('subnet forms validate ranges, split the chosen block and discard pending changes',async({page})=>{
  await vpcForm(page,/^\+ Sub /);await page.locator('#df_name').fill('Planned web');
  await page.locator('#df_cidr').fill('192.0.2.0/24');await expect(page.locator('#df_ok')).toBeDisabled();
  await page.locator('#df_cidr').fill('10.12.3.0/24');await page.locator('#df_type').selectOption('true');
  const az=await page.locator('#df_az option').first().getAttribute('value')||await page.locator('#df_az option').first().textContent();
  await page.locator('#df_az').selectOption(az);await apply(page);
  await expect(page.locator('.subnet-node')).toHaveCount(3);
  let data=await inputData(page,'in_subnets');
  expect(data.Subnets.find(x=>x.CidrBlock==='10.12.3.0/24')).toMatchObject({VpcId:vpc,AvailabilityZone:az,MapPublicIpOnLaunch:true,Tags:[{Key:'Name',Value:'Planned web'}]});
  await subnetForm(page,'Split');await page.locator('#df_name_a').fill('First synthetic half');await page.locator('#df_name_b').fill('Second synthetic half');
  await apply(page);await expect(page.locator('.subnet-node')).toHaveCount(4);
  data=await inputData(page,'in_subnets');
  expect(data.Subnets.filter(x=>x.Tags[0].Value.endsWith('synthetic half')).map(x=>[x.Tags[0].Value,x.CidrBlock]).sort()).toEqual([['First synthetic half','10.12.1.0/25'],['Second synthetic half','10.12.1.128/25']]);
  await page.locator('#changeLog').getByRole('button',{name:'Clear All'}).click();await expect(page.locator('.subnet-node')).toHaveCount(2);
  const restored=await page.locator('.subnet-node').evaluateAll(nodes=>nodes.map(n=>n.dataset.subnetId).sort());
  expect(restored).toEqual([subnet,'subnet-workflow-target'].sort());
  await expect(page.locator('#changeLog')).toBeHidden();
});

for(const [type,field,key] of [['IGW','in_igws','InternetGateways'],['NAT','in_nats','NatGateways'],['VPCE','in_vpces','VpcEndpoints']]){
  test('the '+type+' design option renders and records its resource-specific configuration',async({page})=>{
    await vpcForm(page,/^\+ GW /);await page.locator('#df_gwtype').selectOption(type);
    await page.locator('#df_gwname').fill('Planned '+type);
    if(type==='VPCE')await page.locator('#df_gwsvc').fill('com.amazonaws.us-east-1.s3');
    if(type==='NAT')await page.locator('#df_gwsub').selectOption(subnet);
    await apply(page);await expect.poll(async()=>{
      const value=await page.locator('#'+field).inputValue();
      return value&&JSON.parse(value)[key].some(r=>r.Tags?.some(t=>t.Value==='Planned '+type));
    }).toBe(true);
    const created=(await inputData(page,field))[key].find(r=>r.Tags?.some(t=>t.Value==='Planned '+type));
    expect(created.Tags).toContainEqual({Key:'Name',Value:'Planned '+type});
    if(type==='VPCE')expect(created.ServiceName).toBe('com.amazonaws.us-east-1.s3');
    if(type==='NAT')expect(created.SubnetId).toBe(subnet);
    if(type==='IGW')expect(created.Attachments[0].VpcId).toBe(vpc);
  });
}

test('security group and route design forms retain rule details and validate CIDRs',async({page})=>{
  await vpcForm(page,/^\+ SG /);await page.locator('#df_sgname').fill('planned-rules');await page.locator('#df_sgdesc').fill('Synthetic inbound rules');
  await page.locator('#df_sgr_proto_0').selectOption('udp');
  await page.locator('#df_sgr_port_0').fill('53');await page.locator('#df_sgr_cidr_0').fill('198.51.100.0/24');
  await page.locator('#df_sg_add_rule').click();
  const protocols=page.locator('[id^=df_sgr_proto_]');
  await protocols.last().selectOption('tcp');await page.locator('[id^=df_sgr_port_]').last().fill('443');
  await page.locator('[id^=df_sgr_cidr_]').last().fill('192.0.2.0/24');
  await apply(page);await expect.poll(async()=>JSON.stringify(await inputData(page,'in_sgs'))).toContain('planned-rules');
  const group=(await inputData(page,'in_sgs')).SecurityGroups.find(g=>g.GroupName==='planned-rules');
  expect(group.Description).toBe('Synthetic inbound rules');
  expect(group.IpPermissions.map(r=>[r.IpProtocol,r.FromPort,r.ToPort,r.IpRanges[0].CidrIp])).toEqual([['udp',53,53,'198.51.100.0/24'],['tcp',443,443,'192.0.2.0/24']]);
  await subnetForm(page,'+ Route');await page.locator('#df_dest').fill('invalid');await expect(page.locator('#df_ok')).toBeDisabled();
  await page.locator('#df_dest').fill('198.51.100.0/24');await page.locator('#df_target').selectOption('igw-map-fixture');await apply(page);
  await expect.poll(async()=>(await inputData(page,'in_rts')).RouteTables[0].Routes.find(r=>r.DestinationCidrBlock==='198.51.100.0/24')?.GatewayId).toBe('igw-map-fixture');
});

test('Remove only removes the selected subnet and Undo restores its own map node',async({page})=>{
  await subnetForm(page,'Remove');
  await expect(page.locator('.subnet-node[data-subnet-id="'+subnet+'"]')).toHaveCount(0);
  await expect(page.locator('.subnet-node[data-subnet-id="subnet-workflow-target"]')).toBeVisible();
  await page.locator('#changeLog .cl-undo').click();
  await expect(page.locator('.subnet-node[data-subnet-id="'+subnet+'"]')).toBeVisible();
});

for(const [type,field] of [['EC2','in_ec2'],['RDS','in_rds'],['ElastiCache','in_elasticache'],['Lambda','in_lambda'],['ECS','in_ecs'],['Redshift','in_redshift']]){
  test(type+' design preview includes the named resource and undo removes it',async({page})=>{
    const name='fixture-'+type.toLowerCase();
    await subnetForm(page,'+ Resource');await page.locator('#df_restype').selectOption(type);await page.locator('#df_resname').fill(name);
    await apply(page);await expect.poll(()=>page.locator('#'+field).inputValue()).toContain(name);
    await page.locator('#changeLog .cl-undo').click();await expect.poll(()=>page.locator('#'+field).inputValue()).not.toContain(name);
  });
}

