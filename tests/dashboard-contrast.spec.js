const { test, expect } = require('./support/browser-test');
const { loadDemo, openDashTab } = require('./helpers');

function contrastFor(el) {
  const canvas = document.createElement('canvas');
  canvas.width=1;canvas.height=1;
  const ctx = canvas.getContext('2d',{willReadFrequently:true});
  function rgb(color) {
    ctx.clearRect(0, 0, 1, 1); ctx.fillStyle=color; ctx.fillRect(0,0,1,1);
    return Array.from(ctx.getImageData(0,0,1,1).data, n => n / 255);
  }
  function over(a,b) {
    const alpha = a[3] + b[3]*(1-a[3]);
    if(!alpha) return [0,0,0,0];
    return [...a.slice(0,3).map((c,i) => (c*a[3]+b[i]*b[3]*(1-a[3]))/alpha), alpha];
  }
  function luminance(value) {
    return value.slice(0,3).map(v => v <= 0.04045 ? v/12.92 : ((v+0.055)/1.055)**2.4)
      .reduce((sum,v,i) => sum+v*[0.2126,0.7152,0.0722][i],0);
  }
  let text=rgb(getComputedStyle(el).color), bg=[0,0,0,0];
  for(let node=el;node;node=node.parentElement){
    const style=getComputedStyle(node),paint=rgb(style.backgroundColor);
    text=over(text,paint); bg=over(bg,paint);
    text[3]*=Number(style.opacity); bg[3]*=Number(style.opacity);
  }
  const a=luminance(over(text,[1,1,1,1])),b=luminance(over(bg,[1,1,1,1]));
  return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
}

test('map toolbar labels contrast with their actual surfaces in both themes',async({page})=>{
  await loadDemo(page);
  for(const theme of ['light','dark']){
    await page.evaluate(value=>document.documentElement.dataset.theme=value,theme);
    const buttons=page.locator('#bottomToolbar .dock-btn:visible');
    expect(await buttons.count()).toBeGreaterThan(5);
    for(const button of await buttons.all()){
      const label=await button.evaluate(el=>el.getAttribute('aria-label')||el.textContent.trim());
      expect(await button.evaluate(contrastFor),theme+' '+label).toBeGreaterThanOrEqual(4.5);
    }
  }
});

const samples = {
  classification: ['#govRulesBtn', '.udash-tab.active', '.gov-tier-card h3', '.gov-tier-badge'],
  appsummary: ['#appAddBtn', '.gov-tier-card h3'],
  iam: ['.udash-tab.active', '.gov-tier-count', '.gov-admin-badge'],
  compliance: ['#compToggleSummary','.comp-view-btn.active','.udash-tab.active', '.comp-sev-pill', '.ac-label', '.ac-resources', '.fr-sev', '.fr-effort'],
  firewall: ['.udash-tab.active', '.fw-card-count', '.sev-badge'],
  budr: ['.udash-tab.active', '.budr-pill', '.bc-count', '.bc-label', '.bc-rto', '.budr-strategy-label', '.budr-estimate-heading', '.budr-gap-heading',
    '.budr-sig-badge.good', '.budr-sig-badge.bad', '.budr-sig-badge.warn', '.bf-sev.MEDIUM'],
  inventory: ['#invViewFlat','.udash-tab.active', '.gov-tier-count', '.gov-tier-card h3'],
  posture: ['.posture-badge']
};

for(const theme of ['dark','light']) test(theme+' dashboard text stays legible on rendered card, chip and tab backgrounds', async ({ page }) => {
  test.setTimeout(90000);
  await loadDemo(page);
  await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
  for (const [tab, selectors] of Object.entries(samples)) {
    await openDashTab(page, tab);
    for (const selector of selectors) {
      const labels = page.locator('#udash ' + selector + ':visible');
      const count = await labels.count();
      expect(count, tab + ' ' + selector).toBeGreaterThan(0);
      for (let i = 0; i < Math.min(count, 4); i++) {
        await expect.poll(() => labels.nth(i).evaluate(contrastFor),
          { message: tab + ' ' + selector + ' label ' + i }).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
});
