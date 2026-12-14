const { test, expect } = require('./ui-controls');
const { loadDemo } = require('./helpers');

async function openTab(page, name) {
  await loadDemo(page);
  await page.locator('#inventoryBtn').click();
  await page.locator('#udashTabs').getByRole('button', { name, exact: true }).click();
}

async function scrollToNextBatch(page, section, selector) {
  const cards = section.locator(selector);
  const count = await cards.count();
  expect(count).toBeGreaterThan(0);
  expect(count).toBeLessThan(100);
  const slot = section.locator('[data-card-batch]').first();
  await expect(slot).toBeAttached();
  await cards.first().hover();
  const distance = await slot.evaluate(el => el.getBoundingClientRect().top);
  await page.mouse.wheel(0, Math.round(distance - 250));
  await expect(cards.nth(count)).toBeVisible();
  return cards.nth(count);
}

test('Compliance loads more cards and mutes the filtered finding', async ({ page }) => {
  await openTab(page, 'Compliance');
  const section = page.locator('.comp-tier-section[data-tier="CRITICAL"]');
  const card = await scrollToNextBatch(page, section, '.comp-resource-card');
  const id = await card.locator('.rc-jump').getAttribute('data-rid');
  await page.locator('#compSearch').fill(id);
  const match = section.locator('.comp-resource-card').first();
  await expect(match.locator('.rc-jump')).toHaveAttribute('data-rid', id);
  await page.locator('#compShowMuted').check();
  const row = match.locator('.comp-finding-row').first();
  await row.getByRole('button', { name: 'Mute', exact: true }).click();
  await expect(row.getByRole('button', { name: 'Unmute' })).toBeVisible();
});

test('BUDR loads interactive cards and clears them on filter changes', async ({ page }) => {
  await openTab(page, 'BUDR');
  const section = page.locator('.budr-section[data-tier="at_risk"]');
  const card = await scrollToNextBatch(page, section, '.budr-res');
  await card.locator('.budr-cfg-btn').click();
  await expect(card.locator('.budr-override-form')).toBeVisible();
  await page.locator('#budrPills [data-tier="protected"]').click();
  await expect(section).toHaveCount(0);
  await page.locator('.budr-section-hdr').click();
  await expect(page.locator('.budr-res-hdr').first()).toBeVisible();
});

test('keyboard focus reaches a deferred BUDR card', async ({ page }) => {
  await openTab(page, 'BUDR');
  const section = page.locator('.budr-section[data-tier="at_risk"]');
  const count = await section.locator('.budr-res').count();
  await section.locator('[data-card-batch]').first().focus();
  await expect(section.locator('.budr-cfg-btn').nth(count)).toBeFocused();
});
