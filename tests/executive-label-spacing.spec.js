const {test,expect}=require('./support/browser-test');
const {loadDemo,BASE}=require('./helpers');

function inspectLabels(svg){
  const failures=[];
  const bounds=el=>el.getBoundingClientRect(), tolerance=0.5;
  const overlaps=(a,b)=> Math.min(a.right,b.right)-Math.max(a.left,b.left)>tolerance &&
    Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>tolerance;
  function checkInside(name,inner,outer){
    const excess=[outer.left-inner.left,outer.top-inner.top,inner.right-outer.right,inner.bottom-outer.bottom];
    if(excess.some(n=>n>tolerance))failures.push(name+' overflow (left/top/right/bottom) '+excess.join('/'));
  }
  const texts=[...svg.querySelectorAll('.map-root text')];
  const boxes=texts.map(bounds);
  texts.forEach((el,i)=>{
    for(let j=i+1;j<texts.length;j++)if(overlaps(boxes[i],boxes[j]))
      failures.push(el.textContent+' overlaps '+texts[j].textContent);
    const owner=el.closest('.exec-card,[data-map-action^="header-"],[data-map-action="vpc-total"],[data-map-action="findings"]');
    const bar=el.parentElement.querySelector(':scope > rect[fill-opacity]');
    if(bar && overlaps(boxes[i],bounds(bar)))failures.push(el.textContent+' overlaps its resource bar');
    const frame=owner?.querySelector(':scope > rect');
    if(!frame)return;
    checkInside(el.textContent,boxes[i],bounds(frame));
    if(owner.dataset.mapAction==='vpc-total'){
      const card=owner.closest('.exec-card').querySelector(':scope > rect');
      checkInside(el.textContent+' badge',bounds(frame),bounds(card));
    }
  });
  return failures;
}

async function checkScale(page,steps,expected){
  for(let i=0;i<steps;i++)await page.keyboard.press('Control+=');
  await expect(page.locator('#gTxtVal')).toHaveText(expected);
  await expect.poll(()=>page.locator('#mapSvg').evaluate(inspectLabels)).toEqual([]);
}

// Covers: src/modules/executive-layout.js src/app-core.js
test('Executive keeps dense card labels and totals separate throughout text resizing',async({page})=>{
  test.setTimeout(90000);
  await loadDemo(page);
  await page.getByRole('button',{name:'Executive',exact:true}).click();
  await expect(page.locator('.exec-card')).toHaveCount(12);
  await expect(page.locator('.exec-card [data-map-action="vpc-total"]')).toHaveCount(12);
  await expect(page.locator('#mapSvg')).not.toHaveClass(/map-rendering|map-moving/);
  const transform=()=>page.locator('.map-root').getAttribute('transform');
  const camera=await transform();
  await checkScale(page,0,'100%');
  await checkScale(page,3,'145%');
  await checkScale(page,7,'250%');
  expect(await transform()).toBe(camera);
  await page.getByRole('button',{name:'Zoom to fit',exact:true}).click();
  await expect(page.locator('#mapSvg')).not.toHaveClass(/map-rendering|map-moving/);
  await expect.poll(()=>page.locator('#mapSvg').evaluate(inspectLabels)).toEqual([]);
  const card=page.locator('.exec-card[data-vpc-id="vpc-production"]');
  const chip=card.locator('[data-map-action=vpc-gateways]');
  const count=Number((await chip.locator('text').textContent()).match(/\d+/)[0]);
  await chip.click();await expect(page.locator('#rlItems > .rl-row:visible')).toHaveCount(count);
});

test('Executive preserves long names and a regional header in sparse inventory',async({page})=>{
  const name='Applications & Research / '+'WideWW-Narrowiii-'.repeat(6);
  const project={_format:'awsmap',textareas:{
    in_vpcs:{Vpcs:[{VpcId:'vpc-exec-spacing',OwnerId:'111111111111',CidrBlock:'10.0.0.0/16',Tags:[{Key:'Name',Value:name}]}]},
    in_subnets:{Subnets:[{VpcId:'vpc-exec-spacing',SubnetId:'subnet-exec-spacing',AvailabilityZone:'us-east-1-nyc-1a',CidrBlock:'10.0.0.0/24'}]}
  }};
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'long-vpc.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await page.getByRole('button',{name:'Executive',exact:true}).click();
  const nameLabel=page.locator('.exec-vpc-label');
  await expect(nameLabel).toHaveText(name);
  await checkScale(page,10,'250%');
  await expect(nameLabel).toHaveText(name);
  await expect(page.locator('.exec-region-label')).toHaveText('us-east-1-nyc-1');
});
