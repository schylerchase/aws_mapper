const { test, expect } = require('./support/browser-test');
const { BASE, loadDemo, clickSubnet } = require('./helpers');

test.use({ viewport: { width: 1473, height: 1253 } });

async function loadDemoWithOpenSidebar(page) {
  await loadDemo(page);
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
}

for (const [width, trigger] of [[1473, '#landingDemo'], [430, '#ctaDemo']]) {
  test('demo actions collapse the sidebar at ' + width + 'px', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded', '1'));
    await page.setViewportSize({ width, height: 900 });
    await page.goto(BASE);
    const toggle = page.locator('#sidebarToggle');
    if(page.archived){
      await expect(page.locator('#dataSidebar')).toBeHidden();
      await page.locator('#landingImportReport').focus();
      await page.keyboard.press('Tab');
      await expect(page.locator('#landingDemo')).toBeFocused();
      await page.keyboard.press('Enter');
    }else{
    if (width === 430) {
      await toggle.click();
      await expect(page.locator('#mobileBackdrop')).toBeVisible();
    }
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    if(trigger==='#ctaDemo'){
      await page.locator('#ctaLoadReport').focus();
      await page.keyboard.press('Tab');
      await expect(page.locator(trigger)).toBeFocused();
      await page.keyboard.press('Enter');
    }else{
      await page.locator(trigger).click();
    }
    }
    await expect(page.locator('#mapSvg .vpc-group').first()).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#mobileBackdrop')).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });
}

async function checkMapBounds(page, selector) {
  const control = page.locator(selector);
  await expect(control).toBeVisible();
  await expect.poll(() => control.evaluate(element => {
    const sidebar = document.querySelector('.sidebar:not(.collapsed)');
    const detail = document.querySelector('#detailPanel.open');
    const left = sidebar ? Math.max(0, sidebar.getBoundingClientRect().right) : 0;
    const right = detail ? detail.getBoundingClientRect().left : innerWidth;
    const box = element.getBoundingClientRect();
    return Math.ceil(Math.max(left - box.left, box.right - right, -box.top, box.bottom - innerHeight, 0));
  }), { message: selector + ' overlaps a drawer or viewport edge (pixels)' }).toBeLessThanOrEqual(1);
}

async function checkToolbar(page) {
  await checkMapBounds(page, '#bottomToolbar');
  for (const button of await page.locator('#bottomToolbar button:visible').all()) {
    await button.click({ trial: true, timeout: 2000 });
  }
  await page.locator('#tbOverflowBtn').click();
  await checkMapBounds(page, '#tbOverflowMenu');
  await page.locator('#tbOverflowMenu').getByRole('button', { name: 'Notes' }).click({ trial: true });
  await page.locator('#tbOverflowBtn').click();
  await expect(page.locator('#tbOverflowMenu')).toBeHidden();
}

async function checkMapControls(page) {
  await checkToolbar(page);
  await checkMapBounds(page, '#mergeBanner');
  await page.locator('#mergeBannerCollapse').click({ trial: true });
  await checkMapBounds(page, '#statsBar');
  const chips = page.locator('#statsBar .stat-chip:visible');
  await expect(chips.first()).toBeVisible();
  await chips.last().click({ trial: true });
}

test('map controls stay usable between open drawers as the map is resized', async ({ page }) => {
  test.setTimeout(90000);
  await loadDemoWithOpenSidebar(page);
  await checkMapControls(page);
  await clickSubnet(page);
  await checkMapControls(page);
  await page.setViewportSize({ width: 1180, height: 900 });
  await checkMapControls(page);
  await page.locator('#dpClose').click();
  await expect(page.locator('#detailPanel')).toBeHidden();
  await page.locator('#sidebarToggle').click();
  await expect(page.locator('.sidebar')).toHaveClass(/collapsed/);
  await checkMapControls(page);
  await page.locator('#sidebarToggle').click();
  await expect(page.locator('.sidebar')).not.toHaveClass(/collapsed/);
  await checkMapControls(page);
});

test('stat groups wrap without a background panel or extra group rectangles', async ({ page }) => {
  await loadDemoWithOpenSidebar(page);
  const bar = page.locator('#statsBar');
  const containers = page.locator('#statsBar, #statsBar .stat-group');
  await expect(bar).toBeVisible();
  const backing = await containers.evaluateAll(items => items.map(item => ({
    color: getComputedStyle(item).backgroundColor, image: getComputedStyle(item).backgroundImage
  })));
  expect(backing).toEqual(backing.map(() => ({ color: 'rgba(0, 0, 0, 0)', image: 'none' })));
  async function rowCount() {
    return bar.locator('.stat-chip:visible').evaluateAll(chips =>
      new Set(chips.map(chip => Math.round(chip.getBoundingClientRect().top))).size);
  }
  for(const theme of ['dark','light']){
    await page.evaluate(value=>{document.documentElement.dataset.theme=value;},theme);
    const samples=await bar.locator('.stat-chip,.compliance-chip').evaluateAll(chips=>{
      const canvas=document.createElement('canvas');
      canvas.width=1;canvas.height=1;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      function paint(color){
        ctx.clearRect(0,0,1,1);ctx.fillStyle=color;ctx.fillRect(0,0,1,1);
        return Array.from(ctx.getImageData(0,0,1,1).data,n=>n/255);
      }
      function luminance(channels){
        const [r,g,b]=channels.map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);
        return .2126*r+.7152*g+.0722*b;
      }
      return chips.map(chip=>{
        const style=getComputedStyle(chip),bg=paint(style.backgroundColor);
        const fg=luminance(paint(style.color)),back=luminance(bg);
        return {label:chip.textContent,alpha:bg[3],size:parseFloat(style.fontSize),
          contrast:(Math.max(fg,back)+.05)/(Math.min(fg,back)+.05)};
      });
    });
    for(const {label,alpha,size,contrast} of samples){
      expect(alpha,theme+' '+label+' background').toBe(1);
      expect(size,theme+' '+label+' type size').toBeGreaterThanOrEqual(13);
      expect(contrast,theme+' '+label+' contrast').toBeGreaterThanOrEqual(4.5);
    }
  }
  const wideRows = await rowCount();
  await clickSubnet(page);
  await page.setViewportSize({ width: 1180, height: 900 });
  await expect.poll(rowCount).toBeGreaterThan(wideRows);
  await checkMapBounds(page, '#statsBar');
});

