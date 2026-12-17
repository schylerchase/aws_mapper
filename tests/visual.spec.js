const { test, expect } = require('./support/browser-test');
const {recordVisualComparison}=require('./support/placement-coverage.cjs');
const { BASE, loadDemo, openDashTab, clickSubnet } = require('./helpers');

test.use({ locale: 'en-US', timezoneId: 'America/New_York' });

async function waitForDemoNoticeToFade(page) {
  const notice = page.locator('body > div').filter({ hasText: /^Added account:/ });
  await expect.poll(async () => notice.evaluateAll(elements =>
    elements.every(element => Number(getComputedStyle(element).opacity) === 0)
  )).toBe(true);
}

async function loadMap(page) {
  await loadDemo(page);
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await waitForDemoNoticeToFade(page);
}

async function fitAndVerifyVpcBounds(page) {
  await page.locator('#zoomFit').click();
  await expect.poll(() => page.locator('.vpc-group').evaluateAll(groups => {
    const sidebar = document.querySelector('.sidebar:not(.collapsed)');
    const left = sidebar ? Math.max(0, sidebar.getBoundingClientRect().right) : 0;
    const rail = document.querySelector('.zoom-controls').getBoundingClientRect();
    const stats = document.querySelector('#statsBar').getBoundingClientRect();
    const bottom = stats.height ? stats.top : document.querySelector('#bottomToolbar').getBoundingClientRect().top;
    return groups.length > 0 && groups.every(group => {
      const box = group.getBoundingClientRect();
      return box.left >= left && box.right <= rail.left && box.top >= 0 && box.bottom <= bottom;
    });
  })).toBe(true);
}

async function checkDesktopWelcome(page){
  await expect(page.locator('.sidebar')).toBeHidden();
  const boxes=[];
  for(const name of ['Scan AWS','Upload folder']){
    const button=page.getByRole('button',{name,exact:true});
    await expect(button).toBeInViewport({ratio:1});
    await button.click({trial:true});
    boxes.push(await button.boundingBox());
  }
  expect(boxes[0].x+boxes[0].width).toBeLessThanOrEqual(boxes[1].x);
  await expect(page.locator('#downloadCollectionScripts')).toBeInViewport();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.mouse.move(0,0);
  await page.evaluate(async()=>{
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('.start-choice')].flatMap(el=>el.getAnimations().map(a=>a.finished)));
  });
  // Independently inspected NASA welcome screen at 1400x900.
  const expected=require('./rc/desktop-reference.json').welcome;
  const png=await page.screenshot({type:'png',animations:'disabled',scale:'css',caret:'hide'});
  const actual=require('node:crypto').createHash('sha256').update(png).digest('hex');
  if(actual!==expected){
    const dest=require('node:path').join(process.env.MAPPER_EVIDENCE,'desktop-welcome-actual.png');
    require('node:fs').writeFileSync(dest,png,{flag:'wx'});
  }
  expect(actual).toBe(expected);
}

