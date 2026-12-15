const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');
const {checkProjectLayouts}=require('./support/live-workspace.cjs');
const {expectControlOutcome}=require('./support/control-outcome-step.cjs');
const {recordVerifiedPlacement,recordVisualComparison}=require('./support/placement-coverage.cjs');

const vpc='vpc-card-demo',subnets=['subnet-card-west-a','subnet-card-west-b'];
const arnSuffix='a123456789abcdef';
const cases=[
  ['public-edge','network','internet-facing','Network load balancer'],
  ['internal-edge-for-payment-services','network','internal','Network load balancer'],
  ['internal-app','application','internal','Application load balancer'],
  ['inspection','gateway','internal','Gateway load balancer'],
  ['untyped',undefined,'internal','Load balancer']
];

function project(){
  const LoadBalancers=cases.map(([name,Type,Scheme])=>({LoadBalancerName:name,Type,Scheme,VpcId:vpc,
    ...(Type?{LoadBalancerArn:'arn:aws:elasticloadbalancing:us-east-1:111111111111:loadbalancer/'+
      ({network:'net',application:'app',gateway:'gwy'})[Type]+'/'+name+'/'+arnSuffix}:{}),
    State:{Code:'active'},DNSName:name+'.example.invalid',AvailabilityZones:subnets.map((SubnetId,i)=>({SubnetId,ZoneName:'us-east-1'+(i?'b':'a')}))}));
  return {_format:'awsmap',textareas:{
    in_vpcs:{Vpcs:[{VpcId:vpc,CidrBlock:'10.85.0.0/16',OwnerId:'111111111111'}]},
    in_subnets:{Subnets:subnets.map((SubnetId,i)=>({SubnetId,VpcId:vpc,CidrBlock:'10.85.'+i+'.0/24',AvailabilityZone:'us-east-1'+(i?'b':'a')}))},
    in_albs:{LoadBalancers}
  }};
}

