const { test, expect } = require('./support/browser-test');
const { BASE, loadDemo } = require('./helpers');

test('startup actions follow the header and display settings work at desktop and phone widths', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  if(page.archived){
    await expect(page.locator('#kitChooseFolder')).toBeInViewport();
    await require('./rc/exe-inputs.cjs').openSidebar(page);
  }
  for (const width of [1954, 430]) {
    await page.setViewportSize({width, height: width > 500 ? 1253 : 800});
    if (await page.getByRole('button', {name:'Expand sidebar'}).isVisible()) await page.getByRole('button',{name:'Expand sidebar'}).click();
    const header = await page.locator('.sidebar-header').boundingBox();
    const action = await page.locator(page.archived?'#importFolderBtn':'#ctaImportFolder').boundingBox();
    expect(action.y - header.y - header.height).toBeLessThan(28);
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    const settings = page.getByRole('group',{name:'Display settings'});
    const panel = await settings.boundingBox();
    expect(panel.x).toBeGreaterThanOrEqual(0);
    expect(panel.x + panel.width).toBeLessThanOrEqual(width);
    const heading=page.locator('.sidebar-header h1');
    await settings.getByRole('button',{name:'Light',exact:true}).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme','light');
    const lightInk=await heading.evaluate(el=>getComputedStyle(el).color);
    await expect(settings.getByRole('button',{name:'Light',exact:true})).toHaveAttribute('aria-pressed','true');
    await settings.getByRole('button',{name:'Increase text size'}).click();
    await expect(settings.getByRole('status')).toHaveText('115%');
    await expect(page.locator('html')).toHaveCSS('--txt-scale','1.15');
    await settings.getByRole('button',{name:'Decrease text size'}).click();
    await expect(settings.getByRole('status')).toHaveText('100%');
    expect(await page.locator('html').evaluate(el=>Number(getComputedStyle(el).getPropertyValue('--txt-scale')))).toBeCloseTo(1,10);
    await settings.getByRole('button',{name:'Dark',exact:true}).click();
    await expect(settings.getByRole('button',{name:'Dark',exact:true})).toHaveAttribute('aria-pressed','true');
    expect(await heading.evaluate(el=>getComputedStyle(el).color)).not.toBe(lightInk);
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();
  }
});

test('legend and zoom controls have their own space above the map footer',async ({page})=>{
  await page.setViewportSize({width:1798,height:1253});
  await loadDemo(page);
  const legend=page.locator('#legend'), toggle=legend.locator('summary');
  await toggle.click();
  await expect(legend.getByText('VPC Boundary',{exact:true})).toBeVisible();
  for(const width of [1798,1180,430]){
    await page.setViewportSize({width,height:width===430?850:1000});
    const topOfFooter=await page.locator('#bottomToolbar').boundingBox();
    const stats=await page.locator('#statsBar').boundingBox();
    const contentTop=stats ? stats.y : topOfFooter.y;
    for(const control of [legend,page.locator('.zoom-controls')]){
      const box=await control.boundingBox();
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y+box.height).toBeLessThanOrEqual(contentTop-4);
    }
    await expect(page.locator('.zoom-controls')).not.toHaveCSS('background-color','rgba(0, 0, 0, 0)');
    await page.getByRole('button',{name:'Zoom in',exact:true}).click({trial:true});
    for(const state of ['open','closed']){
      expect(await legend.evaluate(el=>el.scrollWidth-el.clientWidth),state+' legend overflow').toBeLessThanOrEqual(1);
      await toggle.click();
    }
  }
});

test('Export and zoom remain operable with a drawer and enlarged text on a laptop',async({page})=>{
  await page.setViewportSize({width:1280,height:720});
  await loadDemo(page);
  await page.evaluate(()=>document.documentElement.style.setProperty('--txt-scale','1.45'));
  const subnet=page.locator('#mapSvg .subnet-node').first();
  await subnet.dispatchEvent('click');
  await expect(page.locator('#detailPanel')).toBeVisible();
  const rail=page.locator('.zoom-controls'), exports=page.locator('#exportBar');
  await expect.poll(async()=>{
    const [tools,menu]=await Promise.all([rail.boundingBox(),exports.boundingBox()]);
    return tools.y-menu.y-menu.height;
  }).toBeGreaterThanOrEqual(4);
  const level=page.locator('#zoomLevel'), initial=await level.textContent();
  await page.getByRole('button',{name:'Zoom in',exact:true}).click();
  await expect(level).not.toHaveText(initial);
  const enlarged=await level.textContent();
  await page.getByRole('button',{name:'Zoom out',exact:true}).click();
  await expect(level).not.toHaveText(enlarged);
  await page.getByRole('button',{name:'Toggle export panel'}).click();
  await expect(page.getByRole('button',{name:/Visio overview/})).toBeVisible();
});

test('banner chevron stays centered and diagram and template exports stay reachable',async ({page})=>{
  await loadDemo(page);
  const toggle=page.locator('#mergeBannerCollapse');
  for(const state of ['true','false']){
    await expect(toggle).toHaveAttribute('aria-expanded',state);
    const control=await toggle.boundingBox(), icon=await toggle.locator('svg').boundingBox();
    expect(Math.abs((icon.x+icon.width/2)-(control.x+control.width/2))).toBeLessThan(.6);
    expect(Math.abs((icon.y+icon.height/2)-(control.y+control.height/2))).toBeLessThan(.6);
    await toggle.click();
  }
  await page.getByRole('button',{name:'Toggle export panel'}).click();
  for(const width of [1954,430]){
    await page.setViewportSize({width,height:width===430?850:1253});
    for(const action of await page.locator('#exportChoices button').all())await action.click({trial:true});
    const group=await page.locator('#exportChoices').boundingBox();
    expect(group.x).toBeGreaterThanOrEqual(0);
    expect(group.x+group.width).toBeLessThanOrEqual(width);
  }
  await page.getByRole('button',{name:/Terraform HCL/}).click();
  await expect(page.locator('#iacModal')).toBeVisible();
  await page.getByRole('button',{name:'Close IaC export modal'}).click();
  await page.getByRole('button',{name:'Expand sidebar'}).click();
  await page.getByRole('button',{name:'Clear',exact:true}).click();
  await expect(page.locator('#landingDash')).toBeVisible();
  await expect(page.locator('#exportBar')).toBeHidden();
});

test('shared secondary text and map layout labels stay legible in both themes', async ({page})=>{
  await loadDemo(page);
  for(const theme of ['light','dark']){
    await page.evaluate(t=>{document.documentElement.dataset.theme=t},theme);
    const contrast=await page.evaluate(()=>{
      const colors=getComputedStyle(document.documentElement);
      function luminance(token){
        const color=colors.getPropertyValue(token).trim();
        const channels=color.slice(1).match(/../g).map(pair=>parseInt(pair,16)/255)
          .map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);
        return channels[0]*.2126+channels[1]*.7152+channels[2]*.0722;
      }
      const fg=luminance('--text-muted');
      return ['--bg-primary','--bg-secondary','--bg-tertiary','--bg-card'].map(token=>{
        const bg=luminance(token);return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);
      });
    });
    expect(Math.min(...contrast)).toBeGreaterThanOrEqual(4.5);
    const layout=page.getByRole('button',{name:'Hub-Spoke',exact:true});
    expect(await layout.evaluate(e=>parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(12);
    await page.getByRole('button',{name:'Zoom to fit'}).click();
  }
});
