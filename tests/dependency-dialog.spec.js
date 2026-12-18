const {test,expect}=require('./support/browser-test');
const {sample,openSample,vpc,subnet}=require('./map-workflow-fixture.cjs');
const {scopedProject,loadPlacementProject,subnets,ids}=require('./support/map-placement-truth.cjs');
const {recordVisualComparison}=require('./support/placement-coverage.cjs');
const {dialogReference}=require('./rc/dependency-screenshot.cjs');
const {desktopReference}=require('./rc/desktop-reference.cjs');

test.use({viewport:{width:1520,height:900},colorScheme:'dark',reducedMotion:'reduce'});

const db='reporting-db', first='sg-map-fixture';
const {placementProject}=require('./support/map-placement-truth.cjs');

async function verifyPaintedRing(page,source) {
  const ring=page.locator('.dep-selection-outline');
  await expect(ring).toBeVisible();
  await expect.poll(async()=>{
    const box=await source.locator(':scope > rect').first().evaluate(el=>el.getBoundingClientRect().toJSON()),outline=await ring.boundingBox();
    return box && outline && Math.abs(box.x-3-outline.x)<1 && Math.abs(box.y-3-outline.y)<1 &&
      Math.abs(box.width+6-outline.width)<1 && Math.abs(box.height+6-outline.height)<1;
  },{message:'The painted outline encloses the selected card'}).toBe(true);
  const box=await ring.boundingBox(), color=await ring.evaluate(el=>getComputedStyle(el).borderTopColor.match(/\d+/g).map(Number));
  const pixels=await page.screenshot({clip:{x:Math.round(box.x+box.width/2)-4,y:Math.ceil(box.y)+1,width:8,height:1}});
  const matching=await page.evaluate(async({png,color})=>{
    const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(png),ch=>ch.charCodeAt(0))],{type:'image/png'}));
    const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
    const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);
    const raw=ctx.getImageData(0,0,bitmap.width,1).data;
    return Array.from({length:bitmap.width},(_,i)=>color.every((v,c)=>Math.abs(v-raw[4*i+c])<8)).filter(Boolean).length;
  },{png:pixels.toString('base64'),color});
  expect(matching,'screenshot pixels show the selection outline on the card').toBeGreaterThanOrEqual(6);
  return box;
}

async function waitForMapPosition(page) {
  await expect(page.locator('#mapSvg')).not.toHaveClass(/map-moving|map-rendering/);
  await page.locator('.map-root').evaluate(root=>new Promise(resolve=>{
    let last=null,stable=0;
    function tick(){
      const now=root.getAttribute('transform');
      stable=last===now?stable+1:0;last=now;
      if(stable>=8)resolve();else requestAnimationFrame(tick);
    }
    tick();
  }));
}

async function verifyCardFocus(page,source){
  await expect(source).toBeFocused();
  await expect(source).toHaveCSS('outline-style','none');
  const card=source.locator(':scope > rect').first();
  const cyan=await page.locator('.dep-selection-outline').evaluate(el=>getComputedStyle(el).borderTopColor);
  await expect(card).toHaveCSS('stroke',cyan);
  await expect(card).toHaveCSS('stroke-width','2.5px');
  await expect(card).toHaveCSS('vector-effect','non-scaling-stroke');
}

async function verifyHighlightInputs(page,source,clip,info){
  const reference=page.archived?desktopReference('dependency-map-highlight',info):'dependency-map-highlight.png';
  const compare=()=>expect(page).toHaveScreenshot(reference,{clip,maxDiffPixels:85,animations:'disabled'});
  await compare();
  await page.mouse.move(0,0);
  await page.keyboard.press('Tab');
  await expect(source).not.toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await verifyCardFocus(page,source);
  await verifyPaintedRing(page,source);
  await compare();
}

async function verifyEastDependency(panel){
  const row=panel.getByRole('listitem');
  await expect(row).toHaveCount(1);
  await expect(row.locator('.dep-relation')).toHaveText('Secured by');
  await expect(row.locator('.dep-target')).toHaveText('East application access');
  await expect(row.locator('.dep-id')).toHaveText(first);
}

