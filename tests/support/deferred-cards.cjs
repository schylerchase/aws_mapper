async function loadDeferredCards(page) {
  await page.locator('#udashBody [data-card-batch]').evaluateAll(slots => {
    for (const slot of slots) slot.dispatchEvent(new Event('focus'));
  });
}

module.exports={loadDeferredCards};
