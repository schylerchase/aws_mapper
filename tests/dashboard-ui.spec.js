const { test, expect, checkControls, checkAccessibility } = require('./ui-controls');
const { loadDemo } = require('./helpers');

const panels = {
  Classification: /RPO\s+(Hourly|Daily)/i,
  'App Summary': /No applications added|application\s*type/i,
  'IAM Review': /roles[\s\S]*users/i,
  Compliance: /days? effort/i,
  Firewall: /security group|inbound|outbound|0\.0\.0\.0\/0/i,
  BUDR: /partially protected/i,
  Inventory: /total resources/i,
  Reports: /report title/i,
};
if (require('../package.json').name === 'aws-network-mapper') {
  panels['Security Posture'] = /detection & monitoring/i;
}

const wide = process.env.MAPPER_UI_MATRIX === '1';
const sizes = wide ? [[1280,720], [1400,900], [1536,864], [1920,1080], [3840,2160]] : [[1400,900]];
const themes = wide ? ['light', 'dark'] : ['light'];

function tabOrder(seed) {
  const names = Object.keys(panels);
  for (let i = names.length - 1; i > 0; i--) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [names[i], names[j]] = [names[j], names[i]];
  }
  return names;
}

async function openInventory(page) {
  await page.locator('#inventoryBtn').click();
  await expect(page.locator('#udash.open')).toBeVisible();
  await expect(page.locator('#udashBody')).toContainText(panels.Inventory, { useInnerText: true });
}

async function visitTabs(page, seed) {
  const timings = {};
  const tabs = page.locator('#udashTabs').getByRole('button');
  expect((await tabs.allTextContents()).sort()).toEqual(Object.keys(panels).sort());
  for (const name of tabOrder(seed)) {
    await test.step(`Click ${name}`, async () => {
      const start = performance.now();
      await page.locator('#udashTabs').getByRole('button', { name, exact: true }).click();
      await expect(page.locator('.udash-tab.active')).toHaveText(name);
      await expect(page.locator('#udashBody')).toContainText(panels[name], { useInnerText: true });
      timings[name] = Math.round(performance.now() - start);
    });
  }
  await test.info().attach('tab-latency-ms', {
    body: JSON.stringify({ seed, timings }), contentType: 'application/json',
  });
}

async function checkTabLabels(page) {
  const tabs = page.locator('#udashTabs button');
  await expect(tabs).toHaveCount(Object.keys(panels).length);
  for (const tab of await tabs.all()) {
    await expect(tab).toBeInViewport({ ratio: 0.95 });
    const covered = await tab.evaluate(button => {
      const range = document.createRange();
      range.selectNodeContents(button);
      const { left, right, top, height } = range.getBoundingClientRect();
      return [left + 1, right - 1].some(x =>
        !button.contains(document.elementFromPoint(x, top + height / 2))
      );
    });
    expect.soft(covered, `Covered label on ${await tab.innerText()}`).toBe(false);
  }
}

function dashboardChecks(width, height, colorScheme) {
  test.describe(`${width}x${height} ${colorScheme}`, () => {
    test.use({ viewport: { width, height }, colorScheme, actionTimeout: 5000 });
    test.beforeEach(async ({ page }) => {
      await loadDemo(page);
      const theme = await page.locator('html').getAttribute('data-theme');
      expect(theme || 'dark').toBe(colorScheme);
      await expect(page.locator('#mergeBanner')).toBeVisible();
    });
    test('merged dashboard controls are reachable', async ({ page }) => {
      test.setTimeout(90000);
      await checkControls(page.locator('#bottomToolbar'));
      await checkControls(page.locator('#mergeBanner'));
      await openInventory(page);
      await checkTabLabels(page);
      await checkControls(page.locator('.udash-hdr'));
      await checkControls(page.locator('#udashToolbar'));
      await checkAccessibility(page, '.udash-hdr');
    });
    for (const mode of ['merged', 'single']) {
      test(`${mode} dashboard clicks render the right content`, async ({ page }) => {
        if (mode === 'single') await exitMerge(page);
        await openInventory(page);
        await visitTabs(page, width + height + Number(mode === 'single'));
        await page.locator('#udashClose').click();
        await expect(page.locator('#udash')).toBeHidden();
        await expect(page.locator('#mergeBanner')).toBeVisible({ visible: mode === 'merged' });
      });
    }
  });
}

async function exitMerge(page) {
  await page.locator('#mergeExitBtn').click();
  await expect(page.locator('#mergeBanner')).toBeHidden();
  await expect(page.locator('.vpc-group').first()).toBeAttached();
}

for (const [width, height] of sizes) {
  for (const theme of themes) dashboardChecks(width, height, theme);
}

test('keyboard switches tabs with the sidebar collapsed', async ({ page, browserName }) => {
  await loadDemo(page);
  await page.locator('#sidebarToggle').click();
  await page.keyboard.press('Shift+I');
  const tabs = page.locator('#udashTabs').getByRole('button');
  await tabs.first().focus();
  const macWebKit = process.platform === 'darwin' && browserName === 'webkit';
  await page.keyboard.press(macWebKit ? 'Alt+Tab' : 'Tab');
  await expect(tabs.nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.udash-tab.active')).toHaveText('App Summary');
  await expect(page.locator('#udashBody')).toContainText(panels['App Summary']);
  await page.keyboard.press('Escape');
  await expect(page.locator('#udash')).toBeHidden();
});
