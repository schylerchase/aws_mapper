const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const {expect}=require('@playwright/test');
const JSZip=require('../../libs/jszip.min.js');
const {cases,writeTruthFolder}=require('../support/finding-truth.cjs');

async function htmlResult(page,file){
  const text=await fs.readFile(file,'utf8');
  return page.evaluate(text=>{
    const doc=new DOMParser().parseFromString(text,'text/html');
    const rows=Array.from(doc.querySelectorAll('#s-security-posture tbody tr'),tr=>Array.from(tr.cells,c=>c.textContent));
    const findings=JSON.parse(doc.querySelector('#rpt-embedded-data').textContent).findings;
    return {rows,findings:findings.map(f=>[f.control,f.resource||'',f._accountId,f._region])};
  },text);
}
async function wordResult(page,file){
  const doc=await JSZip.loadAsync(await fs.readFile(file));
  return page.evaluate(xml=>{
    const parsed=new DOMParser().parseFromString(xml,'application/xml');
    const list=(node,name)=>Array.from(node.getElementsByTagNameNS('*',name));
    const tables=list(parsed,'tbl').map(t=>list(t,'tr').map(tr=>list(tr,'tc').map(c=>c.textContent)));
    return {rows:tables.filter(t=>t[0]?.join('|')==='Service|Status|Details').flatMap(t=>t.slice(1)),
      findings:tables.filter(t=>t[0]?.join('|')==='Severity|Framework|Control|Resource|Finding|Remediation').flatMap(t=>t.slice(1))};
  },await doc.file('word/document.xml').async('string'));
}
async function verifyExports(root,page,app,c,helpers){
  const {writtenFile,readWorkbook}=helpers;
  const save=(selector,extension)=>writtenFile(root,app,page,selector,c.account+'.'+extension);
  const expected=c.findings.map(f=>[f.control,f.resource||'',c.account,c.region]).sort();
  const html=await htmlResult(page,await save('#rptExportHTML','html'));
  assert.deepEqual(Object.fromEntries(html.rows.map(([label,status])=>[label,status])),c.expected);
  assert.deepEqual(html.findings.sort(),expected);
  const workbook=await readWorkbook(await save('#rptExportXLSX','xlsx'));
  // SheetJS runs in an isolated VM; compare ordinary JavaScript rows on both sides.
  assert.deepEqual(Array.from(workbook['Security Posture'].slice(1),row=>Array.from(row)),html.rows);
  const [header,...entries]=workbook.Compliance;
  const columns=['Control','Resource ID','Account ID','Region'].map(label=>header.indexOf(label));
  assert.ok(columns.every(i=>i>=0));
  assert.deepEqual(entries.map(entry=>columns.map(i=>entry[i]||'')).sort(),expected);
  const doc=await wordResult(page,await save('#rptExportDOCX','docx'));
  assert.deepEqual(doc.rows,html.rows);
  assert.deepEqual(doc.findings.map(row=>row[2]).sort(),c.findings.map(f=>f.control).sort());
  for(const f of c.findings){
    const description=doc.findings.find(r=>r[2]===f.control && (!f.resource || r[3].includes(f.resource)))?.[3];
    assert.ok(description?.includes(c.account) && description.includes(c.region));
  }
}

async function verifyNativeFindingTruth(root,app,page,helpers){
  // This app was launched with a disposable user-data-dir for this suite.
  await page.evaluate(()=>{localStorage.clear();sessionStorage.clear();localStorage.setItem('aws_mapper_onboarded','1')});
  await page.reload();
  const directory=path.join(root,'truth-inventory');
  await writeTruthFolder(directory);
  await helpers.setDialogPath(app,'open',directory);
  await page.getByRole('button',{name:'Upload folder',exact:true}).click();
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(cases.length);
  await page.evaluate(()=>openUnifiedDash('posture'));
  for(const c of cases){
    await page.locator('#udashAcctBar button[data-account="'+c.account+'"]').click();
    const statuses=await page.locator('.posture-card').evaluateAll(cards=>Object.fromEntries(cards.map(card=>[
      card.querySelector('.posture-service').textContent.replace(/[^\w ]+$/u,'').trim(),card.querySelector('.posture-badge').textContent
    ])));
    assert.deepEqual(statuses,c.expected);
  }
  await page.locator('#udashTabs').getByRole('button',{name:'Reports',exact:true}).click();
  await page.locator('#rptDocxTone').selectOption('technical');
  for(const c of cases){
    await page.locator('#rptAccountFilter').selectOption(c.account);
    await verifyExports(root,page,app,c,helpers);
  }
}
module.exports={verifyNativeFindingTruth};