test.describe('Visual Regression', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-08T17:00:00Z'));
  });

  // Covers: tests/rc/desktop-reference.json
  test('landing page', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded', '1'));
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#landingDash')).toBeVisible();
    await expect(page.locator('.landing-footer')).toContainText('v'+require('../package.json').version+' ·');
    if(page.archived)await checkDesktopWelcome(page);
    else{
      const sidebar = await page.locator('.sidebar').boundingBox();
      const firstCard = await page.locator('.landing-card').first().boundingBox();
      expect(firstCard.x).toBeGreaterThanOrEqual(sidebar.x + sidebar.width);
      await expect(page).toHaveScreenshot('landing.png', { maxDiffPixelRatio: 0.01 });
    }
    await recordVisualComparison(test.info(),'landing');
  });

  test('topology view', async ({ page }) => {
    await loadMap(page);
    await expect(page.locator('#mergeBanner')).toBeVisible();
    await fitAndVerifyVpcBounds(page);
    await expect(page).toHaveScreenshot('topology.png', { maxDiffPixelRatio: 0.02 });
    await recordVisualComparison(test.info(),'map/overview');
    await page.locator('#sidebarToggle').click();
    await expect(page.locator('.sidebar')).toHaveClass(/collapsed/);
    await fitAndVerifyVpcBounds(page);
  });

  for (const [title, tabId] of [
    ['compliance', 'compliance'], ['BUDR', 'budr'], ['inventory', 'inventory'],
    ['reports', 'reports'], ['classification', 'classification'], ['App Summary','appsummary'],
    ['IAM Review','iam'], ['Firewall','firewall'], ['Security Posture','posture']
  ]) {
    test(title + ' tab', async ({ page }) => {
      await loadMap(page);
      await openDashTab(page, tabId);
      if(tabId==='appsummary'){
        await page.locator('#appAddBtn').click();
        await page.locator('#appFormName').fill('Production services');
        await page.locator('#appFormPattern').fill('prod');
        await page.locator('#appFormType').fill('Application');
        await page.locator('#appFormTier').selectOption('high');
        await page.locator('#appFormSave').click();
        await expect(page.locator('tr[data-app-idx]').first()).toContainText('Production services');
        await expect(page.locator('#udashFooter .analysis-total')).toContainText('1 app ·');
        await page.locator('#appSearch').focus();
      }
      if(tabId==='iam'){
        const date=page.locator('tr[data-iam-row] .iam-date').first();
        await expect(date).toHaveCSS('white-space','nowrap');
        const table=page.getByRole('region',{name:'IAM identities'});
        expect(await table.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
      }
      await expect(page.locator('#udashTabs .active')).toHaveText(new RegExp(title, 'i'));
      const newWindowsBaseline=['appsummary','iam','firewall','posture'].includes(tabId);
      const body=page.locator('#udashBody');
      await expect(body).toBeVisible();
      expect(await body.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
      if(!newWindowsBaseline||process.platform==='win32'){
        const windowsTabs=['budr','inventory','classification','appsummary','iam','firewall','posture'];
        const reference=page.archived&&windowsTabs.includes(tabId)
          ? require('./rc/desktop-reference.cjs').desktopReference(tabId,test.info()) : tabId+'.png';
        await expect(page).toHaveScreenshot(reference,{maxDiffPixelRatio:newWindowsBaseline?0.001:0.01});
        await recordVisualComparison(test.info(),'dashboard/'+tabId);
      }
    });
  }

  test('a wide map fits a narrow viewport and can zoom in again', async ({ page }) => {
    await loadMap(page);
    await page.setViewportSize({ width: 430, height: 850 });
    await page.locator('#sidebarToggle').click();
    await expect(page.locator('.sidebar')).toHaveClass(/collapsed/);
    await fitAndVerifyVpcBounds(page);
    const banner=await page.locator('#mergeBanner').boundingBox();
    const exportButton=page.getByRole('button',{name:'Toggle export panel'});
    const exportBounds=await exportButton.boundingBox();
    expect(exportBounds.x).toBeGreaterThanOrEqual(banner.x+banner.width);
    await expect(page.locator('#btnExpand')).toHaveCSS('text-indent','0px');
    await exportButton.click({trial:true});
    const previous = await page.locator('.map-root').evaluate(root => root.getScreenCTM().a);
    await page.locator('#zoomIn').click();
    await expect.poll(() => page.locator('.map-root').evaluate(root => root.getScreenCTM().a))
      .toBeGreaterThan(previous);
  });

  test('detail panel', async ({ page }) => {
    await loadMap(page);
    await clickSubnet(page, 0);
    await expect(page).toHaveScreenshot('detail-panel.png', { maxDiffPixelRatio: 0.08 });
    await recordVisualComparison(test.info(),'drawer/subnet');
  });

  test('dashboard navigation stays reachable above the multi-account map', async ({ page }) => {
    await loadMap(page);
    await openDashTab(page, 'inventory');
    for (const tab of await page.locator('#udashTabs button').all()) {
      await tab.click({ trial: true, timeout: 2000 });
    }
    await page.locator('#udashTabs').getByRole('button', { name: 'Reports' }).click();
    await expect(page.locator('#rptExportHTML')).toBeVisible();
    await page.locator('#udashClose').click();
    await expect(page.locator('#mergeBanner')).toBeVisible();
  });
});
