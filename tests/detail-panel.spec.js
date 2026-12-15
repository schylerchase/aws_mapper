const { test, expect } = require('./support/browser-test');
const { loadDemo, clickSubnet, captureErrors } = require('./helpers');

test.describe('Detail Panel (Subnet)', () => {
  test.beforeEach(async ({ page }) => {
    await loadDemo(page);
  });

  test('clicking a subnet opens the detail panel', async ({ page }) => {
    const errors = await captureErrors(page, async () => {
      await clickSubnet(page, 0);
    });
    expect(errors).toEqual([]);
    await expect(page.locator('#detailPanel')).toHaveClass(/open/);
  });

  test('detail panel shows subnet title', async ({ page }) => {
    await clickSubnet(page, 0);
    const title = await page.locator('#dpTitle').textContent();
    expect(title.length).toBeGreaterThan(3);
  });

  test('detail panel has collapsible sections', async ({ page }) => {
    await clickSubnet(page, 0);
    const sections = await page.locator('.dp-sec-hdr').count();
    expect(sections).toBeGreaterThan(0);
  });

  test('detail panel opens as side panel (not fullscreen)', async ({ page }) => {
    await clickSubnet(page, 0);
    await expect(page.locator('#detailPanel')).toHaveClass(/open/);
    await expect(page.locator('#detailPanel')).not.toHaveClass(/fullscreen/);
  });

  test('fullscreen toggle works', async ({ page }) => {
    await clickSubnet(page, 0);
    await expect(page.locator('#detailPanel')).not.toHaveClass(/fullscreen/);

    // Click fullscreen toggle to enter fullscreen
    await page.locator('#dpFullscreen').dispatchEvent('click');
    await expect(page.locator('#detailPanel')).toHaveClass(/fullscreen/);

    // Click again to exit
    await page.locator('#dpFullscreen').dispatchEvent('click');
    await expect(page.locator('#detailPanel')).not.toHaveClass(/fullscreen/);
  });

  test('closing detail panel removes open class', async ({ page }) => {
    await clickSubnet(page, 0);
    await page.evaluate(() => document.getElementById('dpClose').click());
    await expect(page.locator('#detailPanel')).not.toHaveClass(/open/);
  });

  test('clicking different subnets updates panel content', async ({ page }) => {
    const subnetCount = await page.evaluate(() =>
      document.querySelectorAll('.subnet-node').length
    );
    if (subnetCount < 2) return;

    await clickSubnet(page, 0);
    const title1 = await page.locator('#dpTitle').textContent();

    // Close and open different subnet
    await page.evaluate(() => document.getElementById('dpClose').click());
    await page.locator('#detailPanel').waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
    await clickSubnet(page, 1);
    const title2 = await page.locator('#dpTitle').textContent();

    expect(title1).not.toEqual(title2);
  });

  test('section collapse/expand toggles without crashing', async ({ page }) => {
    await clickSubnet(page, 0);
    const headerCount = await page.locator('.dp-sec-hdr').count();
    if (headerCount === 0) return;

    // Click first section header to toggle
    await page.locator('.dp-sec-hdr').first().click();
    // Panel should still be open (no crash)
    await expect(page.locator('#detailPanel')).toHaveClass(/open/);
  });
});

for(const wasExpanded of [false,true]) {
  test('full-screen pages preserve the map sidebar ('+(wasExpanded?'expanded':'collapsed')+')',async({page})=>{
    await page.setViewportSize({width:2508,height:1253});
    await loadDemo(page);
    const toggle=page.locator('#sidebarToggle');
    if(wasExpanded) await toggle.click();
    await clickSubnet(page,0);
    await expect(toggle).toBeVisible();
    await page.locator('#dpFullscreen').click();
    await expect(page.locator('#detailPanel')).toHaveClass(/fullscreen/);
    await expect(toggle).toBeHidden();
    await expect(page.getByRole('button',{name:/^(Expand|Collapse) sidebar$/})).toHaveCount(0);
    await page.locator('#dpFullscreen').click();
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded',String(wasExpanded));
    await page.locator('#dpFullscreen').click();
    await page.locator('#dpClose').click();
    await expect(toggle).toBeVisible();
    await page.locator('#compDashBtn').click();
    await expect(page.locator('#udash')).toBeVisible();
    if(wasExpanded){
      // A desktop dashboard beside the data panel is a split view.
      await expect(toggle).toBeVisible();
      const side=await page.locator('#dataSidebar').boundingBox();
      await expect.poll(()=>page.locator('#udash').evaluate(el=>el.getBoundingClientRect().left)).toBeGreaterThanOrEqual(side.width-1);
    }else{
      await expect(toggle).toBeHidden();
    }
    await page.locator('#udashClose').click();
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded',String(wasExpanded));
  });
}
