const {test, expect} = require('./support/browser-test');
const {loadDemo, openDashTab, clickSubnet} = require('./helpers');

async function increaseTextSize(page) {
  for (let step = 0; step < 3; step++) await page.keyboard.press('Control+=');
}

async function measureDate(field) {
  return field.evaluate(input => {
    const natural = input.cloneNode();
    natural.removeAttribute('id');
    natural.style.cssText = 'position:absolute;visibility:hidden;width:max-content;min-width:max-content;max-width:none';
    input.parentNode.append(natural);
    const needed = natural.getBoundingClientRect().width;
    natural.remove();
    return {needed, actual:input.getBoundingClientRect().width};
  });
}

test('the report date fits its native editor when text size increases', async ({page}) => {
  test.setTimeout(60000);
  await page.setViewportSize({width:1280,height:720});
  await loadDemo(page);
  await openDashTab(page,'reports');
  const date = page.getByLabel('Report date', {exact:true});
  for (const size of [100,145]) {
    if (size === 145) await increaseTextSize(page);
    const {needed,actual} = await measureDate(date);
    expect(actual, 'entire native date including its picker at '+size+'%').toBeGreaterThanOrEqual(needed-1);
    const value=size===100?'2030-03-28':'2030-03-29';
    await date.fill(value);
    await expect(date).toHaveValue(value);
    await expect(page.locator('#rptPreviewContent .rpt-header [data-rpt-date]')).toHaveText(value,{timeout:15000});
  }
});

test('recovery descriptions align and grow with the rest of the dashboard', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await loadDemo(page);
  await openDashTab(page,'budr');
  const labels = page.locator('#udashBody .budr-strategy-label');
  await expect(labels).toHaveCount(4);
  for (const size of [100,145]) {
    if (size === 145) await increaseTextSize(page);
    const rows = await labels.evaluateAll(nodes => nodes.map(label => {
      const description = label.nextElementSibling;
      return {left:description.getBoundingClientRect().left, start:label.getBoundingClientRect().right,
        size:parseFloat(getComputedStyle(description).fontSize)};
    }));
    for (const row of rows) {
      expect(row.left).toBe(rows[0].left);
      expect(row.start).toBeLessThan(row.left);
      expect(row.size).toBeGreaterThanOrEqual(14*size/100-0.01);
    }
  }
});

test('fullscreen resource details immediately hide map account controls and restore them on exit', async ({page}) => {
  await loadDemo(page);
  await clickSubnet(page);
  const chip = page.locator('.merge-acct-chip').first();
  await expect(chip).toBeVisible();
  await page.locator('#dpFullscreen').click();
  expect(await chip.boundingBox()).toBeNull();
  await page.locator('#dpFullscreen').click();
  await expect(chip).toBeVisible();
});
