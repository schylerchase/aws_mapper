const {test,expect}=require('./support/browser-test');
const {openSample}=require('./map-workflow-fixture.cjs');
const {cases}=require('./support/map-topology-truth.cjs');

test.use({viewport:{width:1800,height:1040},reducedMotion:'reduce'});
const key=(layout,action)=>'map/'+layout+'/action:'+action;
const symbol=(page,action)=>page.locator('#mapSvg [data-map-action="'+action+'"]');
function inventory(){
  const project=structuredClone(cases[0].project);
  Object.assign(project.textareas,{
    in_r53:{HostedZones:[{Id:'ZBLUE',Name:'blue.example.',Config:{PrivateZone:true},VPCs:[{VPCId:'vpc-spoke'}],ResourceRecordSetCount:2}]},
    in_r53records:{ResourceRecordSets:[
      {HostedZoneId:'ZBLUE',Name:'db.blue.example.',Type:'A',ResourceRecords:[{Value:'192.0.2.10'}]},
      {HostedZoneId:'ZBLUE',Name:'app.blue.example.',Type:'CNAME',ResourceRecords:[{Value:'app.example.invalid.'}]}
    ]},
    in_s3:{Buckets:[{Name:'blue-bucket'},{Name:'green-bucket'}]},
    in_cf:{DistributionList:{Items:['blue','green'].map(c=>({Id:c.toUpperCase(),DomainName:c+'.example.invalid',Origins:{Items:[]}}))}}
  });
  return project;
}
async function mount(page,layout){
  await openSample(page,inventory());
  if(await page.locator('#sidebarToggle').getAttribute('aria-expanded')==='true')await page.locator('#sidebarToggle').click();
  await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
  await expect(page.locator('#mapSvg '+({grid:'.struct-group',landingzone:'.lz-overlay',executive:'.exec-cards'}[layout]))).toBeAttached();
  await expect(page.locator('#mapSvg')).not.toHaveClass(/map-moving|map-rendering/);
}

// Stroke hit areas may have a bounding-box center far from the line. Click a
// real screen pixel where Chromium's own hit test resolves to this action.
async function clickSymbol(page,locator){
  await expect(page.locator('#mapSvg')).not.toHaveClass(/map-moving|map-rendering/);
  const point=await locator.evaluate(node=>{
    const matches=(x,y)=>document.elementFromPoint(x,y)?.closest('[data-map-action]')===node;
    if(node.localName==='path'){
      for(let i=1;i<80;i++){
        const p=node.getPointAtLength(node.getTotalLength()*i/80).matrixTransform(node.getScreenCTM());
        if(matches(p.x,p.y))return [p.x,p.y];
      }
    }
    const b=node.getBoundingClientRect();
    for(const y of [.5,.25,.75,.1,.9])for(const x of [.5,.25,.75,.1,.9]){
      const px=b.x+b.width*x,py=b.y+b.height*y;
      if(matches(px,py))return [px,py];
    }
    return null;
  });
  expect(point,'The action needs an actual clickable screen position').not.toBeNull();
  await page.mouse.click(...point);
}
async function closeDrawer(page){
  await page.locator('#dpClose').click();
  await expect(page.locator('#detailPanel')).toBeHidden();
}
async function checkList(page,control,wanted){
  await clickSymbol(page,control);
  const rows=page.locator('#detailPanel.open #rlItems > .rl-row');
  await expect(rows).toHaveCount(wanted.length);
  for(const label of wanted)await expect(rows.filter({hasText:label})).toHaveCount(1);
  await closeDrawer(page);
}
async function checkGateway(page,control,id){
  await clickSymbol(page,control);
  await expect(page.locator('#detailPanel.open #dpSub [data-copy]')).toHaveAttribute('data-copy',id);
  await closeDrawer(page);
}
async function unlock(page){
  const button=page.locator('#hlLockInd');if(await button.isVisible())await button.click();
}
function idsOn(locator,attribute){
  return locator.evaluateAll((nodes,key)=>nodes.map(n=>n.getAttribute(key)).sort(),attribute);
}
for(const layout of ['grid','landingzone']){
  test(layout+' named infrastructure symbols open the exact resource or inventory',async({page})=>{
    await mount(page,layout);
    await test.step(key(layout,'open-subnet'),async()=>{
      await clickSymbol(page,symbol(page,'open-subnet').and(page.locator('[data-subnet-id="subnet-private"]')));
      await expect(page.locator('#dpSub [data-copy]')).toHaveAttribute('data-copy','subnet-private');
      await closeDrawer(page);
    });
    await unlock(page);
    await test.step(key(layout,'open-gateway'),()=>checkGateway(page,symbol(page,'open-gateway').and(page.locator('[data-gwid="igw-border"]')),'igw-border'));
    await unlock(page);
    await test.step(key(layout,'open-peering'),()=>checkGateway(page,symbol(page,'open-peering'),'pcx-good'));
    await unlock(page);
    await test.step(key(layout,'open-endpoints'),()=>checkList(page,symbol(page,'open-endpoints'),['vpce-app']));
    await test.step(key(layout,'open-zones'),()=>checkList(page,symbol(page,'open-zones'),['blue.example.']));
    await test.step(key(layout,'open-records'),()=>checkList(page,symbol(page,'open-records'),['db.blue.example.','app.blue.example.']));
    await test.step(key(layout,'toggle-records'),async()=>{
      const zone=symbol(page,'open-records');
      await expect(zone).not.toContainText('192.0.2.10');
      await clickSymbol(page,symbol(page,'toggle-records'));
      await expect(zone).toContainText('192.0.2.10');await expect(zone).toContainText('app.example.invalid');
      await clickSymbol(page,symbol(page,'toggle-records'));
      await expect(zone).not.toContainText('192.0.2.10');
    });
    await test.step(key(layout,'open-buckets'),()=>checkList(page,symbol(page,'open-buckets').filter({hasText:'green-bucket'}),['green-bucket']));
    await test.step(key(layout,'open-distributions'),()=>checkList(page,symbol(page,'open-distributions').filter({hasText:'green.example.invalid'}),['green.example.invalid']));
  });
}

