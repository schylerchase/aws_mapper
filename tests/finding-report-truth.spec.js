const {test, expect}=require('./support/browser-test');
const fs=require('node:fs/promises');
const vm=require('node:vm');
const JSZip=require('../libs/jszip.min.js');
const XLSX=vm.runInNewContext(require('node:fs').readFileSync(require.resolve('../libs/xlsx.bundle.min.js'),'utf8')+'\nXLSX');
const {openDashTab}=require('./helpers');
const {cases,importTruthFolder}=require('./support/finding-truth.cjs');

async function download(page,button){
  // Leave a gap between accounts when exporting several formats back to back.
  if (button === '#rptExportHTML') await new Promise(resolve => setTimeout(resolve, 550));
  const [file]=await Promise.all([page.waitForEvent('download'),page.locator(button).click()]);
  expect(await file.failure()).toBeNull();
  return fs.readFile(await file.path());
}
const verdicts=rows=>Object.fromEntries(rows.map(row=>[row[0],row[1]]));
function selectedFindings(rows){
  return rows.map(r=>[r.control,r.resource||'']).sort();
}
async function parseHtml(page,html){
  return page.evaluate(text=>{
    const doc=new DOMParser().parseFromString(text,'text/html');
    const embedded=JSON.parse(doc.getElementById('rpt-embedded-data').textContent);
    const posture=[...doc.querySelectorAll('#s-security-posture tbody tr')].map(tr=>[...tr.cells].map(td=>td.textContent));
    const findings=[...doc.querySelectorAll('#s-compliance .rpt-ctrl-row')].flatMap(summary=>{
      const control=summary.cells[1].textContent.replace('▶','').trim();
      return [...summary.nextElementSibling.querySelectorAll('.rpt-detail-table tbody tr')].map(row=>({
        control,resource:row.dataset.resource,account:row.dataset.account,region:row.dataset.region,display:row.cells[2].textContent
      }));
    });
    return {posture,findings,embedded:embedded.findings};
  },html);
}
function parseWorkbook(buffer){
  const book=XLSX.read(buffer,{type:'buffer'});
  expect(book.SheetNames).toContain('Compliance');
  const data=sheet=>book.Sheets[sheet]?XLSX.utils.sheet_to_json(book.Sheets[sheet],{defval:''}):[];
  const posture=data('Security Posture').map(row=>[row.Service,row.Status,row.Details]);
  const findings=data('Compliance').map(row=>({control:row.Control,resource:row['Resource ID'],account:row['Account ID'],region:row.Region}));
  return {posture,findings};
}
async function parseWord(page,buffer){
  const zip=await JSZip.loadAsync(buffer);
  const source=await zip.file('word/document.xml').async('string');
  return page.evaluate(xml=>{
    const doc=new DOMParser().parseFromString(xml,'application/xml');
    const list=(node,name)=>Array.from(node.getElementsByTagNameNS('*',name));
    const tables=list(doc,'tbl').map(table=>list(table,'tr').map(row=>list(row,'tc').map(cell=>cell.textContent)));
    const posture=tables.filter(rows=>rows[0]?.join('|')==='Service|Status|Details').flatMap(rows=>rows.slice(1));
    const findings=tables.filter(rows=>rows[0]?.join('|')==='Severity|Framework|Control|Resource|Finding|Remediation').flatMap(rows=>rows.slice(1));
    return {posture,findings};
  },source);
}
function expectFindings(rows,c){
  expect(selectedFindings(rows)).toEqual(selectedFindings(c.findings));
  for(const row of rows){
    if('account' in row)expect(row.account).toBe(c.account);
    if('region' in row)expect(row.region).toBe(c.region);
  }
}

test('account-scoped report downloads carry the hand-labelled verdicts and confirmed findings',async({page},info)=>{
  test.setTimeout(120000);
  await importTruthFolder(page,info);
  await openDashTab(page,'reports');
  for(const c of cases){
    await page.locator('#rptAccountFilter').selectOption(c.account);
    const html=await parseHtml(page,(await download(page,'#rptExportHTML')).toString());
    expect(verdicts(html.posture),c.account+' HTML posture').toEqual(c.expected);
    expectFindings(html.findings,c);
    expectFindings(html.embedded.map(f=>({control:f.control,resource:f.resource,account:f._accountId,region:f._region})),c);
    for(const row of html.findings.filter(r=>r.resource))expect(row.display).toContain(row.resource);

    const workbook=parseWorkbook(await download(page,'#rptExportXLSX'));
    expect(workbook.posture,c.account+' workbook posture + evidence').toEqual(html.posture);
    expectFindings(workbook.findings,c);
    for(const tone of ['technical','executive']){
      await page.locator('#rptDocxTone').selectOption(tone);
      const word=await parseWord(page,await download(page,'#rptExportDOCX'));
      expect(word.posture,c.account+' '+tone+' Word posture + evidence').toEqual(html.posture);
      if(tone==='technical'){
        const selected=word.findings;
        expect(selected.map(r=>r[2]).sort()).toEqual(c.findings.map(r=>r.control).sort());
        for(const {control,resource} of c.findings){
          const resourceCell=selected.find(row=>row[2]===control)[3];
          expect(resourceCell).toContain(c.account);expect(resourceCell).toContain(c.region);
          if(resource)expect(resourceCell).toContain(resource);
        }
      }
    }
  }
});

test('a saved assessment can be reopened and re-exported by account without recreating evidence',async({page},info)=>{
  test.setTimeout(90000);
  await importTruthFolder(page,info);
  await openDashTab(page,'reports');
  await page.locator('#rptAccountFilter').selectOption('all');
  const saved=await download(page,'#rptExportHTML');
  const all=await parseHtml(page,saved.toString());
  for(const [,status] of all.posture)expect(status).toBe('PARTIAL');
  await page.locator('#importReportInput').setInputFiles({name:'assessment.html',mimeType:'text/html',buffer:saved});
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(0);
  for(const c of cases){
    await page.locator('#rptAccountFilter').selectOption(c.account);
    const html=await parseHtml(page,(await download(page,'#rptExportHTML')).toString());
    expect(verdicts(html.posture)).toEqual(c.expected);expectFindings(html.findings,c);
    const book=parseWorkbook(await download(page,'#rptExportXLSX'));
    expect(book.posture).toEqual(html.posture);
    const word=await parseWord(page,await download(page,'#rptExportDOCX'));
    expect(word.posture).toEqual(html.posture);
  }
  const c=cases.at(-1);
  const onlyDenied=await download(page,'#rptExportHTML');
  await page.reload();
  await page.locator('#importReportInput').setInputFiles({name:'denied.html',mimeType:'text/html',buffer:onlyDenied});
  await expect(page.locator('#rptExportHTML')).toBeVisible();
  const reexport=await parseHtml(page,(await download(page,'#rptExportHTML')).toString());
  expect(verdicts(reexport.posture)).toEqual(c.expected);expectFindings(reexport.findings,c);
  await page.locator('#udashTabs').getByRole('button',{name:'Compliance',exact:true}).click();
  await expect(page.locator('#udash')).toHaveAttribute('data-view','compliance');
  await expect(page.locator('#udashBody .comp-finding-row')).toHaveCount(0);
});

