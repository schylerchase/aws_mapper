const { test, expect } = require('./support/browser-test');
const { loadDemo, openDashTab } = require('./helpers');

async function navigationGeometry(page) {
  return page.locator('#udashTabs').evaluate(nav => {
    const first = nav.firstElementChild.getBoundingClientRect();
    const last = nav.lastElementChild.getBoundingClientRect();
    const dashboard = nav.closest('#udash').getBoundingClientRect();
    const close = document.getElementById('udashClose').getBoundingClientRect();
    return {
      centerError: Math.abs((first.left + last.right - dashboard.left - dashboard.right) / 2),
      clearOfClose: last.right <= close.left,
      overflow: nav.scrollWidth - nav.clientWidth
    };
  });
}

test('the nine tabs center in the available dashboard with the map sidebar open or collapsed', async ({page}) => {
  await page.setViewportSize({width:2508, height:1253});
  await loadDemo(page);
  for (const expanded of [false,true]) {
    if (expanded) await page.getByRole('button',{name:'Expand sidebar'}).click();
    await openDashTab(page,'budr');
    await expect(page.locator('#udashTabs button')).toHaveCount(9);
    await expect.poll(async () => (await navigationGeometry(page)).centerError).toBeLessThan(1);
    expect((await navigationGeometry(page)).clearOfClose).toBe(true);
    await page.getByRole('button',{name:'Close dashboard'}).click();
  }
});

test('recovery summaries have breathing room and narrow tabs scroll end to end', async ({page}) => {
  await page.setViewportSize({width:1954,height:1253});
  await loadDemo(page);
  await openDashTab(page,'budr');
  const spacing = await page.locator('.budr-summary').evaluate(summary => {
    const first = summary.firstElementChild;
    const last = summary.lastElementChild;
    const toolbar = document.getElementById('udashToolbar');
    const coverage = summary.nextElementSibling;
    return {
      above: first.getBoundingClientRect().top - toolbar.getBoundingClientRect().bottom,
      below: coverage.getBoundingClientRect().top - last.getBoundingClientRect().bottom,
      inside: parseFloat(getComputedStyle(first).paddingLeft)
    };
  });
  expect(spacing.above).toBeGreaterThanOrEqual(16);
  expect(spacing.below).toBeGreaterThanOrEqual(12);
  expect(spacing.inside).toBeGreaterThanOrEqual(16);
  await page.setViewportSize({width:430,height:850});
  const nav = page.getByRole('navigation',{name:'Dashboard views'});
  expect((await navigationGeometry(page)).overflow).toBeGreaterThan(0);
  for (const label of ['Reports','Classification']) {
    const tab = nav.getByRole('button',{name:label,exact:true});
    await tab.click();
    await expect(tab).toBeFocused();
    await expect(tab).toHaveAttribute('aria-pressed','true');
    const hit = await tab.evaluate(button => {
      const r=button.getBoundingClientRect();
      return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===button;
    });
    expect(hit).toBe(true);
  }
  await page.getByRole('button',{name:'Close dashboard'}).click();
  await expect(page.locator('#udash')).toBeHidden();
});