test('Grid route branches and gateway trunks highlight only the referenced physical route',async({page})=>{
  await mount(page,'grid');
  await test.step(key('grid','select-subnet-route'),async()=>{
    await clickSymbol(page,symbol(page,'select-subnet-route').and(page.locator('[data-route-source="subnet-private"]')).first());
    await expect(page.locator('#hlLockInd')).toBeVisible();
    expect(await idsOn(page.locator('.gw-node.gw-hl'),'data-gwid')).toEqual(['nat-private']);
    await expect(page.locator('.highlight-overlay path')).not.toHaveCount(0);
  });
  await unlock(page);
  await test.step(key('grid','select-gateway-route'),async()=>{
    await clickSymbol(page,symbol(page,'select-gateway-route').and(page.locator('[data-route-target="tgw-backup"]')).first());
    await expect(page.locator('#hlLockInd')).toBeVisible();
    expect(await idsOn(page.locator('.gw-node.gw-hl'),'data-gwid')).toEqual(['tgw-backup']);
    const route=await page.locator('.route-line[data-sid="subnet-app"][data-gid="tgw-backup"]').getAttribute('d');
    expect(await idsOn(page.locator('.highlight-overlay path'),'d')).toContain(route);
  });
});

test('Hub-Spoke Internet, VPC, and route highlights use the selected VPC connections',async({page})=>{
  await mount(page,'landingzone');
  for(const [action,origin] of [['select-vpc','vpc-hub'],['select-route-vpc','vpc-spoke']]){
    await test.step(key('landingzone',action),async()=>{
      const control=action==='select-vpc'?page.locator('.vpc-group[data-vpc-id="'+origin+'"]').locator('[data-map-action="select-vpc"]'):
        symbol(page,action).and(page.locator('[data-source-vpc="'+origin+'"]')).first();
      await clickSymbol(page,control);
      await expect(page.locator('#hlLockInd')).toBeVisible();
      expect(await idsOn(page.locator('.lz-tgw-node.lz-hl'),'data-gwid')).toEqual(origin==='vpc-hub'?['tgw-transit']:['tgw-backup','tgw-transit']);
      const actual=await idsOn(page.locator('.lz-overlay path'),'d');
      for(const d of await idsOn(page.locator('.summary-transit[data-vid="'+origin+'"]'),'d'))expect(actual).toContain(d);
    });
    await unlock(page);
  }
  await test.step(key('landingzone','select-internet'),async()=>{
    await clickSymbol(page,symbol(page,'select-internet'));
    await expect(page.locator('#hlLockInd')).toBeVisible();
    expect(await idsOn(page.locator('.lz-gw-node.lz-hl'),'data-gwid')).toEqual(['igw-border']);
    expect(await idsOn(page.locator('.lz-overlay path'),'d')).toEqual(await idsOn(page.locator('[data-net-vert]'),'d'));
  });
});
for(const layout of ['landingzone','executive']){
  test(layout+' transit gateway symbol opens the specific attachment record',async({page})=>{
    await mount(page,layout);
    await test.step(key(layout,'open-tgw'),async()=>{
      await clickSymbol(page,symbol(page,'open-tgw').and(page.locator('[data-gwid="tgw-backup"]')));
      await expect(page.locator('#dpSub [data-copy]')).toHaveAttribute('data-copy','tgw-backup');
      await expect(page.locator('#detailPanel.open .network-record')).toContainText('vpc-spoke');
    });
    if(layout==='executive'){
      await closeDrawer(page);
      await test.step(key(layout,'open-vpcs'),()=>checkList(page,symbol(page,'open-vpcs').and(page.locator('[data-vpc-id="vpc-spoke"]')),['vpc-spoke']));
    }
  });
}
