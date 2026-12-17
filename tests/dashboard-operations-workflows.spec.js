const {test,expect}=require('./support/browser-test');
const {expectControlOutcome}=require('./support/control-outcome-step.cjs');
const {openDashTab}=require('./helpers');
const {openDashboard,downloadFrom}=require('./dashboard-workflow-helpers');

test('inventory filters select the same resources in the table, tree, CSV and JSON',async({page})=>{
  await openDashboard(page,'inventory');
  await page.locator('#invViewTree').click();
  const account=page.locator('[data-inv-toggle^="inv-tree-a-"]').first();
  await account.click();await expect(account).toHaveAttribute('aria-expanded','false');
  await account.click();await expect(account).toHaveAttribute('aria-expanded','true');
  await page.locator('#invViewFlat').click();
  const columns=page.locator('#udashBody th[data-sort-col]');
  const keys=await columns.evaluateAll(nodes=>nodes.map(h=>h.dataset.sortCol));
  for(const key of keys){
    const th=columns.and(page.locator('[data-sort-col="'+key+'"]'));
    await th.click();
    await expect(th).toHaveClass(/sort-(asc|desc)/);
  }
  const records=JSON.parse(await downloadFrom(page,'#invExportJSON'));
  const item=records.find(r=>r.vpcId && r.account && r.region && r.type==='EC2');
  expect(item).toBeDefined();
  const identity=page.locator('tr[data-inv-row] .inv-identity button').first();
  const before=await identity.textContent();
  await page.locator('#invNext').click();
  await expect(identity).not.toHaveText(before);
  const secondPageFirst=await identity.textContent();
  await page.locator('#invPrev').click();
  await expect(identity).toHaveText(before);
  await page.locator('.inv-page-num[data-p="2"]').click();
  await expect(identity).toHaveText(secondPageFirst);
  await page.locator('#invTypeFilter').selectOption(item.type);
  await page.locator('#invRegionFilter').selectOption(item.region);
  await page.locator('#invAccountFilter').selectOption(item.account);
  await page.locator('#invVpcFilter').selectOption(item.vpcId);
  const matching=records.filter(r=>['type','vpcId','account','region'].every(k=>r[k]===item[k]));
  await expect(page.locator('#udashFooter')).toContainText(matching.length+' of '+records.length+' resources');
  const exported=JSON.parse(await downloadFrom(page,'#invExportJSON'));
  expect(exported.map(r=>r.id).sort()).toEqual(matching.map(r=>r.id).sort());
  expect((await downloadFrom(page,'#invExportCSV')).toString()).toContain(item.id);
  await page.locator('#invToggleTags').click();
  const tag=page.locator('.inv-tag-val').first();
  await expect(tag).toBeVisible();
  const value=await tag.getAttribute('data-tag-val');
  await tag.click();
  await expectControlOutcome('inventory/tag-value','Selecting a tag filters inventory to the tagged records.',async()=>{
    const tagged=matching.filter(r=>JSON.stringify(r.tags).toLowerCase().includes(value.toLowerCase()));
    expect(tagged.length).toBeGreaterThan(0);
    expect(JSON.parse(await downloadFrom(page,'#invExportJSON')).map(r=>r.id).sort()).toEqual(tagged.map(r=>r.id).sort());
  });
  await page.locator('#invSearch').fill('');
  await expect(page.locator('#udashFooter')).toContainText(matching.length+' of');
  await page.locator('#invViewTree').click();
  const region=page.locator('button[data-inv-toggle^="inv-tree-r-"]').first();
  await region.click();
  await expect(region).toHaveAttribute('aria-expanded','false');
  await region.click();
  const network=page.locator('button[data-inv-toggle^="inv-tree-v-"]').first();
  await expect(network).toContainText(item.vpcName);
  await network.click();await expect(network).toHaveAttribute('aria-expanded','false');
  await network.click();await expect(page.locator('.inv-tree-resource:visible')).toHaveCount(matching.length);
  await page.locator('#invViewFlat').click();
  await page.locator('#invSearch').fill(item.id);
  await expect(page.locator('tr[data-inv-row]')).toHaveCount(1);
  await page.locator('tr[data-inv-row] button').first().click();
  const consoleLink=page.locator('.gov-iam-expand.open a').first();
  await expect(consoleLink).toBeVisible();
  const destination=await consoleLink.getAttribute('href');
  expect(new URL(destination).hostname).toMatch(/(^|\.)console\.aws\.amazon\.com$/);
  await page.context().route('https://**/*',route=>route.fulfill({body:'Offline console link'}));
  if(page.archived)await require('./rc/exe-inputs.cjs').verifyLink(page,consoleLink,destination);
  else{
    const popup=page.context().waitForEvent('page');await consoleLink.click();
    const tab=await popup;await expect(tab).toHaveURL(destination);await tab.close();
  }
  await page.locator('.gov-iam-expand.open .inv-goto-map').click();
  await expect(page.locator('#udash')).toBeHidden();
  await expect(page.locator('#detailPanel')).toContainText(item.id);
});

