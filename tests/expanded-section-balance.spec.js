const {test, expect} = require('./support/browser-test');
const {BASE, clickSubnet} = require('./helpers');

const owner = '111111111111';
const vpc = 'vpc-00000000000000081';
const subnet = 'subnet-00000000000000082';
const sibling = 'subnet-00000000000000083';

function projectInputs() {
  const subnets = [subnet, sibling].map((SubnetId,i) => ({
    SubnetId, VpcId:vpc, OwnerId:owner, AvailabilityZone:i?'us-east-1b':'us-east-1a',
    CidrBlock:'10.81.'+(i+1)+'.0/25', Tags:[{Key:'Name',Value:'Example subnet '+(i+1)}]
  }));
  return {
    in_vpcs:{ Vpcs:[{VpcId:vpc, OwnerId:owner, CidrBlock:'10.81.0.0/16'}] },
    in_subnets:{Subnets:subnets},
    in_rts:{RouteTables:[{VpcId:vpc,RouteTableId:'rtb-00000000000000084',
      Associations:[{SubnetId:subnet}],Routes:[
        {DestinationCidrBlock:'10.81.0.0/16',GatewayId:'local'},
        {DestinationCidrBlock:'0.0.0.0/0',GatewayId:'igw-00000000000000085'},
        ...[1,2,3].map(i=>({ DestinationCidrBlock:'10.'+i+'.0.0/16',TransitGatewayId:'tgw-00000000000000086'}))
      ]}]},
    in_igws:{InternetGateways:[{InternetGatewayId:'igw-00000000000000085',OwnerId:owner,Attachments:[{VpcId:vpc}]}]},
    in_nacls:{NetworkAcls:[{NetworkAclId:'acl-00000000000000087',VpcId:vpc,
      Associations:[{SubnetId:subnet}],Entries:[22,3389].map((port,index)=>({
        RuleNumber:100+index,Protocol:'6',Egress:false,RuleAction:'allow',CidrBlock:'0.0.0.0/0',
        PortRange:{From:port,To:port}
      }))}]},
    in_sgs:{SecurityGroups:[{GroupId:'sg-00000000000000088',GroupName:'Example restricted group',VpcId:vpc,
      Description:'Example restricted group',IpPermissions:[],IpPermissionsEgress:[]}]},
    in_flowlogs:{FlowLogs:[{AccountId:owner,ResourceId:vpc,FlowLogStatus:'ACTIVE',DeliverLogsStatus:'SUCCESS'}]}
  };
}

async function openSubnet(page, inputs=projectInputs()) {
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'balancing.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({_format:'awsmap',textareas:inputs}))});
  await expect(page.locator('#mapSvg .subnet-node')).toHaveCount(inputs.in_subnets.Subnets.length);
  const index=await page.locator('#mapSvg .subnet-node').evaluateAll((nodes,id)=>
    nodes.findIndex(node=>node.dataset.subnetId===id),subnet);
  expect(index).toBeGreaterThanOrEqual(0);
  await clickSubnet(page,index);
  return page.locator('#detailPanel');
}

async function sections(panel) {
  return panel.locator('#dpBody').evaluate(body=>[...body.querySelectorAll('.dp-section,.dp-capacity')]
    .filter(node=>!node.parentElement.closest('.dp-section,.dp-capacity'))
    .map(node=>{
      const box=node.getBoundingClientRect();
      return {name:node.querySelector('.dp-sec-title')?.textContent.trim()||'IP Capacity',
        x:box.left,top:box.top,bottom:box.bottom,width:box.width,height:box.height};
    }).filter(node=>node.height>0));
}

function columnSummary(items) {
  const full=Math.max(...items.map(item=>item.x+item.width))-Math.min(...items.map(item=>item.x));
  const columns=[];
  for(const item of items.filter(item=>item.width<full*.8)) {
    let column=columns.find(c=>Math.abs(c.x-item.x)<2);
    if(!column){column={x:item.x,items:[]};columns.push(column);}
    column.items.push(item);
  }
  return columns.sort((a,b)=>a.x-b.x);
}

function bestHeightGap(items) {
  // This fixture has six sections; evaluate every count-balanced allocation as an oracle.
  const total=items.reduce((height,s)=>height+s.height,0);
  let choices=[{count:0,height:0}];
  for(const item of items) {
    choices=choices.concat(choices.map(part=>({count:part.count+1,height:part.height+item.height})));
  }
  return Math.min(...choices.filter(part=>Math.abs(items.length-2*part.count)<=1)
    .map(part=>Math.abs(total-2*part.height)));
}

