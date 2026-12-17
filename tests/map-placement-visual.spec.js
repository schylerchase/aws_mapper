const {recordVisualComparison}=require('./support/placement-coverage.cjs');
const {test,expect}=require('./support/browser-test');
const {ids,subnets,loadPlacementProject}=require('./support/map-placement-truth.cjs');

test.afterEach(async({page},info)=>{
  if(info.status===info.expectedStatus)return;
  const screenshot=info.outputPath('selection-screen.png');
  await page.screenshot({path:screenshot});
  await info.attach('selection screen',{path:screenshot,contentType:'image/png'});
});

test.use({viewport:{width:1520,height:900},reducedMotion:'reduce',locale:'en-US',timezoneId:'America/New_York'});

function bounds(locator){
  return locator.boundingBox().then(rect=>{
    expect(rect).not.toBeNull();
    return {left:rect.x,top:rect.y,right:rect.x+rect.width,bottom:rect.y+rect.height,
      x:rect.x+rect.width/2,y:rect.y+rect.height/2};
  });
}

function within(inner,outer){
  return inner.left>=outer.left-1 && inner.right<=outer.right+1 &&
    inner.top>=outer.top-1 && inner.bottom<=outer.bottom+1;
}

async function ringFollowsCard(page,selected,other){
  const ring=page.locator('.spotlight-ring');
  await expect(ring).toHaveCount(1);
  await expect.poll(async()=>{
    const [actual,lower,upper]=await Promise.all([bounds(ring),bounds(selected),bounds(other)]);
    return Math.abs(actual.x-lower.x)<2 && Math.abs(actual.y-lower.y)<2 &&
      within(lower,actual) && !within(upper,actual);
  },{message:'The visible selection ring encloses only the clicked RDS card'}).toBe(true);
}

async function zoomIn(page){
  const svg=page.locator('#mapSvg'),root=svg.locator('.map-root');
  const scale=()=>root.evaluate(el=>el.getScreenCTM().a);
  const previous=await scale();
  await page.getByRole('button',{name:'Zoom in',exact:true}).click();
  await expect.poll(scale).toBeGreaterThan(previous);
  await expect(svg).not.toHaveClass(/map-moving|map-rendering/);
}

async function placementsClip(upper,lower){
  const [a,b]=await Promise.all([bounds(upper),bounds(lower)]);
  const x=Math.floor(Math.min(a.left,b.left))-3,y=Math.floor(Math.min(a.top,b.top))-3;
  return {x,y,width:Math.ceil(Math.max(a.right,b.right))-x+3,height:Math.ceil(Math.max(a.bottom,b.bottom))-y+3};
}

function edgeAppearance(card){
  return card.evaluate(node=>{
    const shape=getComputedStyle(node.querySelector('rect')),group=getComputedStyle(node);
    return [shape.stroke,shape.strokeWidth,shape.fill,shape.opacity,shape.filter,group.opacity,group.filter];
  });
}

async function verifyDrawerBounds(panel){
  const frame=await bounds(panel);
  const title=await bounds(panel.locator('#dpTitle'));
  const close=await bounds(panel.locator('#dpClose'));
  const text=await panel.locator('#dpBody').evaluate(el=>({scroll:el.scrollWidth,visible:el.clientWidth}));
  expect(within(title,frame)&&within(close,frame)).toBe(true);
  expect(title.right).toBeLessThanOrEqual(close.left+1);
  expect(text.scroll).toBeLessThanOrEqual(text.visible+1);
}

