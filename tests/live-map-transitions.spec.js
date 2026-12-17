const fs=require('node:fs/promises');
const path=require('node:path');
const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');
const {cases}=require('./support/map-topology-truth.cjs');
const {verifyMapConnections}=require('./support/map-connection-checks.cjs');
const {verifyPixels,mapReference}=require('./support/map-image-checks.cjs');
const {verifyEditable}=require('./support/editable-map-truth.cjs');

const alpha='111111111111',bravo='222222222222';
const first=cases[0],west='vpc-west',sub='subnet-west',nat='nat-west';
const westInputs={
  in_vpcs:{Vpcs:[{VpcId:west,OwnerId:bravo,CidrBlock:'10.80.0.0/16'}]},
  in_subnets:{Subnets:[{SubnetId:sub,VpcId:west,OwnerId:bravo,CidrBlock:'10.80.1.0/24',AvailabilityZone:'us-west-2a'}]},
  in_rts:{RouteTables:[{RouteTableId:'rtb-west',VpcId:west,Associations:[{Main:true}],Routes:[
    {State:'active',DestinationCidrBlock:'198.51.100.0/24',NatGatewayId:nat},
    {State:'blackhole',DestinationCidrBlock:'203.0.113.0/24',NatGatewayId:nat}]}]},
  in_nats:{NatGateways:[{NatGatewayId:nat,VpcId:west,SubnetId:sub,State:'available'}]},
  in_ec2:{Reservations:[]}
};
const second={vpcs:[west],subnets:[sub],routes:[[sub,nat]],peerings:[],attachments:[],gateways:[[west,nat]],internet:[]};
const relationship=['pcx-between-accounts','vpc-hub',west];
const names={in_vpcs:'vpcs',in_subnets:'subnets',in_rts:'route-tables',in_nats:'nat-gateways',in_igws:'internet-gateways',
  in_vpces:'vpc-endpoints',in_peer:'vpc-peering',in_tgwatt:'tgw-attachments',in_ec2:'ec2-instances',in_enis:'network-interfaces',in_vols:'volumes'};

async function writeRegion(root,owner,region,inputs){
  const directory=path.join(root,owner,region);
  await fs.mkdir(directory,{recursive:true});
  const manifest=[];
  for(const [id,data] of Object.entries(inputs)){
    const file=names[id]+'.json',count=Object.values(data)[0].length;
    await fs.writeFile(path.join(directory,file),JSON.stringify(data));
    manifest.push({file,status:count?'OK':'EMPTY',count});
  }
  await fs.writeFile(path.join(directory,'_export-log.json'),JSON.stringify(manifest));
}
async function importBoth(page,info){
  const root=info.outputPath('networks'),east=structuredClone(first.project.textareas);
  east.in_peer.VpcPeeringConnections.push({VpcPeeringConnectionId:relationship[0],Status:{Code:'active'},
    RequesterVpcInfo:{VpcId:relationship[1],OwnerId:alpha,Region:'us-east-1'},
    AccepterVpcInfo:{VpcId:west,OwnerId:bravo,Region:'us-west-2'}});
  await writeRegion(root,alpha,'us-east-1',east);
  await writeRegion(root,bravo,'us-west-2',westInputs);
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator((page.archived?'#kitChooseFolder':'#ctaImportFolder')).click()]);
  await picker.setFiles(root);
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(4);
}
function expected(owners){
  const scopes=[...(owners.includes(alpha)?[first.expected]:[]),...(owners.includes(bravo)?[second]:[])];
  const expected=Object.fromEntries(Object.keys(second).map(key=>[key,scopes.flatMap(scope=>scope[key])]));
  if(owners.length===2)expected.peerings.push(relationship);
  const subnets=[...(owners.includes(alpha)?first.project.textareas.in_subnets.Subnets:[]),...(owners.includes(bravo)?westInputs.in_subnets.Subnets:[])];
  return {expected,project:{textareas:{in_ec2:{Reservations:[]},in_subnets:{Subnets:subnets}}}};
}
async function toggle(page,owner){
  const chip=page.locator('#mergeAcctChips .merge-acct-chip').filter({hasText:owner});
  await expect(chip).toHaveCount(1);
  await chip.click();
}
async function downloadBytes(page,selector){
  const [file]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);
  expect(await file.failure()).toBe(null);
  return fs.readFile(await file.path());
}
async function checkGatewayDestination(page,owners){
  const id=owners.includes(bravo)?nat:'nat-private';
  const node=page.locator('#mapSvg [data-map-action="open-gateway"][data-gwid="'+id+'"]');
  await node.dispatchEvent('mouseenter');
  const tip=page.locator('#tooltip');
  const wanted=id===nat?['198.51.100.0/24']:['0.0.0.0/0','192.0.2.0/24'];
  for(const destination of wanted)await expect(tip).toContainText(destination);
  await expect(tip).not.toContainText('203.0.113.0/24');
  await node.dispatchEvent('mouseleave');
}
async function verifyViews(page,owners,order){
  const fixture=expected(owners);
  for(const layout of order)await test.step(owners.join(' + ')+' in '+layout,async()=>{
    await verifyMapConnections(page,fixture,layout);
    if(layout!=='executive')await checkGatewayDestination(page,owners);
    if(!await page.locator('#expVsdx').isVisible())await page.locator('#ebToggle').click();
    const reference=await mapReference(page,'png');
    await verifyPixels(page,reference,(await downloadBytes(page,'#expPng')).toString('base64'));
    await verifyEditable(page,selector=>downloadBytes(page,selector),fixture,layout);
    if(await page.locator('#expVsdx').isVisible())await page.locator('#ebToggle').click();
  });
}
const layouts=['grid','landingzone','executive'];
test.use({reducedMotion:'reduce'});
test('account transitions preserve connections, destinations and editable diagrams in one open project',async({page},info)=>{
  test.setTimeout(90000);
  await importBoth(page,info);
  await verifyViews(page,[alpha,bravo],layouts);
  await toggle(page,bravo);
  await verifyViews(page,[alpha],['executive','landingzone','grid']);
  await page.locator('#mapSvg .subnet-node[data-subnet-id="subnet-private"]').dispatchEvent('click');
  await expect(page.locator('#detailPanel.open #dpSub')).toContainText('subnet-private');
  await toggle(page,bravo);
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(4);
  await toggle(page,alpha);
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  await expect(page.locator('#detailPanel')).not.toHaveClass(/open/);
  await expect(page.locator('#hlLockInd')).toBeHidden();
  await page.locator('#reportsBtn').click();
  await expect(page.locator('#udash.open #rptPreviewContent')).toBeVisible();
  await page.locator('#udashClose').click();
  await verifyViews(page,[bravo],layouts);
  await toggle(page,bravo);
  await expect(page.locator('#mapSvg .map-root .vpc-group,#mapSvg .map-root .exec-card')).toHaveCount(0);
  await expect(page.locator('#mapSvg .map-root [data-gid],#mapSvg .map-root [data-pcx-id]')).toHaveCount(0);
  for(const layout of layouts){
    await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
    await expect(page.locator('#layoutMode')).toHaveValue(layout);
    await expect(page.locator('#mapSvg')).not.toHaveClass(/map-rendering/);
    await expect(page.locator('#mapSvg .vpc-group,#mapSvg .exec-card,#mapSvg [data-gid],#mapSvg [data-pcx-id]')).toHaveCount(0);
    await expect(page.locator('#statsBar [data-type="VPCs"]')).toHaveCount(0);
  }
  await toggle(page,alpha);
  await toggle(page,bravo);
  await verifyViews(page,[alpha,bravo],['landingzone','executive','grid']);
});

