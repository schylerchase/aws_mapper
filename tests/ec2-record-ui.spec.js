const { test, expect } = require('./support/browser-test');
const { BASE } = require('./helpers');

const owner='111111111111', instanceId='i-00000000000000333';
const vpcId='vpc-00000000000000111', subnetId='subnet-00000000000000222';
const groupId='sg-00000000000000444', name='Example reporting worker';

async function openInstance(page) {
  const tags = Value => [{Key:'Name',Value}];
  const data={_format:'awsmap',textareas:{
    in_vpcs:{Vpcs:[{VpcId:vpcId,OwnerId:owner,CidrBlock:'10.8.0.0/16',Tags:tags('Example VPC')}]},
    in_subnets:{Subnets:[{SubnetId:subnetId,VpcId:vpcId,OwnerId:owner,CidrBlock:'10.8.1.0/24',AvailabilityZone:'us-east-1a',Tags:tags('Example subnet')}]},
    in_ec2:{Reservations:[{OwnerId:owner,Instances:[{InstanceId:instanceId,Tags:tags(name),VpcId:vpcId,SubnetId:subnetId,
      InstanceType:'t3.medium',State:{Name:'running'},Placement:{AvailabilityZone:'us-east-1a'},
      PrivateIpAddress:'10.8.1.51',ImageId:'ami-00000000000000555',KeyName:'example-development-key',
      SecurityGroups:[{GroupId:groupId,GroupName:'example-reporting-network-access'}]}]}]},
    in_sgs:{SecurityGroups:[{GroupId:groupId,GroupName:'example-reporting-network-access',VpcId:vpcId,IpPermissions:[],IpPermissionsEgress:[]}]}
  }};
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'ec2.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  await page.locator('#searchBtn').click();
  await page.locator('#searchInput').fill(name);
  await page.locator('#searchResults').getByText(name,{exact:true}).click();
  await expect(page.locator('#detailPanel')).toBeVisible();
  await expect(page.locator('#dpTitle')).toHaveText(name);
  return page.locator('#detailPanel');
}

test('EC2 properties are grouped, readable and actionable in drawer and full-screen views',async({page,context})=>{
  await page.setViewportSize({width:2508,height:1253});
  const panel=await openInstance(page),record=panel.locator('.ec2-record');
  await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:new URL(BASE).origin});
  await panel.locator('#dpSub button.copyable').click();
  expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe(instanceId);
  await expect(record.locator('summary')).toHaveText(['Compute','Network','Access']);
  const field = label => record.locator('.ec2-field').filter({has:page.getByText(label,{exact:true})}).locator('dd');
  await expect(field('Private IP')).toHaveText('10.8.1.51');
  await expect(field('Public IP')).toHaveText('Not reported');
  const value=field('Instance type');
  expect(await value.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
  const collapse=record.locator('summary').filter({hasText:'Network'});
  await collapse.press('Enter');await expect(field('Private IP')).toBeHidden();
  await panel.locator('#dpExpandAll').click();await expect(field('Private IP')).toBeVisible();
  await panel.locator('#dpFullscreen').click();
  const compute=await record.locator('details').nth(0).boundingBox(),network=await record.locator('details').nth(1).boundingBox();
  expect(network.x).toBeGreaterThanOrEqual(compute.x+compute.width);
  expect((await record.boundingBox()).width).toBeLessThanOrEqual(1200);
  expect(await value.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  const size=await value.evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
  await panel.locator('#dpSizeUp').click();
  expect(await value.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThan(size);
  await panel.locator('#dpFullscreen').click();
  await record.getByRole('button',{name:subnetId,exact:true}).click();
  await expect(panel.locator('#dpTitle')).toContainText('Example subnet');
});

test('EC2 VPC link opens the owning network',async({page})=>{
  const panel=await openInstance(page);
  await panel.locator('.ec2-record').getByRole('button',{name:vpcId,exact:true}).click();
  await expect(panel.locator('#dpTitle')).toHaveText('Example VPC');
  await expect(panel.locator('#dpSub [data-copy]')).toHaveAttribute('data-copy',vpcId);
});

test('EC2 full-screen phone layout preserves complete resource IDs and security group navigation',async({page})=>{
  const panel=await openInstance(page), record=panel.locator('.ec2-record');
  await panel.locator('#dpFullscreen').click();await page.setViewportSize({width:430,height:850});
  await expect(record.getByText(groupId,{exact:true})).toBeVisible();
  const compute=await record.locator('details').nth(0).boundingBox(),network=await record.locator('details').nth(1).boundingBox();
  expect(network.y).toBeGreaterThanOrEqual(compute.y+compute.height-1);
  expect(await panel.locator('#dpBody').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await record.getByRole('button',{name:/example-reporting-network-access/}).press('Enter');
  await expect(panel.locator('#dpTitle')).toHaveText('example-reporting-network-access');
});
