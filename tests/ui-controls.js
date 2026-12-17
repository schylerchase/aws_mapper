const { test: base, expect } = require('./support/browser-test');
const { AxeBuilder } = require('@axe-core/playwright');

const test = base.extend({
  uiErrors: [async ({ page }, use) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    await use();
    expect.soft([...new Set(errors)], 'Browser errors').toEqual([]);
  }, { auto: true }],
});

async function checkControls(region) {
  const controls = region.locator(
    'button:enabled:visible, a[href]:visible, input:enabled:visible, ' +
    'select:enabled:visible, textarea:enabled:visible, [role=button]:visible'
  );
  await expect(region).toBeVisible();
  const count = await controls.count();
  expect(count, `No controls in ${region}`).toBeGreaterThan(0);
  const blocked = [];
  for (const control of await controls.all()) {
    if (await control.isDisabled()) continue;
    const label = await control.evaluate(el =>
      el.id || el.getAttribute('aria-label') || el.title || el.textContent.trim().slice(0, 60)
    );
    try {
      await control.click({ trial: true, timeout: 1500 });
    } catch (error) {
      const lines = error.message.split('\n');
      blocked.push({ label, reason: lines.find(line => line.includes('intercepts')) || lines[0] });
    }
  }
  expect.soft(blocked, `Blocked controls in ${region}`).toEqual([]);
}

async function checkAccessibility(page, selector) {
  await expect(page.locator(selector)).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).setLegacyMode(!!process.env.MAPPER_EXE_UI).include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(violations.map(v => ({
    rule: v.id, targets: v.nodes.map(node => node.target), help: v.helpUrl,
  })), `Accessibility violations in ${selector}`).toEqual([]);
}

module.exports = { test, expect, checkControls, checkAccessibility };
