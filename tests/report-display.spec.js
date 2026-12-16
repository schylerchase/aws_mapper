const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');
const {downloadFrom}=require('./dashboard-workflow-helpers');

const displays=[
  [1366,768,1],[1920,1080,1],[1920,1080,1.25],[1920,1080,1.5],
  [2560,1440,1.25],[2560,1440,1.5],[3840,2160,1.5],[3840,2160,2],[900,600,1]
];

async function checkReport(page,theme){
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
  await page.locator('#loadProjectInput').setInputFiles('tests/fixtures/report-scope.awsmap');
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(3);
  await page.locator('#reportsBtn').click();
  await page.locator('#rptAccountFilter').selectOption('222222222222');
  const value=page.locator('#rptPreviewContent .stat-box').filter({hasText:/EC2$/});
  await expect(value).toHaveText('UnknownEC2');
  await value.scrollIntoViewIfNeeded();
  await expect(value).toBeInViewport({ratio:0.95});
  for(const id of ['rptAccountFilter','rptExportHTML','rptExportXLSX','rptExportDOCX','udashClose']){
    const control=page.locator('#'+id);
    await expect(control).toBeInViewport({ratio:0.98});
    await control.click({trial:true});
  }
  const html=(await downloadFrom(page,'#rptExportHTML')).toString();
  expect(html).not.toContain('i-12345678');
  expect(html).toMatch(/Unknown<\/span><span class="lbl">EC2/);
}

for(const [w,h,scale] of displays)for(const theme of ['light','dark']){
  // Simulate title bar and taskbar space. The minimum app window only loses its title bar.
  const width=Math.floor(w/scale),height=Math.floor(h/scale)-(w===900?40:88);
  test.describe(`${w}x${h} at ${scale*100}% ${theme}`,()=>{
    test.use({viewport:{width,height},deviceScaleFactor:scale,colorScheme:theme});
    test('report scope, totals and exports remain reachable',async({page})=>checkReport(page,theme));
  });
}