// Covers: src/styles/main.css tests/rc/dependency-screenshot.cjs tests/rc/desktop-reference.json
test('highlight shows the security group beside the exact selected database placement',async({page},info)=>{
  const project=scopedProject();
  for(const [index,account] of project.accounts.entries()){
    account.textareas.in_rds.DBInstances[0].VpcSecurityGroups=[{VpcSecurityGroupId:first}];
    account.textareas.in_sgs={SecurityGroups:[{GroupId:first,OwnerId:account.id,VpcId:account.textareas.in_vpcs.Vpcs[0].VpcId,
      GroupName:index?'West application access':'East application access',IpPermissions:[],IpPermissionsEgress:[]}]};
  }
  await loadPlacementProject(page,'grid',project);
  const source=page.locator('.subnet-node[data-subnet-id="'+subnets[1]+'"] .res-node[data-id="'+ids.db+'"]');
  await source.click();
  await page.locator('#spotlightCard').getByRole('button',{name:'Dependencies'}).click();
  const dialog=page.getByRole('dialog',{name:'Dependencies',exact:true});
  await expect(dialog.locator('#depResource')).toContainText(ids.db);
  await verifyEastDependency(dialog);
  await expect(dialog).not.toContainText('West application access');
  await expect(dialog).toContainText(first);
  await expect(dialog.locator('.dep-presence')).toHaveText('Shown beside selected resource');
  if(process.platform==='win32'){
    const reference=await dialogReference(page,dialog,info);
    await expect(dialog).toHaveScreenshot(reference,{maxDiffPixels:40,animations:'disabled'});
    await recordVisualComparison(info,'dialog/dependencies');
  }
  await dialog.getByRole('button',{name:'Highlight on map'}).click();
  const annotation=page.getByRole('complementary',{name:'Highlighted dependencies'});
  await expect(annotation).toBeVisible();await expect(annotation).toContainText('Secured by');
  await expect(annotation).toHaveAttribute('data-source',ids.db);
  await verifyEastDependency(annotation);
  await expect(annotation).not.toContainText('West application access');
  await expect(page.locator('.dep-related-node')).toHaveCount(0);
  await expect(page.locator('.res-node[data-id="'+ids.db+'"].blast-glow-hard')).toHaveCount(1);
  await waitForMapPosition(page);
  await expect(source).toHaveClass(/\bblast-glow-hard\b/);
  await verifyCardFocus(page,source);
  const ring=await verifyPaintedRing(page,source);
  const note=await annotation.boundingBox();
  expect(note.x+note.width<=ring.x || note.x>=ring.x+ring.width || note.y>=ring.y+ring.height || note.y+note.height<=ring.y).toBe(true);
  await expect(annotation.locator('.dep-target')).toBeInViewport({ratio:1});
  if(process.platform==='win32'){
    const x=Math.floor(Math.min(note.x,ring.x))-4,y=Math.floor(Math.min(note.y,ring.y))-4;
    const clip={x,y,width:Math.ceil(Math.max(note.x+note.width,ring.x+ring.width))-x+4,height:Math.ceil(Math.max(note.y+note.height,ring.y+ring.height))-y+4};
    await verifyHighlightInputs(page,source,clip,info);
    await recordVisualComparison(info,'map/dependency-highlight');
  }
  await page.evaluate(()=>window.setTheme('light'));
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await verifyCardFocus(page,source);
  await verifyPaintedRing(page,source);
  await annotation.getByRole('button',{name:'Clear dependency highlights'}).click();
  await expect(annotation).toHaveCount(0);await expect(page.locator('.dep-selection-outline,.blast-glow-hard')).toHaveCount(0);
  await expect(source).toBeFocused();
});