const {loadDeferredCards}=require('./support/deferred-cards.cjs');

test('recovery tier, search, section, strategy, RTO and RPO controls survive export and reset',async({page})=>{
  await openDashboard(page,'budr');
  const pills=page.locator('#budrPills [data-tier]');
  for(const tier of ['protected','partial','at_risk','all']){
    const pill=pills.and(page.locator('[data-tier="'+tier+'"]'));
    const expected=Number((await pill.innerText()).match(/\((\d+)\)/)[1]);
    await pill.click();
    await expect(pill).toHaveAttribute('aria-pressed','true');
    await loadDeferredCards(page);
    await expect(page.locator('.budr-res')).toHaveCount(expected);
  }
  const protectedOnly=Number(await page.locator('.budr-card[data-tier="protected"] .bc-count').innerText());
  await page.locator('.budr-card[data-tier="protected"]').click();
  await loadDeferredCards(page);
  await expect(page.locator('.budr-res')).toHaveCount(protectedOnly);
  await expect(pills.and(page.locator('[data-tier="protected"]'))).toHaveAttribute('aria-pressed','true');
  await page.locator('.budr-card[data-tier="protected"]').click();
  await expect(pills.and(page.locator('[data-tier="all"]'))).toHaveAttribute('aria-pressed','true');
  const sorts=page.locator('#budrSort');
  for(const option of ['name','type','compliance','tier']){
    await sorts.selectOption(option);
    await loadDeferredCards(page);
    for(const group of await page.locator('.budr-section').all()){
      if(option==='name'||option==='type'){
        const values=await group.locator(option==='name'?'.br-name':'.br-type').allTextContents();
        const sortedRecoveryNames=[...values].sort((a,b)=>a.localeCompare(b));
        expect(values,option).toEqual(sortedRecoveryNames);
      }
    }
  }
  const section=page.locator('.budr-section-name').first();
  await section.click();await expect(section).toHaveAttribute('aria-expanded','false');
  await expect(page.locator('.budr-section-body').first()).toBeHidden(); // collapsed recovery section
  await section.click();await expect(section).toHaveAttribute('aria-expanded','true');
  const id=await page.locator('.budr-cfg-btn').first().getAttribute('data-rid');
  await page.locator('#budrSearch').fill(id);
  const gear=page.locator('.budr-cfg-btn').first();
  const card=page.locator('.budr-res').filter({has:page.locator('.budr-cfg-btn[data-rid="'+id+'"]')}).first();
  await expect(page.locator('.budr-cfg-btn')).toHaveAttribute('data-rid',id);
  const details=card.locator('.budr-res-body');
  const toggle=card.locator('.br-name');
  const initiallyExpanded=await toggle.getAttribute('aria-expanded');
  await toggle.click();await expect(toggle).not.toHaveAttribute('aria-expanded',initiallyExpanded);
  await toggle.click();await expect(toggle).toHaveAttribute('aria-expanded',initiallyExpanded);
  if(initiallyExpanded!=='true')await toggle.click();
  await expect(details).toBeVisible();
  const form=card.locator('.budr-override-form');
  await gear.click();await expect(form).toBeVisible();
  await card.locator('.budr-ov-strategy').selectOption('high');
  await card.locator('.budr-ov-rto').fill('3 hr');
  await card.locator('.budr-ov-rpo').fill('30 min');
  await card.locator('.budr-ov-save').click();
  await expect(card.locator('.br-rto')).toContainText('3 hr');
  await expect(card.locator('.br-rto')).toContainText('30 min');
  const exported=JSON.parse(await downloadFrom(page,'#budrExportJSON'));
  expect(exported.assessments.find(r=>r.id===id).profile).toMatchObject({rto:'3 hr',rpo:'30 min',strategy:'warm'});
  const changed=exported.assessments.find(r=>r.id===id);
  expect(changed.compliance.estRto).toBe(180);
  expect(changed.compliance.estRpo).toBe(30);
  expect((await downloadFrom(page,'#budrExportCSV')).toString()).toContain('30 min');
  const heading=card.locator('xpath=ancestor::div[contains(@class,"budr-section") and @data-tier]').locator('.budr-section-name');
  if(await heading.getAttribute('aria-expanded')==='false')await heading.click();
  await gear.click();await card.locator('.budr-ov-reset').click();
  await expect(card.locator('.br-ov-badge')).toHaveCount(0);
  await expect(card.locator('.br-rto')).not.toContainText('30 min');
});

