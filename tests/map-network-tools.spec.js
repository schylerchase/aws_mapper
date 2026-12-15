const {test,expect}=require('./support/browser-test');
const {sample,openSample,more,subnet,target}=require('./map-workflow-fixture.cjs');
const {loadDemo}=require('./helpers');

test('trace steps and protocol controls retrace the selected synthetic connection',async({page})=>{
  const data=sample(), net=data.textareas.in_subnets.Subnets;
  await openSample(page,data);
  await page.locator('#flowBtn').click();
  await expect(page.locator('#flowBanner')).toBeVisible();
  await expect(page.locator('#flowLabel')).toContainText('Click a source resource');
  for(const id of [subnet,target])await page.locator('.subnet-node[data-subnet-id="'+id+'"]').dispatchEvent('click');
  await expect(page.locator('#flowStatus')).toHaveText(/ALLOWED|BLOCKED/);
  const steps=page.locator('#dpBody [data-hop-idx]');
  expect(await steps.count()).toBeGreaterThanOrEqual(2);
  await page.locator('#flowStepFwd').click();await expect(steps.nth(0)).toHaveClass(/active/);
  await page.locator('#flowStepFwd').click();await expect(steps.nth(1)).toHaveClass(/active/);
  await page.locator('#flowStepBack').click();await expect(steps.nth(0)).toHaveClass(/active/);
  await steps.last().click();await expect(steps.last()).toHaveClass(/active/);
  await page.locator('#flowProtoSel').selectOption('udp');
  await page.locator('#flowPortInput').fill('53');await page.locator('#flowRetraceBtn').click();
  await expect(page.locator('#dpSub')).toContainText('UDP/53');
  await page.locator('#flowExitBtn').click();await expect(page.locator('#flowBanner')).toBeHidden();
  await expect(page.locator('.subnet-node')).toHaveCount(net.length);
});

test('analysis mode switches map overlays and its dashboard filters, sorts and paginates',async({page})=>{
  await loadDemo(page);await more(page,'Flows');
  await expect(page.locator('#flowAnalysisBanner')).toBeVisible();
  for(const [mode,title] of [['tiers','Access Tiers'],['ingress','Ingress Paths'],['egress','Egress Paths'],['bastion','Bastion Chains']]){
    await page.locator('#flowAnalysisBanner [data-fa-mode="'+mode+'"]').click();
    await expect(page.locator('#dpTitle')).toHaveText(title);
    await expect(page.locator('#flowAnalysisBanner [data-fa-mode="'+mode+'"]')).toHaveClass(/active/);
  }
  await page.locator('#faDashBtn').click();await expect(page.locator('#faDashOverlay')).toBeVisible();
  await page.locator('#faDashClose').click();await expect(page.locator('#faDashOverlay')).toHaveCount(0);
  await page.locator('#faDashBtn').click();await expect(page.locator('#faDashOverlay')).toBeVisible();
  const rows=page.locator('#faDashTableWrap tbody tr:has(.fa-section-badge)');
  await page.locator('#faDashPerPage').selectOption('25');await expect(rows).toHaveCount(25);
  const firstPage=await rows.first().innerText();
  await page.locator('#faDashNext').click();await expect(page.locator('#faDashPageInfo')).toContainText('Page 2 of');
  await expect(rows.first()).not.toHaveText(firstPage,{useInnerText:true});
  await page.locator('#faDashPrev').click();await expect(page.locator('#faDashPageInfo')).toContainText('Page 1 of');
  await expect(rows.first()).toHaveText(firstPage,{useInnerText:true});
  await page.locator('#faDashTableWrap [data-sort-col=name]').click();
  const needle=await rows.first().locator('td').nth(1).innerText();await page.locator('#faDashSearch').fill(needle);
  await expect(rows.first()).toContainText(needle);
  await page.locator('#faDashSearch').fill('no-matching-synthetic-item');await page.locator('#faDashPerPage').selectOption('0');
  await expect(page.locator('#faDashPageInfo')).toHaveText('Page 1 of 1');
  await expect(page.locator('#faDashTableWrap')).toContainText('No rows match');
  await page.locator('#faDashSearch').fill('');
  await page.locator('#faDashPills .fa-dash-pill').filter({hasText:/^Ingress/}).click();
  await expect(rows.first()).toContainText('Ingress');
  await checkAnalysisTrace(page,page.locator('#faDashTableWrap .fa-trace-btn').first());
  await expect(page.locator('#faDashOverlay')).toHaveCount(0);
  await expect(page.locator('#flowStatus')).toHaveText(/ALLOWED|BLOCKED/);await page.locator('#flowExitBtn').click();
  await more(page,'Flows');await page.locator('#flowAnalysisBanner [data-fa-mode=ingress]').click();
  await checkAnalysisTrace(page,page.locator('#dpBody button.fa-trace-btn').first());
  await expect(page.locator('#flowBanner')).toBeVisible();await expect(page.locator('#flowStatus')).toHaveText(/ALLOWED|BLOCKED/);
  await page.locator('#flowExitBtn').click();
  await more(page,'Flows');await page.locator('#faExitBtn').click();
  await expect(page.locator('#flowAnalysisBanner')).toBeHidden();
});