test('a drawable dependency has a visible contrasting stroke on its actual resource card',async({page})=>{
  const project=placementProject(),inputs=project.textareas,volume=inputs.in_vols.Volumes.find(v=>v.VolumeId===ids.volume);
  // A multi-attach volume has its own card through the ENI of the other instance.
  volume.VolumeType='io2';volume.MultiAttachEnabled=true;volume.Attachments.push({InstanceId:ids.instance});
  inputs.in_ec2.Reservations[0].Instances[0].BlockDeviceMappings=[{DeviceName:'/dev/sdf',Ebs:{VolumeId:ids.volume}}];
  await loadPlacementProject(page,'grid',project);
  const target=page.locator('.res-node[data-id="'+ids.volume+'"]');
  const shape=target.locator(':scope > rect').first(),before=await shape.evaluate(el=>getComputedStyle(el).stroke);
  await page.locator('.res-node[data-id="'+ids.instance+'"]').click();
  await page.locator('#spotlightCard').getByRole('button',{name:'Dependencies'}).click();
  const dialog=page.getByRole('dialog',{name:'Dependencies',exact:true});
  await expect(dialog.locator('li').filter({hasText:ids.volume})).toContainText('Drawn on map');
  await dialog.getByRole('button',{name:'Highlight on map'}).click();
  await expect(target).toHaveClass(/dep-related-node/);
  await expect(shape).toHaveCSS('stroke-width','3px');
  expect(await shape.evaluate(el=>getComputedStyle(el).stroke)).not.toBe(before);
  await page.keyboard.press('b');
  await expect(target).not.toHaveClass(/dep-related-node/);await expect(shape).toHaveCSS('stroke',before);
});

async function openDatabaseDependencies(page,groups){
  const project=sample();
  project.textareas.in_sgs.SecurityGroups[0].OwnerId='111111111111';
  project.textareas.in_rds={DBInstances:[{DBInstanceIdentifier:db,DBInstanceArn:'arn:aws:rds:us-east-1:111111111111:db:'+db,DBInstanceClass:'db.t3.small',Engine:'postgres',
    DBInstanceStatus:'available',VpcSecurityGroups:groups.map(VpcSecurityGroupId=>({VpcSecurityGroupId})),
    DBSubnetGroup:{VpcId:vpc,Subnets:[{SubnetIdentifier:subnet}]}}]};
  await openSample(page,project);
  await page.locator('#btnExpand').click();
  const resource=page.locator('.res-node[data-id="'+db+'"]');
  await resource.dispatchEvent('click');
  await page.locator('#spotlightCard').getByRole('button',{name:'Dependencies'}).click();
  return {dialog:page.getByRole('dialog',{name:'Dependencies',exact:true}),resource};
}

test('one database relationship fits in a compact Dependencies dialog',async({page})=>{
  await page.setViewportSize({width:2068,height:893});
  const {dialog,resource}=await openDatabaseDependencies(page,[first]);
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleDescription(db);
  const row=dialog.getByRole('listitem');
  await expect(row).toHaveCount(1);
  await expect(row.locator('.dep-relation')).toHaveText('Secured by');
  await expect(row.locator('.dep-target')).toHaveText('example-group');
  await expect(row.locator('.dep-id')).toHaveText(first);
  await expect(row.locator('.dep-presence')).toHaveText('Shown beside selected resource');
  const bounds=await dialog.boundingBox();
  expect(bounds.width).toBeLessThan(620);
  expect(bounds.height).toBeLessThan(230);
  await expect(dialog.getByRole('button',{name:'Close dependencies'})).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button',{name:'Highlight on map'})).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(resource).toBeFocused();
  await resource.press('Enter');
  await page.locator('#spotlightCard').getByRole('button',{name:'Dependencies'}).click();
  await dialog.getByRole('button',{name:'Close dependencies'}).click();
  await expect(dialog).toBeHidden();await expect(resource).toBeFocused();
});

test('long dependency lists scroll within the dialog while the action stays reachable',async({page})=>{
  const groups=Array.from({length:32},(_,i)=>'sg-example-'+String(i).padStart(12,'0'));
  const {dialog,resource}=await openDatabaseDependencies(page,groups);
  await page.setViewportSize({width:430,height:680});
  await expect(dialog.getByRole('listitem')).toHaveCount(groups.length);
  const box=await dialog.boundingBox();
  expect(box.width).toBeLessThanOrEqual(398);
  expect(box.y+box.height).toBeLessThan(680);
  expect(await dialog.locator('#depBody').evaluate(el=>el.scrollHeight>el.clientHeight && el.scrollWidth===el.clientWidth)).toBe(true);
  await dialog.getByRole('listitem').last().scrollIntoViewIfNeeded();
  await expect(dialog.getByText(groups.at(-1))).toBeInViewport();
  await dialog.getByRole('button',{name:'Highlight on map'}).click();
  await expect(dialog).toBeHidden();
  await expect(resource).toHaveClass(/blast-glow-hard/);
});