for(const [layout,scheme] of [['grid','dark'],['landingzone','light']]){
  test('the selected lower placement stays visible through zoom and drawer resize: '+layout,async({page})=>{
    await page.emulateMedia({colorScheme:scheme,reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2026-12-08T17:00:00Z'));
    await loadPlacementProject(page,layout);
    if(layout==='grid' && await page.getByRole('button',{name:'Collapse sidebar'}).isVisible())
      await page.getByRole('button',{name:'Collapse sidebar'}).click();
    const subnet=id=>page.locator('.subnet-node[data-subnet-id="'+id+'"]');
    const card=id=>subnet(id).locator('.res-node[data-id="'+ids.db+'"]');
    const [upper,lower]=subnets.map(card);
    const frame=loc=>loc.locator(':scope > rect').first();
    await expect(page.locator('.res-node[data-id="'+ids.db+'"]')).toHaveCount(2);
    await lower.click();
    await page.mouse.move(0,0);
    await ringFollowsCard(page,frame(lower),frame(upper));
    await page.locator('#spotlightCard').getByRole('button',{name:'Full Details'}).click();
    await expect(page.locator('.spotlight-card')).toHaveCount(0);
    const panel=page.locator('#detailPanel');
    await expect(panel.locator('.rds-endpoint')).toContainText('orders.east.example.invalid');
    await expect(lower).toHaveClass(/is-selected/);
    await expect(upper).not.toHaveClass(/is-selected/);
    expect(await edgeAppearance(lower),'the selected copy must have a visible treatment').not.toEqual(await edgeAppearance(upper));
    await verifyDrawerBounds(panel);

    // Fit both placements in the same view before checking the selected treatment.
    await page.getByRole('button',{name:'Zoom to fit',exact:true}).click();
    await test.step('Fit keeps the lower copy in the visible map',async()=>{
      await expect.poll(async()=>{
        const [high,low,drawer]=await Promise.all([bounds(frame(upper)),bounds(frame(lower)),bounds(panel)]);
        return low.top>high.bottom && within(low,{left:0,top:0,right:drawer.left,bottom:900});
      }).toBe(true);
    });
    await expect(page.locator('#mapSvg')).not.toHaveClass(/map-moving|map-rendering/);
    if(process.platform==='win32' && layout==='grid'){
      await zoomIn(page);
      const beforeWheel = await placementsClip(subnet(subnets[0]), subnet(subnets[1]));
      await page.mouse.move(beforeWheel.x + beforeWheel.width / 2, beforeWheel.y + beforeWheel.height / 2);
      for (let notch = 0; notch < 2; notch++) await page.mouse.wheel(0, -132);
      await expect.poll(async () => (await placementsClip(subnet(subnets[0]), subnet(subnets[1]))).width)
        .toBeGreaterThan(beforeWheel.width);
      await page.mouse.move(0, 0);
      await expect(page.locator('#mapSvg')).not.toHaveClass(/map-moving|map-rendering/);
      const clip=await placementsClip(subnet(subnets[0]),subnet(subnets[1]));
      expect(clip.width,'both subnet labels should be readable at the reference zoom').toBeGreaterThan(320);
      const drawer=await bounds(panel);
      expect(clip.x).toBeGreaterThanOrEqual(0);expect(clip.y).toBeGreaterThanOrEqual(0);
      expect(clip.x+clip.width).toBeLessThanOrEqual(drawer.left);
      const footer=await bounds(page.locator('#statsBar'));
      expect(clip.y+clip.height,'the toolbar must not cover the selected placement').toBeLessThan(footer.top);
      const screenshot={maxDiffPixels:80,animations:'disabled'};
      const labels=page.locator('#mapSvg .map-root text').filter({hasText:/^(UNKNOWN|AZ: 1B)$/i});
      const opacity=await labels.evaluateAll(nodes=>nodes.filter(n=>n.getBoundingClientRect().width>0)
        .map(n=>getComputedStyle(n).opacity));
      expect(opacity.length).toBeGreaterThanOrEqual(3);
      expect([...new Set(opacity)]).toEqual(['1']);
      const reference=page.archived
        ? require('./rc/desktop-reference.cjs').desktopReference('selected-lower-subnet-contrast',test.info())
        : 'selected-lower-subnet-contrast.png';
      await expect(page).toHaveScreenshot(reference,{...screenshot,clip});
      await expect(panel).toHaveScreenshot('selected-rds-drawer.png',screenshot);
      await recordVisualComparison(test.info(),'map/selected-copy');
      await recordVisualComparison(test.info(),'drawer/RDS');
    }

    await page.setViewportSize({width:430,height:850});
    await verifyDrawerBounds(panel);
    await expect(panel.locator('#dpClose')).toBeInViewport();
    await panel.locator('#dpFullscreen').click();
    await expect(panel).toHaveClass(/fullscreen/);
    await verifyDrawerBounds(panel);
    await panel.locator('#dpFullscreen').click();
    await expect(lower).toHaveClass(/is-selected/);
    await panel.locator('#dpBack').click();
    await expect(panel.locator('#dpSub .copyable')).toHaveAttribute('data-copy',subnets[1]);
  });
}

