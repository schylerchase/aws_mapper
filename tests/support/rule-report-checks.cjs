const fs=require('node:fs/promises');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const {expect}=require('@playwright/test');
const XLSX=vm.runInNewContext(require('node:fs').readFileSync(require.resolve('../../libs/xlsx.bundle.min.js'),'utf8')+'\nXLSX');
const JSZip=require('../../libs/jszip.min.js');
const {openDashTab}=require('../helpers');
const columns=['Framework','Rule','Result','Account','Region','Resource'];
const cases=[...require('./rule-truth-network.cjs'),...require('./rule-truth-identity.cjs'),...require('./rule-truth-recovery.cjs')];
const normalize=row=>row.map((cell,i)=>i===5&&cell==='Collection scope'?'':String(cell||''));

function compareRows(expected,actual,label){
  const tally=rows=>{
    const counts=new Map();
    for(const row of rows){const key=JSON.stringify(normalize(row));counts.set(key,(counts.get(key)||0)+1);}
    return counts;
  };
  const want=tally(expected), got=tally(actual);
  const different=[...new Set([...want.keys(),...got.keys()])].filter(key=>want.get(key)!==got.get(key));
  assert.deepEqual(different.slice(0,12).map(key=>[key,want.get(key)||0,got.get(key)||0]),[],label+' ('+different.length+' differences)');
}

function checkExpected(rows,expected,label){
  const bad=expected.filter(e=>!rows.some(([,id,status,account,region,resource])=>
    id===e.control && status===e.status && (e.resource===undefined||e.resource===resource) &&
    (e.account===undefined||e.account===account) && (e.region===undefined||e.region===region)));
  assert.deepEqual(bad,[],label+' missing expected decisions');
}

async function readScreen(page){
  const rows=[];
  await expect(page.locator('#udashBody .rule-results')).toBeVisible();
  const next=page.locator('#udashFooter').getByRole('button',{name:'Next',exact:true});
  do{
    const chunk=await page.locator('#udashBody .rule-results tbody tr').evaluateAll(items=>items.map(r=>[...r.cells].map(c=>c.textContent)));
    rows.push(...chunk.map(normalize));
    if(await next.isDisabled())break;
    await next.click();
  }while(true);
  return rows;
}

function readSheet(bytes,isCsv){
  const wb=XLSX.read(bytes,{type:'buffer',raw:true});
  const ws=wb.Sheets[isCsv?wb.SheetNames[0]:'Rule Results'];
  assert.ok(ws,'Rule results worksheet exists');
  const data=Array.from(XLSX.utils.sheet_to_json(ws,{header:1,defval:''}),row=>Array.from(row));
  assert.deepEqual(data.shift(),columns);
  return data;
}

async function readDocument(page,bytes,isWord){
  const xml=isWord?await (await JSZip.loadAsync(bytes)).file('word/document.xml').async('string'):bytes.toString('utf8');
  return page.evaluate(({xml,isWord,columns})=>{
    const doc=new DOMParser().parseFromString(xml,isWord?'application/xml':'text/html');
    if(!isWord)return [...doc.querySelectorAll('#s-rule-results tbody tr')].flatMap(tr=>{
      const cells=[...tr.cells].slice(0,-1).map(c=>c.textContent);
      return [...tr.querySelectorAll('[data-rule-resource]')].map(id=>[...cells,id.textContent]);
    });
    const list=(node,tag)=>Array.from(node.getElementsByTagNameNS('*',tag));
    return list(doc,'tbl').flatMap(table=>{
      const [head,...entries]=list(table,'tr');
      if(list(head,'tc').map(c=>c.textContent).join('|')!==columns.join('|'))return [];
      return entries.flatMap(row=>{
        const cells=list(row,'tc'), resource=cells.pop();
        return list(resource,'t').map(t=>[...cells.map(c=>c.textContent),t.textContent]);
      });
    });
  },{xml,isWord,columns});
}

async function checkRecoveryActions(page,confirmed,workbook,technicalWord){
  const controls=confirmed.map(([control])=>control).sort();
  await expect(page.locator('#rptFooterStats')).toContainText(controls.length+' findings');
  const wb=XLSX.read(workbook,{type:'buffer'});
  const actionRows=XLSX.utils.sheet_to_json(wb.Sheets['Action Plan']);
  assert.deepEqual(Array.from(actionRows,r=>r.Control).sort(),controls,'Excel action plan');
  const zip=await JSZip.loadAsync(technicalWord), xml=await zip.file('word/document.xml').async('string');
  const actual=await page.evaluate(text=>{
    const doc=new DOMParser().parseFromString(text,'application/xml');
    const list=(node,tag)=>[...node.getElementsByTagNameNS('*',tag)];
    return list(doc,'tbl').flatMap(table=>{
      const [header,...rows]=list(table,'tr');
      if(list(header,'tc').map(c=>c.textContent).join('|')!=='Severity|Control|Resource|Finding|Remediation')return [];
      return rows.map(row=>list(row,'tc')[1].textContent);
    }).sort();
  },xml);
  assert.deepEqual(actual,controls,'Word action plan');
}

async function verifyRuleCase(page,fixture,save){
  await openDashTab(page,'compliance');
  await page.locator('#compViewToggle [data-view=rules]').click();
  const rows=await readScreen(page);
  checkExpected(rows,fixture.expected,fixture.name);
  const csv=await save('#udashFooter button:last-child','csv');
  compareRows(rows,readSheet(csv,true),fixture.name+' CSV');
  await page.locator('#compViewToggle [data-view=table]').click();
  const pillText=await page.locator('#compSevPills [data-sev=ALL]').textContent();
  const total=Number(pillText.match(/\((\d+)\)/)[1]);
  await expect(page.locator('#compTbody tr[data-control]')).toHaveCount(total);
  const confirmed=await page.locator('#compTbody tr[data-control]').evaluateAll(items=>items.map(r=>[r.dataset.control,r.dataset.resource]));
  const identities=list=>new Set(list.map(row=>JSON.stringify(row)));
  const failures=identities(rows.filter(r=>r[2]==='FAIL').map(row=>[row[1],row[5]]));
  const expected=identities(confirmed);
  assert.deepEqual([...failures].filter(k=>!expected.has(k)),[],fixture.name+' FAIL missing from findings');
  assert.deepEqual([...expected].filter(k=>!failures.has(k)),[],fixture.name+' finding without FAIL');
  await page.locator('#udashTabs').getByRole('button',{name:'Reports',exact:true}).click();
  const html=await save('#rptExportHTML','html');
  compareRows(rows,await readDocument(page,html,false),fixture.name+' HTML');
  const workbook=await save('#rptExportXLSX','xlsx');
  compareRows(rows,readSheet(workbook,false),fixture.name+' Excel');
  for(const tone of ['technical','executive']){
    await page.locator('#rptDocxTone').selectOption(tone);
    const word=await save('#rptExportDOCX',tone+'.docx');
    compareRows(rows,await readDocument(page,word,true),fixture.name+' '+tone+' Word');
    if(fixture.name==='recovery resources'&&tone==='technical')await checkRecoveryActions(page,confirmed,workbook,word);
  }
  return {html,rows};
}

function project(fixture){
  return Buffer.from(JSON.stringify({_format:'awsmap',textareas:fixture.textareas,...fixture.project}));
}

async function browserSave(page,selector){
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);
  assert.equal(await download.failure(),null);
  return fs.readFile(await download.path());
}
module.exports={cases,project,verifyRuleCase,browserSave,readScreen,compareRows,readSheet,readDocument};
