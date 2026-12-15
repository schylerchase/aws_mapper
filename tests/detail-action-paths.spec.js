const {test,expect}=require('./support/browser-test');
const {BASE,clickSubnet,loadDemo,mapCenterError}=require('./helpers');
const vpc='vpc-example-detail',one='subnet-detail-a',two='subnet-detail-b',igw='igw-example-detail',nat='nat-example-detail';
function input(){
  return {_format:'awsmap',textareas:{
    in_vpcs:{Vpcs:[{VpcId:vpc,CidrBlock:'10.63.0.0/16'}]},
    in_subnets:{Subnets:[one,two].map((SubnetId,i)=>({SubnetId,VpcId:vpc,CidrBlock:'10.63.'+i+'.0/24',AvailabilityZone:'us-east-1a'}))},
    in_rds:{DBInstances:[{DBInstanceIdentifier:'db-path-example',Engine:'postgres',
      DBSubnetGroup:{VpcId:vpc,Subnets:[{SubnetIdentifier:one}]}}]},
    in_sgs:{SecurityGroups:[{GroupId:'sg-detail',VpcId:vpc,GroupName:'Example group',IpPermissions:[],IpPermissionsEgress:[]}]},
    in_rts:{RouteTables:[{VpcId:vpc,RouteTableId:'rtb-detail',Tags:[{Key:'Name',Value:'Core services routing for application subnets in the primary region'}],Associations:[{SubnetId:one},{SubnetId:two}],
      Routes:[{DestinationCidrBlock:'0.0.0.0/0',GatewayId:igw},{DestinationCidrBlock:'10.70.0.0/16',NatGatewayId:nat}]}]},
    in_igws:{InternetGateways:[{InternetGatewayId:igw,Attachments:[{VpcId:vpc}]}]},
    in_nats:{NatGateways:[{NatGatewayId:nat,VpcId:vpc,SubnetId:one,State:'available'}]}
  }};
}
const {checkProjectLayouts}=require('./support/live-workspace.cjs');
const upload=(data)=>({name:'drilldown.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
test.beforeEach(async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));await page.goto(BASE);
  const project=input();
  await page.locator('#loadProjectInput').setInputFiles(upload(project));await expect(page.locator('.subnet-node')).toHaveCount(2);
  if(process.env.AWS_MAPPER_LIVE_WORKSPACE==='1')await checkProjectLayouts(page,project);
});
test('subnet clipboard, breadcrumb, relation hops and peer links act on the selected resource',async({page,context})=>{
  await context.grantPermissions(['clipboard-write','clipboard-read'],{origin:new URL(BASE).origin});
  await clickSubnet(page,0);const panel=page.locator('#detailPanel');
  await panel.locator('#dpSub .copyable').click();
  expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe(one);
  const beforeZoom=await page.locator('#mapSvg .map-root').getAttribute('transform');
  await panel.locator('#dpBreadcrumbs button').click();
  await expect(page.locator('#mapSvg .map-root')).not.toHaveAttribute('transform',beforeZoom);
  await expect.poll(()=>page.locator('.vpc-group[data-vpc-id="'+vpc+'"]').evaluate(mapCenterError)).toBeLessThan(2);
  await expect(panel.locator('#dpTitle')).toContainText(one);
  await panel.getByRole('button',{name:/Related Resources/}).click();
  await panel.locator('.subnet-flow-direction').first().locator('summary').first().click();
  await panel.locator('button[data-rel-scroll="Route Table"]').first().click();
  await expect(panel.getByRole('button',{name:/Route Table/}).first()).toHaveAttribute('aria-expanded','true');
  await panel.locator('button[data-rel-sub="'+two+'"]').click();
  await expect(panel.locator('#dpTitle')).toContainText(two);
  await panel.locator('#dpBack').click();await expect(panel.locator('#dpTitle')).toContainText(one);
  await panel.locator('.fw-route-target [data-gwid="'+igw+'"]').click();
  await expect(panel.locator('#dpSub')).toContainText(igw);
  await panel.getByRole('button',{name:/Route Tables/}).click();
  await panel.locator('.dp-link[data-gwid="'+nat+'"]').click();await expect(panel.locator('#dpSub')).toContainText(nat);
});
function pathContrast(container){
  const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
  const labels=container.querySelectorAll('summary span, .flow-step-title, .flow-step-detail, .flow-step-number');
  function light(){
    const rgb=Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3).map(c=>c/255)
      .map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
    return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
  }
  return Array.from(labels,el=>{
    const layers=[];for(let p=el;p;p=p.parentElement)layers.unshift(getComputedStyle(p).backgroundColor);
    ctx.fillStyle='white';ctx.fillRect(0,0,1,1);
    for(const color of layers){ctx.fillStyle=color;ctx.fillRect(0,0,1,1);}
    const background=light();ctx.fillStyle=getComputedStyle(el).color;ctx.fillRect(0,0,1,1);
    const foreground=light();
    return {label:el.textContent,part:el.className,color:getComputedStyle(el).color,
      ratio:(Math.max(background,foreground)+.05)/(Math.min(background,foreground)+.05)};
  });
}

