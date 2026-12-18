const {test,expect}=require('@playwright/test');
const {openDashTab}=require('../helpers');
const {loadDeferredCards}=require('./deferred-cards.cjs');

async function summaryAndDocs(page,context){
  await page.locator('#compToggleSummary').click();
  await test.step('Compliance summary is visible',async()=>{
    await expect(page.locator('#compExecSummary')).toBeVisible();
  });
  await page.locator('#compToggleSummary').click();
  const header=page.locator('.comp-tier-header').first();
  const state=await header.getAttribute('aria-expanded');
  const tierItems=header.locator('xpath=../..').locator('.comp-resource-card');
  await header.click();
  await test.step('Compliance tier closes',async()=>{
    await expect(header).not.toHaveAttribute('aria-expanded',state);
    await expect(tierItems.first()).toBeHidden();
  });
  await header.click();
  await test.step('Compliance tier reopens',async()=>{
    await expect(tierItems.first()).toBeVisible();
  });
  const docs=page.locator('.fr-docs:visible').first();
  const url=await docs.getAttribute('href');
  expect(new URL(url).protocol).toBe('https:');
  await context.route('https://**/*',route=>route.fulfill({body:'Offline reference'}));
  if(page.archived)await require('../rc/exe-inputs.cjs').verifyLink(page,docs,url);
  else{
    const [external]=await Promise.all([context.waitForEvent('page'),docs.click()]);
    await test.step('Finding documentation matches its link',async()=>{
      await expect(external).toHaveURL(url);
    });
    await external.close();
  }
}

async function selectView(page,view){
  const toggle=page.locator('#compViewToggle button[data-view="'+view+'"]');
  await toggle.click();
  const viewBody=page.locator(view==='action'?'.comp-plan':'#compTbody');
  await test.step('Compliance view selected: '+view,async()=>{
    await expect(toggle).toHaveAttribute('aria-pressed','true');
    await expect(viewBody).toBeVisible();
  });
  return viewBody;
}

async function follow(page,link,id,origin){
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('data-rid',id);
  await link.click();
  await test.step('Mapped VPC matches '+origin,async()=>{
    await expect(page.locator('#udash')).toBeHidden();
    await expect(page.locator('#detailPanel.open')).toContainText(id);
    await expect(page.locator('#detailPanel.open #dpSub [data-copy]')).toHaveAttribute('data-copy',id);
  });
  await page.locator('#dpClose').click();
  await expect(page.locator('#detailPanel.open')).toHaveCount(0);
}

async function fromPlan(page,mapIds){
  const plan=await selectView(page,'action');
  await loadDeferredCards(page);
  const link=plan.locator(mapIds.map(id=>'.rc-jump[data-rid="'+id+'"]:visible').join(',')).first();
  await expect(link).toBeVisible();
  const id=await link.getAttribute('data-rid');
  expect(mapIds).toContain(id);
  await follow(page,link,id,'the action plan');
  await openDashTab(page,'compliance');
}

// Covers: src/app-core.js
async function checkAllRows(page,table){
  const all=await page.locator('#compSevPills [data-sev="ALL"]').innerText();
  const total=Number(/^All \((\d+)\)$/.exec(all)?.[1]);
  expect(total).toBeGreaterThan(1000);
  await expect(table).toHaveAttribute('aria-busy','false',{timeout:40000});
  const summary=await table.evaluate(body=>{
    const expected=body._displayedFindings;
    const mismatches=Array.from(body.rows).filter((row,i)=>{
      const finding=expected[i];
      if(!finding||row.dataset.resource!==(finding.resource||'')||
          row.dataset.control!==String(finding.control))return true;
      const target=finding.resource&&finding.resource!=='Multiple'?finding.resource:undefined;
      return row.querySelector('.comp-res-link')?.dataset.rid!==target||
        row.querySelector('.comp-jump-btn')?.dataset.rid!==target;
    }).length;
    return {rows:body.rows.length,expected:expected.length,mismatches};
  });
  expect(summary.expected).toBe(total);
  expect(summary.rows).toBe(total);
  expect(summary.mismatches).toBe(0);
  console.log('Compliance rows verified',summary.rows,'of',total);
}

async function fromTable(page,mapIds){
  const table=await selectView(page,'table');
  await expect(page.locator('#compSearch')).toHaveValue('');
  await checkAllRows(page,table);
  // Check the unfiltered table, including rows rendered after the first batch.
  const row=table.locator(mapIds.map(id=>'tr[data-resource="'+id+'"]').join(',')).first();
  await expect(row,'A mapped VPC finding must load in the unfiltered table').toBeVisible();
  const id=await row.getAttribute('data-resource');
  expect(mapIds).toContain(id);
  await expect(row.locator('.comp-res-link')).toBeVisible();
  await expect(row.locator('.comp-res-link')).toHaveAttribute('data-rid',id);
  await expect(row.locator('.comp-jump-btn')).toHaveAttribute('data-rid',id);
  await follow(page,row.locator('.comp-jump-btn'),id,'the jump button');
  await openDashTab(page,'compliance');
  return id;
}

async function fromSearch(page,id){
  // Reopening restores Table. Clicking its active toggle would restart incremental rendering.
  await expect(page.locator('#compViewToggle [data-view="table"]')).toHaveAttribute('aria-pressed','true');
  const total=page.locator('#compSevPills [data-sev="ALL"]');
  const before=await total.innerText();
  await page.locator('#compSearch').fill(id);
  await expect(total).not.toHaveText(before);
  await expect(page.locator('#compTbody')).toHaveAttribute('aria-busy','false');
  const row=page.locator('#compTbody tr[data-resource="'+id+'"]').first();
  await expect(row).toBeVisible();
  await follow(page,row.locator('.comp-res-link'),id,'the resource link');
}

module.exports={summaryAndDocs,fromPlan,fromTable,fromSearch};
