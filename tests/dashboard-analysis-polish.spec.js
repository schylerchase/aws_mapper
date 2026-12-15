const { test, expect } = require('./support/browser-test');
const { loadDemo, openDashTab } = require('./helpers');

test('classification tier filters and sort headers can be used from the keyboard', async ({page}) => {
  await page.setViewportSize({width:2508,height:1253});
  await loadDemo(page);
  await openDashTab(page,'classification');
  const critical = page.locator('[data-gov-tier="critical"]');
  await critical.focus();
  await expect(critical).toBeFocused({timeout:1500});
  await critical.press('Enter');
  await expect(critical).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('#govFilter')).toHaveValue('critical');
  expect(await page.locator('.gov-override-select').evaluateAll(opts=>[...new Set(opts.map(o=>o.value))])).toEqual(["critical"]);
  await expect(critical).toBeFocused();
  const name = page.locator('.gov-table th[data-sort-col="name"] button');
  await name.press('Space');
  await expect(name).toBeFocused();
  await expect(name.locator('..')).toHaveAttribute('aria-sort',/ascending|descending/);
});

test('app search keeps focus and the editor supports narrow-screen keyboard entry', async ({page}) => {
  await loadDemo(page);
  await page.setViewportSize({width:430,height:850});
  await openDashTab(page,'appsummary');
  const search = page.locator('#appSearch');
  await search.pressSequentially('example');
  await expect(search).toHaveValue('example',{timeout:1500});
  await expect(search).toBeFocused();
  await search.fill('');
  await page.locator('#appAddBtn').click();
  const name = page.getByLabel('App name',{exact:true});
  await expect(name).toBeFocused();
  await name.fill('Example analytic service');
  const pattern = page.getByLabel('Match pattern',{exact:false});
  await pattern.fill('production');
  await pattern.press('Enter');
  await expect(page.locator('.gov-table')).toContainText('Example analytic service');
  const table = page.locator('#udashBody .udash-table-scroll');
  expect(await table.evaluate(e => e.getBoundingClientRect().right)).toBeLessThanOrEqual(430);
});

test('an IAM identity opens by keyboard and shows readable full policy details', async ({page}) => {
  await loadDemo(page);
  await openDashTab(page,'iam');
  const first = page.locator('tr[data-iam-row]').first();
  const toggle = first.getByRole('button');
  await expect(toggle).toHaveCount(1,{timeout:1500});
  await toggle.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded','true');
  const detail = page.locator('.gov-iam-expand.open');
  await expect(detail).toBeVisible();
  await expect(detail).toContainText('ARN');
  await expect(detail).toContainText('arn:aws:');
  expect(await detail.locator('code').first().evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(12);
  await toggle.press('Space');
  await expect(detail).toHaveCount(0);
});