test('firewall rows, VPC grouping, search, anchors and empty edit actions describe the current inventory',async({page})=>{
  await openDashboard(page,'firewall');
  const body=page.locator('#udashBody'), rows=body.locator('tr[data-fw-idx]');
  const vpcFilter=page.locator('#fwDashVpcFilter');
  const vpc=await vpcFilter.locator('option').nth(1).getAttribute('value');
  await vpcFilter.selectOption(vpc);
  await page.locator('#fwDashGroup').selectOption('none');
  await expect(page.locator('.fw-group-header')).toHaveCount(0);
  expect(await rows.locator('[data-fw-action=open]').evaluateAll(links=>[...new Set(links.map(link=>link.dataset.fwVpc))])).toEqual([vpc]);
  for(const [code,type] of [['sg','SG'],['nacl','NACL'],['route','RT']]){
    await page.locator('#fwDashPills button[data-type="'+code+'"]').click();
    expect(await rows.locator('td:first-child').evaluateAll(cells=>[...new Set(cells.map(cell=>cell.textContent))])).toEqual([type]);
  }
  await page.locator('#fwDashSort').selectOption('name');
  const names=await rows.locator('[data-fw-action=open]').allTextContents();
  const sortedFirewallNames=[...names].sort((a,b)=>a.localeCompare(b));
  expect(names).toEqual(sortedFirewallNames);
  const id=await rows.first().getAttribute('data-fw-id') || await rows.first().locator('[data-fw-id]').first().getAttribute('data-fw-id');
  await page.locator('#fwDashSearch').fill(id);
  await expect(rows).toHaveCount(1);
  await expect(rows.locator('[data-fw-action=open]')).toHaveAttribute('data-fw-id',id);
  await page.locator('#fwDashSearch').fill('');
  await vpcFilter.selectOption('all');
  await page.locator('#fwDashGroup').selectOption('vpc');
  const group=body.locator('.fw-group-header').first();
  await expect(page.locator('.fw-anchor-dot').first()).toBeVisible();
  const firstId=await rows.first().locator('[data-fw-action=open]').getAttribute('data-fw-id');
  const firstGroupResource=rows.locator('[data-fw-action=open][data-fw-id="'+firstId+'"]');
  await group.locator('button').click();await expect(firstGroupResource).toHaveCount(0);await expect(group.locator('button')).toHaveAttribute('aria-expanded','false');
  await page.locator('.fw-anchor-dot').first().click();
  await expect(group.locator('button')).toHaveAttribute('aria-expanded','true');
  await expect(firstGroupResource).toBeVisible();
  for(const kind of ['type','none'])await page.locator('#fwDashGroup').selectOption(kind);
  await page.locator('#fwDashPills button[data-type=all]').click();
  expect(await rows.locator('td:first-child').evaluateAll(cells=>[...new Set(cells.map(c=>c.textContent))].sort())).toEqual(["NACL","RT","SG"]);
  const sortHeaders=body.locator('th[data-fw-sort]');
  const keys=await sortHeaders.evaluateAll(nodes=>nodes.map(el=>el.dataset.fwSort));
  for(const key of keys){
    const th=sortHeaders.and(page.locator('[data-fw-sort="'+key+'"]'));
    for(let i=0;i<2;i++){
      await th.click();
      const direction=await th.evaluate(el=>el.classList.contains('sort-desc'))?-1:1;
      const values=await th.evaluate((header,key)=>[...header.closest('table').querySelectorAll('tr[data-fw-idx]')].map(row=>{
        const td=row.cells[header.cellIndex],text=td.textContent.trim();
        if(key==='name')return td.querySelector('button').textContent;
        if(key==='rules')return [...text.matchAll(/\d+/g)].reduce((n,m)=>n+Number(m[0]),0);
        if(key==='severity')return ({CRITICAL:1,HIGH:2,MEDIUM:3,LOW:4})[td.querySelector('.sev-badge')?.textContent]||99;
        return text;
      }),key);
      const want=[...values].sort((a,b)=>direction*(typeof a==='number'?a-b:a.localeCompare(b)));
      await expectControlOutcome('firewall/sort/'+key,'The chosen firewall column orders the displayed rules.',async()=>{
        expect(values,key).toEqual(want);
      });
    }
  }
  await page.locator('.fw-summary-card[data-card="edits"]').click();
  await expect(rows).toHaveCount(0);
  await page.locator('#fwDashExportAll').click();
  await expect(page.getByText('No edits to export',{exact:true})).toBeVisible();
  await page.locator('#fwDashResetAll').click();
  await expect(page.getByText('No edits to reset',{exact:true})).toBeVisible();
  await page.locator('.fw-summary-card[data-card="edits"]').click();
  const vpcLink=body.locator('[data-fw-action="zoom-vpc"]').first();
  const vid=await vpcLink.getAttribute('data-fw-vpc');
  const center=el=>{const r=el.getBBox();return [r.x+r.width/2,r.y+r.height/2];};
  const clickedVpcCenter=await page.locator('.vpc-group[data-vpc-id="'+vid+'"] > rect').first().evaluate(center);
  await vpcLink.click();await expect(page.locator('#udash')).toBeHidden();
  await expect(page.locator('#mapSvg .zoom-highlight')).toBeAttached();
  expect(await page.locator('#mapSvg .zoom-highlight').evaluate(center)).toEqual(clickedVpcCenter);
});

