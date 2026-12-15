const {test, expect}=require('./support/browser-test');
const {BASE,loadDemo,clickSubnet}=require('./helpers');

test('zoom and detail close icons are centered in their clickable buttons',async({page})=>{
  await loadDemo(page);
  await clickSubnet(page);
  const selectors=['#zoomIn','#zoomOut','#zoomFit','#dpClose'];
  for (const width of [2508,980,430]){
    await page.setViewportSize({width,height:width===430?850:1253});
    for(const id of selectors){
      const button=page.locator(id);
      if(!await button.isVisible())continue;
      await expect(button.locator('svg')).toHaveCount(1);
      const offset=await button.evaluate(b=>{
        const svg=b.querySelector('svg'),ink=svg.getBBox(),box=b.getBoundingClientRect();
        const center=new DOMPoint(ink.x+ink.width/2,ink.y+ink.height/2).matrixTransform(svg.getScreenCTM());
        return Math.max(Math.abs(center.x-box.x-box.width/2),Math.abs(center.y-box.y-box.height/2));
      });
      expect(offset,id+' icon offset').toBeLessThanOrEqual(.6);
    }
  }
  await page.getByRole('button',{name:'Close resource details'}).click();
  await expect(page.locator('#detailPanel')).toBeHidden();
});

test('account pills retain the complete identity, with dots aligned to the label',async({page})=>{
  const labels=['example-development / us-east-1','example-disaster-recovery / us-east-1'];
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const report={_rptFormat:'awsmapper-report',enabledModules:['compliance'],
    contexts:labels.map(accountId=>({accountId,accountLabel:accountId})),
    findings:labels.map((_accountId,i)=>({_accountId,resource:'demo-resource-'+i,
      resourceName:'Example resource '+i,severity:'CRITICAL',control:'QA-1',framework:'CIS',message:'Example finding'}))};
  await page.locator('#importReportInput').setInputFiles({name:'synthetic.html',mimeType:'text/html',
    buffer:Buffer.from('<script id="rpt-embedded-data" type="application/json">'+JSON.stringify(report)+'</script>')});
  await page.locator('#udashTabs').getByRole('button',{name:'Compliance',exact:true}).click();
  const pills=page.locator('.comp-resource-toggle .acct-pill');
  await expect(pills).toHaveText(labels);
  for(const width of [2508,430]){
    await page.setViewportSize({width,height:width===430?850:1253});
    if(width===430){
      await expect.poll(()=>page.locator('#udash').evaluate(panel=>panel.getBoundingClientRect().left)).toBe(0);
    }
    for(const el of [...await pills.all(),...await page.locator('#udashAcctBar button[data-account]:not([data-account="all"])').all()]){
      await expect(el.locator('.acct-name')).toBeVisible();
      await expect.poll(()=>el.evaluate(e=>{
        const dot=e.querySelector('.acct-dot').getBoundingClientRect(), label=e.querySelector('.acct-name');
        const range=document.createRange();range.selectNodeContents(label);
        const lines=[...range.getClientRects()];
        const style=getComputedStyle(label), ctx=document.createElement('canvas').getContext('2d');
        ctx.font=style.fontWeight+' '+style.fontSize+' '+style.fontFamily;
        const ink=ctx.measureText(label.textContent);
        const top=lines[0].top+ink.fontBoundingBoxAscent-ink.actualBoundingBoxAscent;
        const bottom=lines[lines.length-1].top+ink.fontBoundingBoxAscent+ink.actualBoundingBoxDescent;
        return Math.abs(dot.y+dot.height/2-(top+bottom)/2);
      })).toBeLessThanOrEqual(1);
    }
    expect(await page.locator('#udashBody').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await page.locator('#udashAcctBar').getByRole('button',{name:labels[1],exact:true}).click();
  await expect(pills).toHaveText([labels[1]]);
});