async function expectPathContrast(page,path){
  for(const theme of ['dark','light']){
    await page.evaluate(theme=>setTheme(theme),theme);
    const ratios=await path.evaluate(pathContrast);
    expect(ratios.filter(sample=>sample.ratio<4.5),theme+' path labels below 4.5:1 contrast').toEqual([]);
  }
}

async function expectReadableSteps(path){
  const steps=path.locator('ol > li');
  await expect(steps.first()).toBeVisible();
  const title=path.locator('.flow-step-title').first(), detail=path.locator('.flow-step-detail').first();
  expect(await title.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
  expect(await detail.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(13);
  const geometry=await path.evaluate(el=>{
    const list=el.querySelector('ol'),rows=Array.from(list.children,row=>row.getBoundingClientRect());
    const inOrder=rows.every((row,i)=>row.height>0 && (!i||row.top>=rows[i-1].bottom-1));
    const fits=Array.from(list.querySelectorAll('*')).every(node=>node.scrollWidth<=node.clientWidth+1 || !node.clientWidth);
    return {count:rows.length,inOrder,fits,overflows:el.scrollWidth>el.clientWidth+1};
  });
  expect(geometry.count).toBeGreaterThan(1);
  expect(geometry.inOrder,'numbered steps progress down the page').toBe(true);
  expect(geometry.fits,'long names and route details fit their step').toBe(true);
  expect(geometry.overflows).toBe(false);
}

test('related resources separates inbound and outbound paths, preserves step order and opens the right details',async({page})=>{
  await clickSubnet(page,0);
  const panel=page.locator('#detailPanel');
  await panel.getByRole('button',{name:/Related Resources/}).click();
  const directions=panel.locator('.subnet-flow-direction');
  await expect(directions.locator('h4')).toHaveText(['Ingress','Egress']);
  await expect(directions.locator('details[open]')).toHaveCount(0);
  const incoming=directions.first().locator('details').filter({has:page.locator('[data-rel-gw="'+igw+'"]')}).first();
  const outgoing=directions.last().locator('details').first();
  await incoming.locator('summary').press('Enter');
  await expectReadableSteps(incoming);
  await expectPathContrast(page,incoming);
  await outgoing.locator('summary').press('Space');
  await expectReadableSteps(outgoing);
  const rds=incoming.locator('button[data-rel-scroll="RDS Instances"]');
  await expect(rds).toContainText('RDS');
  await rds.press('Enter');
  await expect(panel.locator('.dp-sec-hdr').filter({hasText:'RDS Instances'})).toHaveAttribute('aria-expanded','true');
  await page.setViewportSize({width:430,height:800});
  await panel.locator('#dpSizeUp').click();
  await expectReadableSteps(incoming);
  await expectReadableSteps(outgoing);
  await panel.locator('#dpFullscreen').click();
  await expect(panel).toHaveClass(/fullscreen/);
  await expectReadableSteps(incoming);
  await incoming.locator('button[data-rel-gw="'+igw+'"]').press('Enter');
  await expect(panel.locator('#dpSub')).toContainText(igw);
  await panel.locator('#dpBack').click();
  await expect(panel.locator('#dpTitle')).toContainText(one);
});

test('a path with both a database and an instance opens the chosen resource section',async({page})=>{
  const data=input();
  data.textareas.in_vpcs.Vpcs[0].Tags=[{Key:'Name',Value:'Mixed workloads'}];
  data.textareas.in_ec2={Reservations:[{Instances:[{InstanceId:'i-mixed-example',VpcId:vpc,SubnetId:one,State:{Name:'running'}}]}]};
  await page.locator('#loadProjectInput').setInputFiles(upload(data));
  await expect(page.locator('.vpc-group')).toContainText(/Mixed workloads/i);
  if(process.env.AWS_MAPPER_LIVE_WORKSPACE==='1')await checkProjectLayouts(page,data);
  await clickSubnet(page,0);
  const panel=page.locator('#detailPanel');
  await panel.getByRole('button',{name:/Related Resources/}).click();
  const path=panel.locator('.subnet-flow-direction').first().locator('details').first();
  await path.locator('summary').click();
  const links=path.locator('.flow-resource-link');
  await expect(links).toHaveText(['1 EC2','1 RDS']);
  const label=path.locator('.flow-step-title').first();
  const fontSize=()=>label.evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
  const original=await fontSize();
  await panel.locator('#dpSizeUp').click();
  expect(await fontSize()).toBeGreaterThan(original);
  await panel.locator('#dpSizeDown').click();
  expect(await fontSize()).toBeCloseTo(original,1);
  for(const [name,section] of [['1 RDS','RDS Instances'],['1 EC2','EC2 Instances']]){
    await path.getByRole('button',{name,exact:true}).click();
    await expect(panel.locator('.dp-sec-hdr').filter({hasText:section})).toHaveAttribute('aria-expanded','true');
  }
});

test('the full route editor opens its linked gateway record',async({page})=>{
  await clickSubnet(page,0);
  await page.locator('#detailPanel [data-fw-action="full-editor"][data-rt-id]').first().click();
  const editor=page.locator('#fwFullPanel.open');
  await expect(editor).toBeVisible();
  await editor.locator('.fw-route-target button[data-gwid="'+igw+'"]').click();
  await expect(page.locator('#fwFullPanel')).not.toHaveClass(/open/);
  await expect(page.locator('#detailPanel.open #dpSub')).toContainText(igw);
});

test('toolbar Firewall and the IAM drawer shortcut open their intended dashboards',async({page})=>{
  // Start from a fresh page before loading the IAM-bearing demo.
  await loadDemo(page);
  await page.locator('#tbOverflowBtn').click();await page.locator('[data-tb-click="firewallBtn"]').click();
  await expect(page.locator('#udash')).toHaveAttribute('data-view','firewall');await page.locator('#udashClose').click();
  await page.locator('#statsBar .compliance-chip').filter({hasText:/IAM/}).click();
  await page.locator('#detailPanel .iam-dashboard-link').click();
  await expect(page.locator('#udash')).toHaveAttribute('data-view','iam');
});

test('map unlock, zoom-out and toolbar project picker leave the intended map active',async({page})=>{
  await clickSubnet(page,0);
  await expect(page.locator('#hlLockInd')).toBeVisible();await page.locator('#hlLockInd').click();
  await expect(page.locator('#hlLockInd')).toBeHidden();await expect(page.locator('.map-root')).not.toHaveClass(/hl-active/);
  if(await page.locator('#detailPanel.open').count())await page.locator('#dpClose').click();
  const scale=()=>page.locator('.map-root').evaluate(node=>node.getScreenCTM().a);
  const before=await scale();await page.locator('#zoomOut').click();await expect.poll(scale).toBeLessThan(before);
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#loadProjectBtn').click()]);
  const next=input();next.textareas.in_subnets.Subnets=next.textareas.in_subnets.Subnets.slice(1);
  await chooser.setFiles(upload(next));await expect(page.locator('.subnet-node')).toHaveCount(1);
  if(process.env.AWS_MAPPER_LIVE_WORKSPACE==='1')await checkProjectLayouts(page,next);
  await expect(page.locator('.subnet-node')).toHaveAttribute('data-subnet-id',two);
});