test('the narrow map restores its toolbar and opens the More menu after closing the sidebar', async ({ page }) => {
  await loadDemoWithOpenSidebar(page);
  await page.setViewportSize({ width: 430, height: 850 });
  await page.locator('#sidebarToggle').click();
  await expect(page.locator('.sidebar')).toHaveClass(/collapsed/);
  await checkToolbar(page);
  await page.locator('#sidebarToggle').click();
  await expect(page.locator('.sidebar')).not.toHaveClass(/collapsed/);
  await page.locator('#sidebarToggle').click();
  await checkToolbar(page);
});

test('upload actions stay aligned and the export script menu remains clickable', async ({ page }) => {
  await loadDemoWithOpenSidebar(page);
  for (const width of [1473, 980, 430]) {
    await page.setViewportSize({ width, height: 1000 });
    const actions = page.locator(page.archived?'#uploadBtn, #importFolderBtn, #dlExportScript':'#uploadBtn, #importFolderBrowser, #dlExportScript');
    await expect(actions.last()).toBeVisible();
    await expect.poll(() => actions.evaluateAll(buttons => {
      const boxes = buttons.map(button => button.getBoundingClientRect());
      return ['y', 'width', 'height'].every(key =>
        Math.max(...boxes.map(box => box[key])) - Math.min(...boxes.map(box => box[key])) <= 1);
    })).toBe(true);
    await page.locator('#dlExportScript').click();
    await page.locator('#dlPowershell').click({ trial: true });
    await page.locator('#dlExportScript').click();
    await expect(page.locator('#exportScriptMenu')).toBeHidden();
  }
});