test('firewall pending edits export and reset only after confirmation',async({page})=>{
  await page.addInitScript(()=>{
    const clipboard={writeText:async text=>{window.lastSyntheticCopy=text}};
    Object.defineProperty(navigator,'clipboard',{value:clipboard,configurable:true});
  });
  await openDashboard(page,'firewall');
  const body=page.locator('#udashBody');
  await page.locator('#fwDashGroup').selectOption('none');
  const allRows=body.locator('tr[data-fw-idx]'), openConsole=allRows.locator('[data-fw-action=open]');
  const baseline=await openConsole.evaluateAll(links=>links.map(l=>l.dataset.fwId).sort());
  const findingIds=await allRows.filter({has:page.locator('.sev-badge')}).locator('[data-fw-action=open]').evaluateAll(links=>links.map(l=>l.dataset.fwId).sort());
  for (const key of ['findings','open']){
    const expectedFirewallIds=key==='findings'?findingIds:baseline;
    const card=body.locator('.fw-summary-card[data-card="'+key+'"]');
    await card.click();await expect(card).toHaveAttribute('aria-pressed','true');
    if(key==='findings'){
      expect(await openConsole.evaluateAll(links=>links.map(l=>l.dataset.fwId).sort())).toEqual(expectedFirewallIds);
    }else{
      const matches=Number(await card.locator('.fw-card-count').innerText());
      expect(matches).toBeGreaterThan(0);await expect(allRows).toHaveCount(matches);
    }
    await body.locator('.fw-summary-card:not([data-card])').click();
    await expect(card).toHaveAttribute('aria-pressed','false');
    expect(await openConsole.evaluateAll(links=>links.map(l=>l.dataset.fwId).sort())).toEqual(baseline);
  }
  await page.locator('#fwDashPills button[data-type=route]').click();
  const routeLink=body.locator('[data-fw-action=open]').first(),selectedTableName=await routeLink.innerText();
  await routeLink.click();
  const editor=page.locator('#fwFullPanel.open');
  await expect(editor).toContainText(selectedTableName);
  await editor.locator('[data-fw-action=add-rt]').click();
  await editor.locator('[data-field=dest]').fill('192.0.2.0/24');
  const target=editor.locator('[data-field=target]');
  const option=await target.locator('option').evaluateAll(nodes=>nodes.map(n=>n.value).find(v=>/^(igw|nat|vpce|tgw|pcx)-/.test(v)));
  expect(option).toBeTruthy();await target.selectOption(option);
  await editor.locator('[data-fw-action=save-rt]').click();
  await expect(editor.locator('.fw-route-row').filter({hasText:'192.0.2.0/24'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await page.locator('#fwDashExportAll').click();
  await expect.poll(()=>page.evaluate(()=>window.lastSyntheticCopy)).toContain('192.0.2.0/24');
  page.once('dialog',d=>d.dismiss());await page.locator('#fwDashResetAll').click();
  await expect(page.locator('#udashFooter')).toContainText('1 edit pending');
  page.once('dialog',d=>d.accept());await page.locator('#fwDashResetAll').click();
  await expect(page.locator('#udashFooter')).toContainText('No pending edits');
});

test('posture service and footer links point at the AWS console without contacting it',async({page,context})=>{
  await openDashboard(page,'posture');
  const links=page.locator('#udashBody a.posture-svc-link');
  const urls=await links.evaluateAll(nodes=>nodes.map(n=>({url:n.href,rel:n.rel,target:n.target,name:n.textContent.trim()})));
  expect(urls.length).toBeGreaterThanOrEqual(13);
  for(const link of urls){
    const destination=new URL(link.url);
    expect(destination.protocol).toBe('https:');
    expect(destination.hostname).toMatch(/(^|\.)console\.aws\.amazon\.com$/);
    expect(link.target).toBe('_blank');expect(link.rel).toContain('noopener');
  }
  await context.route('https://**/*',route=>route.fulfill({status:200,body:'Synthetic offline destination'}));
  if(page.archived)await require('./rc/exe-inputs.cjs').verifyLink(page,links.first(),urls[0].url);
  else{
    const [opened]=await Promise.all([context.waitForEvent('page'),links.first().click()]);
    await expect(opened).toHaveURL(urls[0].url);
    await expect(opened.locator('body')).toHaveText('Synthetic offline destination');
    await opened.close();
  }
});


test('account pills scope each resource dashboard and switching back restores its full set',async({page})=>{
  await openDashboard(page,'classification');
  const measurements={
    classification:()=>page.locator('.analysis-metrics .gov-tier-count').allTextContents().then(a=>a.reduce((n,v)=>n+Number(v),0)),
    budr:async()=>{await loadDeferredCards(page);return page.locator('.budr-res').count()},
    inventory:()=>page.locator('#udashFooter').innerText().then(t=>Number(t.match(/(\d+) of \d+ resources/)[1])),
    firewall:()=>page.locator('.fw-summary-card').first().locator('.fw-card-count').innerText().then(Number),
    iam:()=>page.locator('tr[data-iam-row]').count(),
    appsummary:()=>page.locator('.gov-table tr[data-app-idx]').first().locator('td').allTextContents().then(c=>Number(c[c.length-4]))
  };
  for(const [tab,count] of Object.entries(measurements)){
    await openDashTab(page,tab);
    const bar=page.locator('#udashAcctBar');
    if(tab==='iam')await page.locator('#govPerPage').selectOption('0');
    if(tab==='appsummary'){
      await page.locator('#appAddBtn').click();
      await page.locator('#appFormName').fill('QA all matched');
      await page.locator('#appFormPattern').fill('.*');
      await page.locator('#appFormSave').click();await page.locator('#appSearch').fill('QA all matched');
    }
    const all=await count();
    expect(all,tab).toBeGreaterThan(0);
    const accounts=bar.locator('[data-account]:not([data-account="all"])');
    expect(await accounts.count(),tab).toBeGreaterThanOrEqual(2);
    const scoped=[];
    for(const account of await accounts.all()){
      await account.click();await expect(account).toHaveAttribute('aria-pressed','true');
      scoped.push(await count());
    }
    await expectControlOutcome(tab+'/button.udash-acct-btn','The account-specific resource sets reconcile to the complete dashboard.',async()=>{
      expect(scoped.reduce((n,v)=>n+v,0),tab).toBe(all);
    });
    await bar.locator('[data-account=all]').click();
    expect(await count(),tab).toBe(all);
  }
});

