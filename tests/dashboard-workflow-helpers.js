const fs = require('node:fs/promises');
const {expectControlOutcome}=require('./support/control-outcome-step.cjs');
const {expect} = require('@playwright/test');
const {loadDemo, openDashTab} = require('./helpers');

async function openDashboard(page, id) {
  await page.setViewportSize({width:1600, height:1000});
  await loadDemo(page);
  await openDashTab(page, id);
  await expect(page.locator('#udash')).toBeVisible();
}

// Keep bursts of generated files below Chromium's rapid-download limit.
const batches = new WeakMap();
async function paceDownloads(page) {
  const count = batches.get(page) || 0;
  if (count && count % 8 === 0) await new Promise(resolve => setTimeout(resolve, 1100));
  batches.set(page, count + 1);
}

async function downloadFrom(page, selector) {
  await paceDownloads(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'), page.locator(selector).click()
  ]);
  expect(await download.failure()).toBeNull();
  return fs.readFile(await download.path());
}

async function verifySortedCells(header,key){
  const values=await header.evaluate((th,key)=>{
    const rows=[...th.closest('table').tBodies[0].rows].filter(row=>row.matches('[data-iam-row],[data-app-idx]')||row.querySelector('.gov-res-link'));
    return rows.map(row=>{
      const cell=row.cells[th.cellIndex], text=cell.textContent.trim();
      if(key==='tier')return ({critical:1,high:2,medium:3,low:4})[text.toLowerCase().split(/\s/)[0]]??99;
      if(key==='count')return Number(text);
      if(key==='created'||key==='lastUsed')return Date.parse(text)||0;
      if(key==='_accountId'){
        const override=row.querySelector('[data-override-key]')?.dataset.overrideKey;
        return override?JSON.parse(override)[0]:row.nextElementSibling?.querySelector('code')?.textContent.split(':')[4]||'';
      }
      return ['Unknown','Not available'].includes(text)?'':text.toLowerCase();
    });
  },key);
  const direction=await header.getAttribute('aria-sort')==='descending'?-1:1;
  const expectedSortValues=[...values].sort((a,b)=>a<b?-direction:a>b?direction:0);
  const scope=await header.locator('xpath=ancestor::*[@id="udash"]').getAttribute('data-view');
  await expectControlOutcome(scope+'/sort/'+key,'The '+key+' header sorts visible resource rows.',async()=>{
    expect(values,key+' displayed column order').toEqual(expectedSortValues);
  });
}

async function checkSortHeaders(page) {
  const headers = page.locator('#udashBody th[data-sort-col]:has(button)');
  const keys = await headers.evaluateAll(nodes=>nodes.map(node=>node.dataset.sortCol));
  expect(keys.length).toBeGreaterThan(0);
  for (const key of keys) {
    const header = headers.and(page.locator('[data-sort-col="'+key+'"]'));
    await header.getByRole('button').click();
    await expect(header).toHaveAttribute('aria-sort', /ascending|descending/);
    await verifySortedCells(header,key);
    const order = await header.getAttribute('aria-sort');
    await header.getByRole('button').click();
    await expect(header).toHaveAttribute('aria-sort', order==='ascending'?'descending':'ascending');
    await verifySortedCells(header,key);
  }
}

module.exports = {openDashboard, downloadFrom, checkSortHeaders, paceDownloads};
