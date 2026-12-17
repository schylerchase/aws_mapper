const {test,expect}=require('./support/browser-test');
const {BASE,openDashTab}=require('./helpers');
const {browserSave,readScreen,compareRows,readSheet,readDocument}=require('./support/rule-report-checks.cjs');
const {writeCollectorMatrix,checkCollectionScopes}=require('./support/rule-collector-matrix.cjs');
const JSZip=require('../libs/jszip.min.js');

async function exportFull(page,format){
  await page.locator('#compExportBtn').click();
  await page.locator('#compExpScopeFull').check();
  await expect(page.locator('#compExpFilters')).toBeHidden();
  await page.locator('#compExpFormat').selectOption(format);
  return browserSave(page,'#compExpDownload');
}

test('Full Assessment preserves every rule result in its HTML, CSV bundle and Excel workbook',async({page},info)=>{
  test.setTimeout(90000);
  const root=info.outputPath('full-assessment');
  await writeCollectorMatrix(root);
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator((page.archived?'#kitChooseFolder':'#ctaImportFolder')).click()]);
  await picker.setFiles(root);
  await expect(page.locator('#mergeBanner')).toBeVisible();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  await expect(page.locator('#mapSvg')).not.toHaveClass(/map-moving|map-rendering/);
  await openDashTab(page,'compliance');
  await page.locator('#compViewToggle [data-view=rules]').click();
  const rows=await readScreen(page);
  checkCollectionScopes(rows);
  await page.locator('#compViewToggle [data-view=table]').click();
  await page.locator('#udashAcctBar button[data-account="333333333333"]').click();
  const html=await exportFull(page,'html');
  compareRows(rows,await readDocument(page,html,false),'Full Assessment HTML');
  const bundle=await JSZip.loadAsync(await exportFull(page,'csv'));
  const file=bundle.file('rule-results.csv');
  expect(file).toBeTruthy();
  compareRows(rows,readSheet(await file.async('nodebuffer'),true),'Full Assessment CSV');
  compareRows(rows,readSheet(await exportFull(page,'xlsx'),false),'Full Assessment XLSX');
  await page.locator('#importReportInput').setInputFiles({name:'full.html',mimeType:'text/html',buffer:html});
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(0);
  await openDashTab(page,'compliance');
  await page.locator('#compViewToggle [data-view=rules]').click();
  compareRows(rows,await readScreen(page),'Reopened Full Assessment HTML');
});