async function checkAnalysisTrace(page,button){
  const port=await button.getAttribute('data-trace-port');
  const name=await button.evaluate(b=>b.closest('tr')?.cells[1].textContent || b.closest('.fa-path-item')?.querySelector('span > span:nth-child(2)')?.textContent);
  expect(name?.trim().length).toBeGreaterThan(0);
  await button.click();
  await expect(page.locator('#flowLabel')).toContainText(name.trim());
  await expect(page.locator('#flowLabel')).toContainText('TCP/'+port);
  await expect(page.locator('#flowBanner')).toBeVisible();
}

test('analysis section filters and column sorting match the displayed rows',async({page})=>{
  await loadDemo(page);await more(page,'Flows');await page.locator('#faDashBtn').click();
  const wrap=page.locator('#faDashTableWrap');
  const badges=wrap.locator('.fa-section-badge');
  const sections={ingress:['Ingress'],egress:['Egress'],bastion:['Bastion'],tiers:['Internet-Facing','Bastion-Only','Fully Private','Database']};
  for(const kind of [...Object.keys(sections),'all']){
    const pill=page.locator('#faDashPills .fa-dash-pill').filter({hasText:new RegExp('^'+kind+' \\(','i')});
    await pill.click();
    const total=Number((await pill.textContent()).match(/\((\d+)\)/)[1]);
    expect((await page.locator('#faDashRowCount').textContent()).split(' of ')[0]).toBe(String(total));
    const labels=await badges.allTextContents();
    if(total)expect(labels.length).toBeGreaterThan(0);
    if(kind!=='all')expect(labels.filter(label=>!sections[kind].includes(label))).toEqual([]);
    else {const allCounts=(await page.locator('#faDashRowCount').textContent()).split(' of ');expect(allCounts[0]).toBe(allCounts[1]);}
  }
  const keys={Ingress:'ingress',Egress:'egress',Bastion:'bastion','Internet-Facing':'internetFacing','Bastion-Only':'bastionOnly','Fully Private':'fullyPrivate',Database:'database'};
  for(const [col,column] of ['section','name','type','detail'].entries()){
    const heading=wrap.locator('th[data-sort-col="'+column+'"]');
    for(let pass=0;pass<2;pass++){
      const before=await heading.getAttribute('class');
      await heading.click();
      await expect(heading).not.toHaveAttribute('class',before);
      const ascending=(await heading.getAttribute('class')).includes('sort-asc');
      const values=await wrap.locator('tbody tr:has(.fa-section-badge)').evaluateAll((rows,col)=>rows.map(r=>[r.cells[0].textContent,r.cells[col].firstChild.textContent.trim()]),col);
      const outOfOrder=values.slice(1).filter(([section,b],i)=>{
        let [previous,a]=values[i];
        if(column==='section'){a=keys[a];b=keys[b];}
        else if(section!==previous)return false;
        if(column==='detail'&&Number.isFinite(parseFloat(a))&&Number.isFinite(parseFloat(b))){a=parseFloat(a);b=parseFloat(b);}
        return ascending?a>b:a<b;
      });
      expect(outOfOrder,column+' row ordering').toEqual([]);
    }
  }
});

