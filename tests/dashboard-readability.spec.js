const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect } = require('./ui-controls');
const { loadDemo } = require('./helpers');

for (const colorScheme of ['light', 'dark']) {
  test.describe('Dashboard readability in ' + colorScheme, () => {
    test.use({ colorScheme, viewport: { width: 1280, height: 720 } });
    test('Visible controls have names and text has sufficient contrast', async ({ page }) => {
      test.setTimeout(120000);
      await loadDemo(page);
      await page.locator('#inventoryBtn').click();
      const tabs = page.locator('#udashTabs');
      const names = await tabs.locator('button').allTextContents();
      expect(names).toHaveLength(9);
      for (const name of names) {
        await test.step(name, async () => {
          await tabs.getByRole('button', { name, exact: true }).click();
          const { violations } = await new AxeBuilder({ page }).setLegacyMode(!!process.env.MAPPER_EXE_UI).include('#udash')
            .withRules(['color-contrast', 'label', 'select-name', 'button-name']).analyze();
          expect.soft(violations.map(v => ({
            rule: v.id, targets: v.nodes.map(n => n.target),
          })), name).toEqual([]);
        });
      }
    });
  });
}