async function expectBalanced(panel) {
  const distribution=async()=>columnSummary(await sections(panel));
  await expect.poll(async()=>(await distribution()).map(c=>c.items.length),{
    message:'Each of the six complete sections should occupy one of the two balanced columns'
  }).toEqual([3,3]);
  await expect.poll(async()=>{
    const items=await sections(panel), columns=columnSummary(items);
    const end=column=>Math.max(...column.items.map(item=>item.bottom));
    const gap=Math.abs(end(columns[0])-end(columns[1]));
    const allowance=Math.max(12,items.reduce((sum,s)=>sum+s.height,0)*0.04);
    return gap - bestHeightGap(items) - allowance;
  },{message:'Column height difference exceeds a near-optimal whole-section allocation'}).toBeLessThanOrEqual(0);
}

test('a sparse subnet distributes its whole sections across both sides of the full-screen view',async({page})=>{
  await page.setViewportSize({width:1954,height:1253});
  const panel=await openSubnet(page);
  const original=await sections(panel);
  expect(original.every(row=>Math.abs(row.x-original[0].x)<=1)).toBe(true);
  expect(original.map(s=>s.name)).toEqual(expect.arrayContaining(['IP Capacity','Route Table','NACLs','Security Groups','Compliance Findings','Related Resources']));
  await panel.locator('#dpFullscreen').click();
  await expectBalanced(panel);
  const measured=await sections(panel);
  expect(measured.map(s=>s.name).sort()).toEqual(original.map(s=>s.name).sort());
  await expect(panel.locator('.dp-finding')).toHaveCount(2);
  const columns=columnSummary(measured);
  for(const column of columns) {
    const ordered=column.items.slice().sort((a,b)=>a.top-b.top);
    for(let i=1;i<ordered.length;i++)expect(ordered[i].top-ordered[i-1].bottom).toBeGreaterThanOrEqual(-1);
  }
});

test('details keep their disclosure state, focus, and single-column reading order',async({page})=>{
  await page.setViewportSize({width:1954,height:1253});
  const panel=await openSubnet(page);
  const original=(await sections(panel)).map(s=>s.name);
  await panel.locator('#dpFullscreen').click();
  const findings=panel.getByRole('button',{name:/Compliance Findings/});
  await expect(findings).toHaveAttribute('aria-expanded','true');
  await findings.press('Space');
  await expect(findings).toHaveAttribute('aria-expanded','false');
  await expectBalanced(panel);
  await expect(findings).toBeFocused();
  await panel.locator('#dpCollapseAll').click();
  const headers=panel.locator('#dpBody .dp-sec-hdr');
  await headers.first().focus();
  for (const header of await headers.all()) {
    await expect(header).toBeFocused();
    await page.keyboard.press('Tab');
  }
  await panel.locator('#dpExpandAll').click();
  await expect(findings).toHaveAttribute('aria-expanded','true');
  await panel.locator('#dpSizeUp').click();
  await expectBalanced(panel);
  await page.setViewportSize({width:430,height:850});
  const mobile=await sections(panel);
  expect(mobile.every(row=>Math.abs(row.x-mobile[0].x)<=1)).toBe(true);
  expect(mobile.slice().sort((a,b)=>a.top-b.top).map(s=>s.name)).toEqual(original);
  expect(await panel.locator('#dpBody').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await panel.locator('#dpFullscreen').click();
  expect((await sections(panel)).map(s=>s.name)).toEqual(original);
  await expect(findings).toHaveAttribute('aria-expanded','true');
});

function sparseInputs(withCapacity) {
  const {in_vpcs,in_subnets,in_flowlogs}=projectInputs();
  const target={...in_subnets.Subnets[0]};
  if(!withCapacity)delete target.CidrBlock;
  return {in_vpcs,in_flowlogs,in_subnets:{Subnets:[target]},
    in_nacls:{NetworkAcls:[{VpcId:vpc,NetworkAclId:'acl-example-unassociated',IsDefault:false,Associations:[],Entries:[]}]}};
}

test('a single capacity section uses the available reading area and an empty record has no phantom panels',async({page})=>{
  await page.setViewportSize({width:1954,height:1253});
  let panel=await openSubnet(page,sparseInputs(true));
  await panel.locator('#dpFullscreen').click();
  const [capacity]=await sections(panel);
  expect(await sections(panel)).toHaveLength(1);
  expect(capacity.name).toBe('IP Capacity');
  await expect(panel.locator('#dpExpandAll')).toBeHidden();
  await expect(panel.locator('#dpCollapseAll')).toBeHidden();
  const view=await panel.boundingBox();
  expect(Math.abs(capacity.x+capacity.width/2-view.x-view.width/2)).toBeLessThanOrEqual(2);
  panel=await openSubnet(page,sparseInputs(false));
  await panel.locator('#dpFullscreen').click();
  expect(await sections(panel)).toHaveLength(0);
  await expect(panel.locator('#dpSub .dp-subnet-usage')).toHaveText('IPv4 availability unknown');
  await expect(panel.locator('#dpExpandAll')).toBeHidden();
  await expect(panel.locator('#dpCollapseAll')).toBeHidden();
  await panel.locator('#dpClose').click();
  await expect(panel).toBeHidden();
  await expect(page.locator('#mapSvg .subnet-node')).toHaveCount(1);
});