async function holdMapFrames(page){
  await page.evaluate(()=>{
    const timer=window.setTimeout.bind(window);
    const schedule=window.requestAnimationFrame.bind(window);
    window.pendingScopeDraws=[];
    window.setTimeout=(callback,delay,...args)=>{
      if(delay!==50)return timer(callback,delay,...args);
      return timer(()=>{
        window.requestAnimationFrame=draw=>window.pendingScopeDraws.push(draw);
        try{callback(...args)}finally{window.requestAnimationFrame=schedule}
      },delay);
    };
    window.releaseScopeDraws=()=>{
      window.setTimeout=timer;
      for(const draw of window.pendingScopeDraws.splice(0))draw(performance.now());
    };
  });
}
test('two queued account redraws keep the latest VPC identities even with older sidebar data',async({page},info)=>{
  await importBoth(page,info);
  await toggle(page,bravo);
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(3);
  await expect(page.locator('#in_vpcs')).not.toHaveValue(/vpc-west/);
  await expect(page.locator('#in_vpcs')).toHaveValue(/vpc-hub/);
  await holdMapFrames(page);
  await toggle(page,bravo);
  await expect.poll(()=>page.evaluate(()=>window.pendingScopeDraws.length)).toBe(1);
  await toggle(page,alpha);
  await expect.poll(()=>page.evaluate(()=>window.pendingScopeDraws.length)).toBe(2);
  await page.evaluate(()=>window.releaseScopeDraws());
  await expect(page.locator('#mapSvg')).not.toHaveClass(/map-rendering/);
  await expect.poll(()=>page.locator('#mapSvg .vpc-group').evaluateAll(nodes=>nodes.map(n=>n.dataset.vpcId))).toEqual([west]);
});

test('changing layout during an account redraw updates the map and sidebar for the same scope',async({page},info)=>{
  await importBoth(page,info);
  await expect(page.locator('#in_vpcs')).toHaveValue(/vpc-hub/);
  await expect(page.locator('#in_vpcs')).toHaveValue(/vpc-west/);
  await holdMapFrames(page);
  await toggle(page,alpha);
  await expect.poll(()=>page.evaluate(()=>window.pendingScopeDraws.length)).toBe(1);
  await page.locator('#zoomLayoutSel [data-layout="executive"]').press('Enter');
  await expect.poll(()=>page.evaluate(()=>window.pendingScopeDraws.length)).toBe(2);
  await page.evaluate(()=>window.releaseScopeDraws());
  await expect(page.locator('#mapSvg .exec-card')).toHaveCount(1);
  await expect(page.locator('#mapSvg .exec-card')).toHaveAttribute('data-vpc-id',west);
  await expect(page.locator('#in_vpcs')).not.toHaveValue(/vpc-hub/);
  await expect(page.locator('#in_vpcs')).toHaveValue(/vpc-west/);
});