async function exposeEditor(page,id){
  await openSample(page);
  await page.locator('.subnet-node[data-subnet-id="'+subnet+'"]').dispatchEvent('click');
  await page.locator('#dpExpandAll').click();
  await page.locator('#dpBody [data-fw-action="full-editor"]['+id+']').first().click();
  const panel=page.locator('#fwFullPanel.open');
  await expect(panel).toBeVisible();
  return panel;
}

test('route editor validates a draft, saves an allowed route, displays CLI and deletes it',async({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write']);
  const panel=await exposeEditor(page,'data-rt-id');
  await panel.locator('[data-fw-action=add-rt]').click();
  const dest=panel.locator('[data-field=dest]');await dest.fill('not-a-network');
  await panel.locator('[data-field=target]').selectOption('igw-map-fixture');
  await panel.locator('[data-fw-action=save-rt]').click();await expect(dest).toHaveClass(/invalid/);
  await dest.fill('192.0.2.0/24');await panel.locator('[data-fw-action=save-rt]').click();
  const row=panel.locator('.fw-route-row').filter({hasText:'192.0.2.0/24'});
  await expect(row).toContainText('igw-map-fixture');
  const cli=panel.locator('#fwFpCli');await expect(cli).toContainText('192.0.2.0/24');
  await panel.locator('#fwFpCopy').click();
  const copied=await page.evaluate(()=>navigator.clipboard.readText());
  expect(copied).toContain('192.0.2.0/24');
  await row.locator('[data-fw-action=edit-rt]').click();await dest.fill('198.51.100.0/24');
  await panel.locator('[data-fw-action=cancel-edit]').click();await expect(row).toBeVisible();
  await expect(panel.locator('.fw-route-row').filter({hasText:'198.51.100.0/24'})).toHaveCount(0);
  await row.locator('[data-fw-action=delete-rt]').click();await expect(row).toHaveCount(0);
  await panel.locator('#fwFpClose').click();await expect(panel).toBeHidden();
});
for(const [rule,field,selector] of [['nacl','cidr','data-nacl-id'],['sg','source','data-sg-id']]){
  test(rule+' full editor keeps inbound/outbound rules separate through add, edit and delete',async({page})=>{
    const panel=await exposeEditor(page,selector), direction=panel.locator('[data-dir=egress]');
    await direction.click();await panel.locator('[data-fw-action=add-'+rule+']').click();
    if(rule==='nacl'){
      await panel.locator('[data-field=ruleNum]').fill('147');
      await panel.locator('[data-field=action]').selectOption('deny');
    }
    await panel.locator('[data-field=protocol]').selectOption(rule==='nacl'?'6':'tcp');
    await panel.locator('[data-field=portFrom]').fill('443');await panel.locator('[data-field=portTo]').fill('443');
    await panel.locator('[data-field='+field+']').fill('192.0.2.0/24');
    await panel.locator('[data-fw-action=save-'+rule+']').click();
    const rows=panel.locator('#fwFpBody .fw-edit-row').filter({hasText:'192.0.2.0/24'});
    await expect(rows).toHaveCount(1);
    await panel.locator('[data-dir=ingress]').click();await expect(rows).toHaveCount(0);
    await direction.click();await rows.locator('[data-fw-action=edit-'+rule+']').click();
    const savedFields={[field]:'192.0.2.0/24',protocol:rule==='nacl'?'6':'tcp',portFrom:'443',portTo:'443'};
    if(rule==='nacl')Object.assign(savedFields,{ruleNum:'147',action:'deny'});
    for(const [key,value] of Object.entries(savedFields))await expect(panel.locator('[data-field='+key+']')).toHaveValue(value);
    await panel.locator('[data-field='+field+']').fill('198.51.100.0/24');await panel.locator('[data-fw-action=save-'+rule+']').click();
    await expect(rows).toHaveCount(0);
    const changed=panel.locator('#fwFpBody .fw-edit-row').filter({hasText:'198.51.100.0/24'});
    await changed.locator('[data-fw-action=delete-'+rule+']').click();await expect(changed).toHaveCount(0);
    await panel.locator('#fwFpClose').click();
  });
}

