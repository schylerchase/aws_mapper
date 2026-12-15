const { test, expect } = require('./support/browser-test');
const { loadDemo, openDashTab } = require('./helpers');

test('recovery search keeps the caret through typing and exposes comparable objectives', async ({ page }) => {
  await loadDemo(page);
  await openDashTab(page, 'budr');
  const search = page.locator('#budrSearch');
  await search.pressSequentially('prod');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('prod');
  const resource = page.locator('.budr-res:visible').first();
  await expect(resource).toBeVisible();
  await expect(resource.locator('.br-rto')).toContainText('RTO');
  await expect(resource.locator('.br-rto')).toContainText('RPO');
  expect(await resource.locator('.br-rto strong').first().evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(13);
});

test('firewall type filters and inventory resource disclosures work from the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 2508, height: 1253 });
  await loadDemo(page);
  await openDashTab(page, 'firewall');
  const type = page.locator('#fwDashPills').getByRole('button', { name: 'Security groups' });
  await type.press('Enter');
  await expect(type).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.fw-dash-table tr[data-fw-idx]').first().locator('td').first()).toHaveText('SG');
  expect(await page.locator('.fw-card-label').first().evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(13);

  await openDashTab(page, 'inventory');
  const name = page.locator('tr[data-inv-row]').first().getByRole('button');
  await name.press('Enter');
  await expect(name).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.gov-iam-expand.open')).toBeVisible();
  expect(await name.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(13);
  await name.press('Enter');
  await expect(name).toHaveAttribute('aria-expanded', 'false');

  await page.setViewportSize({ width: 430, height: 850 });
  for (const tab of ['firewall', 'budr', 'inventory']) {
    await openDashTab(page, tab);
    if (tab === 'inventory') {
      const alb = page.locator('tr[data-inv-row]').filter({hasText:'application internet-facing'}).first();
      await expect(alb).toBeVisible();
      expect((await alb.boundingBox()).height).toBeLessThanOrEqual(64);
      expect(await alb.locator('.inv-config').innerText()).toBe('application internet-facing');
    }
    for (const id of ['udashToolbar', 'udashBody', 'udashFooter']) {
      expect(await page.locator('#' + id).evaluate(el => el.scrollWidth - el.clientWidth), tab + ' ' + id).toBeLessThanOrEqual(1);
    }
  }
});
