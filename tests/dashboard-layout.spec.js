const { test, expect } = require('./support/browser-test');
const {expectControlOutcome}=require('./support/control-outcome-step.cjs');
const { loadDemo, openDashTab } = require('./helpers');

const views = ['Classification', 'App Summary', 'IAM Review', 'Compliance', 'Firewall',
  'BUDR', 'Inventory', 'Security Posture', 'Reports'];

test('a phone can open every dashboard and reach all report export actions', async ({ page }) => {
  await loadDemo(page);
  await page.setViewportSize({ width: 430, height: 850 });
  if (await page.locator('.sidebar:not(.collapsed)').count()) await page.locator('#sidebarToggle').click();
  await openDashTab(page, 'classification');
  for (const title of views) {
    const tab = page.locator('#udashTabs').getByRole('button', { name: title, exact: true });
    await tab.click({ timeout: 2000 });
    await expect(tab).toBeFocused();
    await expect(tab).toHaveClass(/active/);
    const destination=await tab.getAttribute('data-view');
    await expectControlOutcome('dashboard-tab/'+destination,'The chosen tab displays its named dashboard.',async()=>{
      await expect(page.locator('#udashTitle')).toHaveText(title); // selected dashboard heading
      await expect(page.locator('#udashBody').locator(widthLandmarks[title]).first()).toBeVisible();
    });
    const body = page.locator('#udashBody');
    expect(await body.innerText()).not.toEqual('');
    if(title === 'Compliance'){
      const finding = body.locator('.comp-finding-row:visible').first();
      expect(await finding.locator('.fr-msg').evaluate(el => el.clientWidth / el.parentElement.clientWidth)).toBeGreaterThan(0.8);
    }
    if(title === 'Inventory'){
      const cards = body.locator('.gov-tier-card');
      const first = await cards.nth(0).boundingBox(), second = await cards.nth(1).boundingBox();
      expect(second.y).toBe(first.y);
    }
    expect(await body.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  const footer = page.locator('#udashFooter');
  for (const id of ['rptExportHTML','rptExportXLSX','rptExportDOCX']) {
    await footer.locator('#' + id).click({ trial: true });
  }
  expect(await footer.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test('dashboard view and account choices preserve keyboard focus', async ({ page }) => {
  await loadDemo(page);
  await openDashTab(page, 'classification');
  const iam = page.locator('#udashTabs').getByRole('button', { name: 'IAM Review', exact: true });
  await iam.focus();
  await iam.press('Enter');
  await expect(iam).toBeFocused();
  const filter = page.locator('#udashAcctBar button').nth(1);
  await filter.focus();
  await filter.press('Enter');
  await expect(filter).toBeFocused();
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
});

const widthLandmarks = {
  'Classification': '.analysis-metrics, .udash-table-scroll',
  'App Summary': '.analysis-metrics, .udash-table-scroll',
  'IAM Review': '.analysis-metrics, .udash-table-scroll',
  'Compliance': '.comp-plan',
  'Firewall': '.fw-summary-cards, .udash-table-scroll',
  'BUDR': '.budr-summary, .recovery-coverage',
  'Inventory': '.inventory-summary, .udash-table-scroll',
  'Security Posture': '.posture-grid',
  'Reports': '.rpt-picker, .rpt-preview'
};

async function measurePageEdges(page, title) {
  const heading = await page.locator('#udashTitle').boundingBox();
  const body = page.locator('#udashBody');
  const sections = await body.locator(widthLandmarks[title]).evaluateAll(nodes => nodes.map(node => {
    const {left, right} = node.getBoundingClientRect();
    return {left, right};
  }));
  if (title === 'Reports') {
    // The editable picker and document preview share the page between them.
    expect(sections).toHaveLength(2);
    return {titleLeft:heading.x, regions:[{left:sections[0].left, right:sections[1].right}]};
  }
  expect(sections.length).toBeGreaterThan(0);
  return {titleLeft:heading.x, regions:sections};
}

test('dashboard tabs share heading and primary-content edges at every breakpoint', async ({page}) => {
  test.setTimeout(90000);
  await loadDemo(page);
  await openDashTab(page, 'appsummary');
  await page.locator('#appAddBtn').click();
  await page.getByLabel('App name', {exact:true}).fill('Example width check');
  const pattern = page.getByLabel('Match pattern', {exact:false});
  await pattern.fill('production');
  await pattern.press('Enter');
  await expect(page.locator('.gov-table')).toContainText('Example width check');

  for (const width of [2508,1400,800,430]) {
    await page.setViewportSize({width, height:width < 800 ? 850 : 1000});
    let reference;
    for (const title of views) {
      await page.locator('#udashTabs').getByRole('button', {name:title, exact:true}).click();
      const {titleLeft, regions} = await measurePageEdges(page, title);
      reference ??= regions[0]; // Classification is the first tab.
      expect.soft(Math.abs(titleLeft-reference.left), width+'px '+title+' heading').toBeLessThanOrEqual(1);
      for (const section of regions) {
        const maxDifference = Math.max(Math.abs(section.left-reference.left), Math.abs(section.right-reference.right));
        expect.soft(maxDifference, width+'px '+title+' content').toBeLessThanOrEqual(1);
      }
    }
  }
});

