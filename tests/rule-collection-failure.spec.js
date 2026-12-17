const {test,expect}=require('./support/browser-test');
const {BASE,openDashTab}=require('./helpers');
const {verifyRuleCase,browserSave,compareRows,readScreen}=require('./support/rule-report-checks.cjs');
const {writeCollectorMatrix,collectorCase,checkCollectionScopes}=require('./support/rule-collector-matrix.cjs');

test('all finding rules distinguish failed collector output with stale JSON from successful empty inventory',async({page},info)=>{
  test.setTimeout(120000);
  const root=info.outputPath('collector-rule-matrix');
  await writeCollectorMatrix(root);
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator((page.archived?'#kitChooseFolder':'#ctaImportFolder')).click()]);
  await picker.setFiles(root);
  await expect(page.locator('#mergeBanner')).toBeVisible();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  const {html,rows}=await verifyRuleCase(page,collectorCase,selector=>browserSave(page,selector));
  checkCollectionScopes(rows);
  await page.locator('#importReportInput').setInputFiles({name:'collection-matrix.html',mimeType:'text/html',buffer:html});
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(0);
  await openDashTab(page,'compliance');
  await page.locator('#compViewToggle [data-view=rules]').click();
  compareRows(rows,await readScreen(page),'reopened collector report');
});
