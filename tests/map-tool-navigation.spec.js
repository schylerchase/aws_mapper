const { test, expect } = require('./support/browser-test');
const { loadDemo } = require('./helpers');

async function more(page, name) {
  await page.locator('#tbOverflowBtn').click();
  await page.locator('#tbOverflowMenu').getByRole('button', { name, exact:true }).click();
}

for (const width of [1473,430]) {
  test.describe('Map tools at ' + width + ' pixels', () => {
    test.use({ viewport:{width, height:850} });
    test.beforeEach(async ({ page }) => {
      await loadDemo(page);
      if (width === 430 && await page.locator('#dataSidebar:not(.collapsed)').count()) await page.locator('#sidebarToggle').click();
    });

    test('Help opens by button and shortcut, and returns to the map', async ({ page }) => {
      const help=page.getByRole('button',{name:'Help and keyboard shortcuts',exact:true});
      const [circle,icon]=await Promise.all([help.boundingBox(),help.locator('svg').boundingBox()]);
      expect(Math.abs(circle.width-circle.height)).toBeLessThanOrEqual(1);
      expect(Math.abs(circle.x+circle.width/2-icon.x-icon.width/2)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(circle.y+circle.height/2-icon.y-icon.height/2)).toBeLessThanOrEqual(0.5);
      await help.click();
      await expect(page.getByText('AWS Mapper Guide',{exact:true})).toBeVisible();
      await page.locator('#helpClose').click();
      await expect(page.locator('#helpBtn')).toBeFocused();
      await page.keyboard.press('?');
      await expect(page.locator('#helpOverlay')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('#helpOverlay')).toBeHidden();
    });

    test('History lets you take a snapshot without covering other map controls', async ({ page }) => {
      await more(page,'History');
      await expect(page.locator('#timelineBar')).toBeVisible();
      const intersections = await page.locator('#timelineBar').evaluate(bar => {
        const a = bar.getBoundingClientRect();
        return ['#bottomToolbar','#statsBar','.zoom-controls'].map(selector => {
          const b = document.querySelector(selector).getBoundingClientRect();
          return Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left)) *
            Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top));
        });
      });
      expect(intersections).toEqual([0,0,0]);
      const dots = page.locator('#timelineDots > *'), before = await dots.count();
      await page.locator('#snapBtn').click();
      await expect(dots).toHaveCount(before+1);
      await page.locator('#timelineClose').click();
      await expect(page.locator('#timelineBar')).toBeHidden();
    });

    test('Compare can return from results and exit back to the merged map', async ({ page }) => {
      const input = page.waitForEvent('filechooser');
      await more(page,'Compare');
      const baseline = {_format:'awsmap',textareas:{in_vpcs:{Vpcs:[{VpcId:'vpc-example',CidrBlock:'10.9.0.0/16'}]}}};
      await (await input).setFiles({name:'Example.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(baseline))});
      await expect(page.locator('#diffDash')).toHaveClass(/open/);
      await expect(page.getByRole('button',{name:'Expand sidebar'})).toHaveCount(0);
      await page.locator('#diffDashClose').click();
      await expect(page.locator('#diffDash')).toBeHidden();
      await expect(page.getByRole('button',{name:'Expand sidebar'})).toBeVisible();
      await page.locator('#diffExitBtn').click({timeout:3000});
      await expect(page.locator('#diffBanner')).toBeHidden();
      await expect(page.locator('#mergeBanner')).toBeVisible();
    });
  });
}

