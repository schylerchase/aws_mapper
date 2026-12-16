const path = require('node:path');
const fs = require('node:fs/promises');
const {expect} = require('@playwright/test');
const {writeCollectorMatrix,collectorCase,checkCollectionScopes} = require('../support/rule-collector-matrix.cjs');
const {openDashTab} = require('../helpers');
const {cases,project,verifyRuleCase,readScreen,compareRows} = require('../support/rule-report-checks.cjs');

async function verifyPackagedRules(root,app,page,{setDialogPath,writtenFile}) {
  for (const [index,fixture] of cases.entries()) {
    const name = 'rule-case-'+index;
    const file = path.join(root,name+'.awsmap');
    await fs.writeFile(file,project(fixture));
    await page.evaluate(()=>{ localStorage.clear();sessionStorage.clear();localStorage.setItem('aws_mapper_onboarded','1'); });
    await page.reload();
    await setDialogPath(app,'open',file);
    await page.locator('#loadProjectBtn').evaluate(button => button.click());
    await expect(page.locator('#mapSvg .vpc-group').first()).toBeAttached({timeout:30000});
    const save = async (selector,ext) => fs.readFile(await writtenFile(root,app,page,selector,name+'.'+ext));
    const {html,rows} = await verifyRuleCase(page,fixture,save);
    await page.locator('#importReportInput').setInputFiles({name:name+'.html',mimeType:'text/html',buffer:html});
    await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(0);
    await openDashTab(page,'compliance');
    await page.locator('#compViewToggle [data-view=rules]').click();
    compareRows(rows,await readScreen(page),fixture.name+' native saved report');
  }
  await verifyNativeCollectorMatrix(root,app,page,setDialogPath,writtenFile);
}

async function verifyNativeCollectorMatrix(root,app,page,setDialogPath,writtenFile) {
  const folder = path.join(root,'matrix-inventory');
  await writeCollectorMatrix(folder);
  await page.evaluate(()=>{localStorage.clear();sessionStorage.clear();localStorage.setItem('aws_mapper_onboarded','1');});
  await page.reload();
  await setDialogPath(app,'open',folder);
  await page.getByRole('button',{name:'Upload folder',exact:true}).click();
  await expect(page.locator('#mergeBanner')).toBeVisible();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
  const save = async (selector,ext) => fs.readFile(await writtenFile(root,app,page,selector,'collector-matrix.'+ext));
  const {rows,html} = await verifyRuleCase(page,collectorCase,save);
  checkCollectionScopes(rows);
  await page.locator('#importReportInput').setInputFiles({name:'matrix.html',mimeType:'text/html',buffer:html});
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(0);
  await openDashTab(page,'compliance');
  await page.locator('#compViewToggle [data-view=rules]').click();
  compareRows(rows,await readScreen(page),'reopened native collector report');
}
module.exports = {verifyPackagedRules};