for(const layout of ['grid','landingzone']){
  test('expanded '+layout+' cards open the exact load balancer in the right drawer',async({page},info)=>{
    await page.setViewportSize({width:1720,height:1000});
    await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
    await page.goto(BASE);
    const input=project(),records=input.textareas.in_albs.LoadBalancers;
    await page.locator('#loadProjectInput').setInputFiles({name:'load-balancers.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(input))});
    await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
    if(process.env.AWS_MAPPER_LIVE_WORKSPACE==='1')await checkProjectLayouts(page,input);
    await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
    await page.locator('#btnExpand').click();
    const subnet=page.locator('#mapSvg .subnet-node[data-subnet-id="'+subnets[1]+'"]');
    await expect(subnet.getByRole('button')).toHaveCount(cases.length);
    const panel=page.locator('#detailPanel');
    for(const [index,[name,,scheme,kind]] of cases.entries()){
      const record=records[index];
      const card=subnet.locator('[data-load-balancer="'+(record.LoadBalancerArn||name)+'"]');
      if(index===4)await card.press('Enter');else await card.click();
      await expect(card).toHaveClass(/\bis-selected\b/);
      await expect(page.locator('.res-node.is-selected')).toHaveCount(1);
      await expect(panel.locator('#dpTitle')).toContainText(name);
      await expect(panel.locator('#dpSub')).toHaveText(kind);
      if(index===4)await expect(panel.locator('#dpBack')).toBeFocused();
      const body=panel.locator('article[aria-label="'+kind+' details"]');
      await expect(body.getByText(record.DNSName,{exact:true})).toBeVisible();
      await expect(body.getByRole('button',{name:'Copy DNS name',exact:true})).toHaveAttribute('data-copy',record.DNSName);
      await expect(body.locator('dt').filter({hasText:/^Scheme$/}).locator('+ dd')).toHaveText(scheme);
      if(record.LoadBalancerArn)await expect(body.locator('[data-copy="'+record.LoadBalancerArn+'"]')).toHaveCount(1);
      await expect(page.locator('#spotlightCard')).toHaveCount(0);
      await panel.locator('#dpBack').click();
      await expect(panel.locator('#dpSub button.copyable')).toHaveAttribute('data-copy',subnets[1]);
      await panel.locator('#dpClose').click();
      await page.locator('#zoomFit').click();
      const upper=page.locator('[data-subnet-id="'+subnets[0]+'"] [data-load-balancer="'+(record.LoadBalancerArn||name)+'"]');
      await upper.press('Enter');
      await expect(upper).toHaveClass(/\bis-selected\b/);
      await expect(card).not.toHaveClass(/\bis-selected\b/);
      await expect(panel.locator('#dpBack')).toBeFocused();
      await expect(panel.locator('#dpTitle')).toContainText(name);
      await panel.locator('#dpBack').press('Enter');
      await expect(panel.locator('#dpSub button.copyable')).toHaveAttribute('data-copy',subnets[0]);
      await recordVerifiedPlacement(info,layout,['NLB','NLB','ALB','GWLB','LB'][index]);
      await panel.locator('#dpClose').click();
    }
  });
}

test('load balancer drawer keeps complete copyable addresses and pairs each zone with its subnet',async({page,context})=>{
  await page.setViewportSize({width:1720,height:930});
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:new URL(BASE).origin});
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const data=project(),lb=data.textareas.in_albs.LoadBalancers[1];
  lb.SecurityGroups=['sg-00000000000000001','sg-00000000000000002'];
  data.textareas.in_tgs={TargetGroups:[{TargetGroupName:'billing-listener',TargetGroupArn:'arn:aws:elasticloadbalancing:us-east-1:111111111111:targetgroup/billing-listener/example',
    LoadBalancerArns:[lb.LoadBalancerArn],Protocol:'TCP',Port:443,VpcId:vpc}]};
  await page.locator('#loadProjectInput').setInputFiles({name:'drawer.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  if(process.env.AWS_MAPPER_LIVE_WORKSPACE==='1')await checkProjectLayouts(page,data);
  await page.locator('#btnExpand').click();
  const card=page.locator('[data-subnet-id="'+subnets[1]+'"] [data-load-balancer="'+lb.LoadBalancerArn+'"]');
  await card.click();
  const panel=page.locator('#detailPanel'),body=panel.locator('.lb-record');
  await expect(body.locator('.lb-zones tbody tr').nth(1)).toContainText(subnets[1]);
  await expect(body.locator('.lb-targets li')).toHaveText('billing-listenerTCP 443');
  await expect(body.locator('.lb-groups li')).toHaveCount(2);
  for(const [label,value] of [['DNS name',lb.DNSName],['ARN',lb.LoadBalancerArn]]){
    await body.getByRole('button',{name:'Copy '+label,exact:true}).press('Enter');
    await expectControlOutcome('detailPanel/copy:'+(label==='ARN'?'arn':'dns'),'Copy puts the complete '+label+' from this load balancer on the clipboard',async()=>{
      await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toBe(value);
    });
    await expect(body.locator('.lb-identifier code').filter({hasText:value})).toHaveText(value);
  }
  await page.mouse.move(0,0);
  await body.locator('.lb-copy').last().evaluate(button=>button.blur());
  if(process.platform==='win32'){
    await expect(panel).toHaveScreenshot('network-load-balancer.png',{animations:'disabled',maxDiffPixelRatio:0.005});
    await recordVisualComparison(test.info(),'drawer/load-balancer');
  }
  await page.setViewportSize({width:430,height:850});
  await panel.locator('#dpSizeUp').click();
  for(const mode of ['drawer','fullscreen']){
    if(mode==='fullscreen')await panel.locator('#dpFullscreen').click();
    await expect.poll(()=>body.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    const field=body.locator('.lb-identifier').last(),code=await field.locator('code').boundingBox(),section=await field.boundingBox();
    expect(code.width).toBeGreaterThan(section.width*.9);
  }
});
