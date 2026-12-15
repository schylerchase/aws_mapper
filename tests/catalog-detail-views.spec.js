const { test, expect } = require('./support/browser-test');
const { BASE, mapCenterError } = require('./helpers');

const owner = '111111111111';
const vpc = 'vpc-00000000000000041';
const subnet = 'subnet-00000000000000042';
const gateway = 'igw-00000000000000043';
const sg = 'sg-00000000000000044';
const host = 'example-archive-database-with-a-long-endpoint.us-east-1.example.invalid';
const alias = Value => [{ Key: 'Name', Value }];

function project() {
  return { _format:'awsmap', textareas:{
    in_vpcs:{ Vpcs:[{VpcId:vpc, OwnerId:owner, CidrBlock:'10.16.0.0/16', State:'available', Tags:alias('Example catalog network')}] },
    in_subnets:{ Subnets:[{SubnetId:subnet, VpcId:vpc, CidrBlock:'10.16.1.0/24', AvailabilityZone:'us-east-1a', Tags:alias('Example catalog subnet')}] },
    in_igws:{ InternetGateways:[{InternetGatewayId:gateway, Attachments:[{VpcId:vpc}], Tags:alias('Example catalog gateway')}] },
    in_flowlogs:{ FlowLogs:[{FlowLogId:'fl-00000000000000045', ResourceId:vpc, TrafficType:'ALL', LogDestinationType:'s3'}] },
    in_rds:{ DBInstances:[{DBInstanceIdentifier:'example-archive-db', Engine:'postgres', EngineVersion:'16.2',
      DBInstanceClass:'db.t3.small', DBInstanceStatus:'available', StorageEncrypted:false, BackupRetentionPeriod:0,
      DBSubnetGroup:{VpcId:vpc, Subnets:[{SubnetIdentifier:subnet}]}, Endpoint:{Address:host,Port:5432}}] },
    in_lambda:{ Functions:[{FunctionName:'example-catalog-function', Runtime:'nodejs22.x', Handler:'index.handler',
      CodeSize:0, Timeout:15, VpcConfig:{VpcId:vpc,SubnetIds:[subnet]}}] },
    in_r53:{ HostedZones:[{Id:'/hostedzone/ZCATALOG',Name:'example.invalid.',Config:{PrivateZone:false},ResourceRecordSetCount:1}] },
    in_r53records:{ ResourceRecordSets:[{HostedZoneId:'ZCATALOG',Name:'fixture.example.invalid.',Type:'TXT',TTL:0,ResourceRecords:[{Value:'<example & record>'}]}] },
    in_sgs:{ SecurityGroups:[{GroupId:sg, GroupName:'example-catalog-rules', VpcId:vpc, Description:'Synthetic rules',
      IpPermissions:[{IpProtocol:'tcp',FromPort:443,ToPort:443,IpRanges:[{CidrIp:'10.16.0.0/16'}]}],
      IpPermissionsEgress:[{IpProtocol:'-1',Ipv6Ranges:[{CidrIpv6:'2001:db8::/64'}]}]}] }
  }};
}

async function openRecord(page,name) {
  await page.locator('#searchBtn').click();
  await page.locator('#searchInput').fill(name);
  await page.locator('#searchResults').getByText(name,{exact:true}).click();
  await expect(page.locator('#dpTitle')).toHaveText(name);
  return page.locator('#detailPanel');
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({
    name:'catalog.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project()))
  });
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
});

