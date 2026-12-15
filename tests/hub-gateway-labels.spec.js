const {test,expect}=require('./support/browser-test');
const {BASE,loadDemo}=require('./helpers');

function gatewayGeometry(svg){
  const box=el=>{const b=el.getBoundingClientRect();return {x:b.x,y:b.y,right:b.right,bottom:b.bottom};};
  const zoom=svg.querySelector('.map-root').getScreenCTM().a;
  const nodes=[...svg.querySelectorAll('.lz-gw-node')].map(g=>({
    id:g.dataset.gwid,vpc:g.dataset.vpc,circle:box(g.querySelector('circle')),caption:box(g.querySelector('.gw-label-bg'))
  }));
  const vpcs=new Map([...svg.querySelectorAll('.vpc-group')].map(g=>[g.dataset.vpcId,box(g.querySelector('rect'))]));
  const issues=[];
  for(const node of nodes){
    const vpc=vpcs.get(node.vpc);
    if(!vpc||node.circle.y<vpc.y-1||node.caption.bottom>vpc.bottom+1)issues.push(node.id+' extends past its VPC');
    for(const next of nodes){
      if(node===next)continue;
      for(const mark of [next.circle,next.caption]){
        if(node.caption.x<mark.right && mark.x<node.caption.right && node.caption.y<mark.bottom &&
          (mark.y-node.caption.bottom)/zoom<4)issues.push(node.id+' caption against '+next.id);
      }
    }
  }
  return {count:nodes.length,issues:[...new Set(issues)]};
}

async function checkClearance(page){
  await expect(page.locator('#mapSvg .lz-gw-node').first()).toBeAttached();
  const result=await page.locator('#mapSvg').evaluate(gatewayGeometry);
  expect(result.count).toBeGreaterThan(2);
  expect(result.issues).toEqual([]);
}

test('Hub-Spoke demo gateway captions clear adjacent symbols at normal and enlarged text sizes',async({page})=>{
  await loadDemo(page);
  await page.locator('#zoomLayoutSel [data-layout="landingzone"]').click();
  await checkClearance(page);
  for(let i=0;i<10;i++)await page.keyboard.press('Control+=');
  await expect(page.locator('#gTxtVal')).toHaveText('250%');
  await expect(page.locator('#hubVpcName')).toBeHidden();
  await checkClearance(page);
  await page.locator('#zoomIn').click();
  await expect(page.locator('#mapSvg')).not.toHaveClass(/map-moving|map-rendering/);
  await checkClearance(page);
});

test('a small hub and spoke with tall gateway stacks keep every caption and connection in its own lane',async({page})=>{
  const vpcs=['hub','spoke'].map((name,i)=>({VpcId:'vpc-label-'+name,CidrBlock:'10.'+i+'.0.0/16',Tags:[{Key:'Name',Value:name}]}));
  const gateways=vpcs.flatMap(v=>Array.from({length:6},(_,i)=>({VpcId:v.VpcId,State:'available',SubnetId:'sub-'+v.VpcId,
    NatGatewayId:'nat-'+v.VpcId+'-'+i,Tags:[{Key:'Name',Value:'Network-'+v.VpcId+'-nat-'+i}]})));
  const data={_format:'awsmap',layout:'landingzone',textareas:{in_vpcs:{Vpcs:vpcs},
    in_subnets:{Subnets:vpcs.map((v,i)=>({VpcId:v.VpcId,SubnetId:'sub-'+v.VpcId,CidrBlock:'10.'+i+'.0.0/24'}))},
    in_nats:{NatGateways:gateways}}};
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'gateway-stack.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  await expect(page.locator('#mapSvg .lz-gw-node')).toHaveCount(gateways.length);
  await expect(page.locator('#zoomLayoutSel [data-layout="landingzone"]')).toHaveAttribute('aria-pressed','true');
  await checkClearance(page);
  await page.locator('#zoomFit').click();
  const node=page.locator('.lz-gw-node').last();
  await expect.poll(async()=>{
    const plate=await node.locator('.gw-label-bg').boundingBox();
    const rail=await page.locator('.zoom-controls').boundingBox();
    return plate.x+plate.width<=rail.x;
  }).toBe(true);
  await node.locator('circle').click();
  await expect(page.locator('#dpSub')).toContainText(gateways.at(-1).NatGatewayId);
});