test('clearing a locked map removes its indicator from the landing page', async ({ page }) => {
  await loadDemoWithOpenSidebar(page);
  await clickSubnet(page);
  const lock = page.locator('#hlLockInd');
  await expect(lock).toBeVisible();
  await page.locator('#clearBtn').click();
  await expect(page.locator('#landingDash')).toBeVisible();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(0);
  await expect(lock).toBeHidden();
});

test('keyboard users can dismiss Settings and reach the map without entering a closed Accounts drawer', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded', '1'));
  if(page.archived)await loadDemoWithOpenSidebar(page);
  else await page.goto(BASE);
  const gear=page.getByRole('button', { name:'Settings',exact:true });
  await gear.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#gTxtDown')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#settingsPopover')).toBeHidden();
  await expect(gear).toBeFocused();
  await expect(page.locator('#accountPanel')).not.toHaveClass(/open/);
  for(let i=0;i<40;i++){
    await page.keyboard.press('Tab');
    expect(await page.evaluate(()=>!!document.activeElement.closest('#accountPanel'))).toBe(false);
    if(await gear.evaluate(button=>button===document.activeElement))break;
  }
});

test('Accounts gives keyboard focus back to the map action that opened it', async ({ page }) => {
  await loadDemo(page);
  const more=page.locator('#tbOverflowBtn');
  await more.click();
  await page.locator('#tbOverflowMenu').getByRole('button', { name:'Accounts' }).click();
  const drawer=page.getByRole('region', { name:'Accounts' });
  await expect(drawer.getByRole('button', { name:'Close' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#accountPanel')).not.toHaveClass(/open/);
  await expect(more).toBeFocused();
  const banner=page.locator('#mergeBannerLabel');
  await banner.focus();
  await page.keyboard.press('Enter');
  await expect(drawer.getByRole('button', { name:'Close' })).toBeFocused();
  await drawer.getByRole('button', { name:'Close' }).click();
  await expect(banner).toBeFocused();
});

test('the landing heading and footer remain reachable in short landscape windows', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded', '1'));
  for (const [width,height] of [[844,390],[800,450]]) {
    await page.setViewportSize({width,height});
    await page.goto(BASE);
    const landing=page.locator('#landingDash');
    await expect(landing).toBeVisible();
    expect(await landing.locator('.landing-hero').evaluate(hero => hero.getBoundingClientRect().top))
      .toBeGreaterThanOrEqual(0);
    await landing.evaluate(element => { element.scrollTop=element.scrollHeight; });
    await expect(landing.locator('.landing-footer')).toBeInViewport();
  }
});

test('Design help stays beside the map controls and never blocks layout changes',async({page})=>{
  await loadDemo(page);
  for(const [width,height] of [[1400,900],[1280,632],[900,560]]){
    await page.setViewportSize({width,height});
    await page.locator('#designToggle').hover();
    const help=page.locator('#designHelp');
    await expect(help).toBeVisible();
    const tip=await help.boundingBox();
    const controls=await page.locator('.zoom-controls').boundingBox();
    expect(tip.x).toBeGreaterThanOrEqual(0);
    expect(tip.y).toBeGreaterThanOrEqual(0);
    expect(tip.y+tip.height).toBeLessThanOrEqual(height);
    expect(tip.x+tip.width).toBeLessThanOrEqual(controls.x);
    await page.locator('#zoomLayoutSel [data-layout="executive"]').click({timeout:3000});
    await expect(page.locator('.exec-card')).toHaveCount(12);
    await expect(help).toBeHidden();
    await page.locator('#zoomLayoutSel [data-layout="grid"]').click();
    await expect(page.locator('.vpc-group')).toHaveCount(12);
  }
});