for (const [name,sections,label,value] of [
  ['Example catalog network',['Overview','Subnets','Gateways','Flow logs'],'CIDR','10.16.0.0/16'],
  ['example-archive-db',['Database','Storage and recovery','Connection'],'Backup retention','0 days'],
  ['example-catalog-function',['Execution','Configuration','Network'],'Code size','0.0 KB'],
  ['example-catalog-rules',['Overview','Inbound rules','Outbound rules'],'Description','Synthetic rules']
]) {
  test(name+' retains readable fields and usable sections in both presentations',async ({page})=>{
    await page.setViewportSize({width:1954,height:1253});
    const panel=await openRecord(page,name);
    const record=panel.locator('.catalog-record');
    await expect(record.locator('.dp-sec-title')).toHaveText(sections);
    await expect(record.getByText(value,{exact:true})).toBeVisible();
    const term=record.locator('dt').filter({hasText:new RegExp('^'+label+'$')});
    const gap=await term.evaluate(node=>node.nextElementSibling.getBoundingClientRect().left-node.getBoundingClientRect().right);
    expect(gap).toBeLessThanOrEqual(32);
    await panel.locator('#dpFullscreen').click();
    await panel.locator('#dpExpandAll').click();
    expect(await record.locator('dd').first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
    if (name==='example-archive-db'){
      await expect(record.getByText(host,{exact:true})).toBeVisible();
      await expect(record.locator('dt').filter({hasText:'Deletion protection'}).locator('+ dd')).toHaveText('Not reported');
    }
    if (name==='example-catalog-rules') await expect(record.getByText('2001:db8::/64',{exact:true})).toBeVisible();
    await page.setViewportSize({width:430,height:820});
    await expect.poll(()=>panel.locator('#dpBody').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    const first=record.locator('button.dp-sec-hdr').first();
    await first.press('Space');
    await expect(first).toHaveAttribute('aria-expanded','false');
    await panel.locator('#dpExpandAll').click();
    await expect(first).toHaveAttribute('aria-expanded','true');
    if(name==='example-catalog-function' || name==='Example catalog network'){
      await record.locator('button[data-detail-type="Subnet"]').first().press('Enter');
      await expect(page.locator('#dpTitle')).toContainText('Example catalog subnet');
    }
  });
}

test('RDS drawer exposes the complete endpoint and preserves reported recovery settings',async({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:new URL(BASE).origin});
  const panel=await openRecord(page,'example-archive-db');
  const record=panel.locator('.rds-record');
  await expect(record.locator('.rds-engine dd')).toContainText('PostgreSQL');
  await expect(record.locator('.rds-metrics dd')).toHaveText(['Not reported','0 days']);
  await expect(record.locator('dt').filter({hasText:/^Port$/}).locator('+ dd')).toHaveText('5432');
  await expect(record.locator('dt').filter({hasText:/^Encrypted$/}).locator('+ dd')).toHaveText('No');
  await record.getByRole('button',{name:'Copy endpoint address'}).press('Enter');
  await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toBe(host);
});

test('inventory list controls disclose, filter and navigate by keyboard', async ({page})=>{
  const panel=page.locator('#detailPanel');
  await page.locator('#statsBar [data-type="Subnets"]').click();
  const list=panel.locator('.resource-list'), row=list.locator('.rl-row');
  await expect(row.locator('dd').filter({hasText:'10.16.1.0/24'})).toBeVisible();
  const disclosure=row.getByRole('button',{name:'Toggle details for Example catalog subnet'});
  await disclosure.press('Enter');
  await expect(disclosure).toHaveAttribute('aria-expanded','false');
  await list.getByRole('searchbox').fill('10.16.1.0/24');
  await expect(row).toBeVisible();
  await list.getByRole('button',{name:'Expand all'}).press('Space');
  await expect(disclosure).toHaveAttribute('aria-expanded','true');
  await list.getByRole('searchbox').fill('no-such-example');
  await expect(list.getByText('No matching resources')).toBeVisible();
  await list.getByRole('searchbox').fill('');
  await panel.locator('#dpFullscreen').click();
  const beforeZoom=await page.locator('#mapSvg .map-root').getAttribute('transform');
  await row.getByRole('button',{name:'Go to Example catalog subnet on the map'}).press('Enter');
  await expect(page.locator('#mapSvg .map-root')).not.toHaveAttribute('transform',beforeZoom);
  await expect.poll(()=>page.locator('.subnet-node[data-subnet-id="'+subnet+'"]').evaluate(mapCenterError)).toBeLessThan(2);
  await expect(row).toBeVisible();
  await row.getByRole('button',{name:'Example catalog subnet',exact:true}).press('Enter');
  await expect(panel.locator('#dpTitle')).toContainText('Example catalog subnet');
  await panel.locator('#dpBack').click();
  await expect(list).toBeVisible();
});

test('Route 53 list renders text records with full values and a zero TTL', async ({page})=>{
  await page.locator('#statsBar [data-type="R53"]').click();
  const panel=page.locator('#detailPanel'), list=panel.locator('.resource-list');
  const table=list.getByRole('table');
  await expect(table.getByRole('cell',{name:'<example & record>',exact:true})).toBeVisible();
  await expect(table.getByRole('cell',{name:'0',exact:true})).toBeVisible();
  await expect(list.locator('example')).toHaveCount(0);
  await panel.locator('#dpFullscreen').click();
  await page.setViewportSize({width:430,height:800});
  await expect.poll(()=>list.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await list.getByRole('searchbox').fill('example & record');
  await expect(table).toBeVisible();
});
