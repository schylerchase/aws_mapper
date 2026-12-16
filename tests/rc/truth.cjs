const assert=require('node:assert/strict');
const fs=require('node:fs');
const {getWordCounts}=require('../support/word-counts');
const expected=new Map([['all','1 (partial)'],['111111111111',1],['222222222222','Unknown'],['333333333333',0]]);
const sequence=[...expected.keys(),'all'];
const themes=['light','dark'];
const formats=['html','xlsx','docx'];

function expectedCases(){
  return themes.flatMap(theme=>sequence.flatMap((scope,i)=>formats.map(ext=>[theme,i,scope,ext].join('-'))));
}

function checkWorkbook(scope,summary,inventory){
  assert.ok(expected.has(scope));
  assert.deepEqual(summary.filter(r=>r[0]==='EC2 Instances').map(r=>r[1]),[expected.get(scope)]);
  const rows=inventory.filter(r=>r[3]==='EC2').map(r=>[r[4],r[7]]);
  const hasInstance=scope==='all'||scope==='111111111111';
  assert.deepEqual(rows,hasInstance?[['i-12345678','stopped']]:[]);
}

async function verifyFile(page,scope,ext,file){
  const bytes=fs.readFileSync(file),count=String(expected.get(scope));
  if(ext==='docx'){
    assert.deepEqual(await getWordCounts(page,bytes,'EC2 Instances'),[count]);
  }else if(ext==='xlsx'){
    const x=require('node:vm').runInNewContext(fs.readFileSync('libs/xlsx.bundle.min.js','utf8')+'\nXLSX');
    const book=x.read(bytes,{type:'buffer'});
    const rows=name=>Array.from(x.utils.sheet_to_json(book.Sheets[name],{header:1}));
    checkWorkbook(scope,rows('Summary'),rows('Inventory'));
  }else{
    assert.equal(ext,'html');
    const labels=await page.evaluate(text=>{
      const doc=new DOMParser().parseFromString(text,'text/html');
      return [...doc.querySelectorAll('.stat-box')].map(r=>r.textContent.trim()).filter(t=>t.endsWith('EC2'));
    },bytes.toString());
    assert.ok(labels.length>0);
    assert.deepEqual([...new Set(labels)],[count+'EC2']);
    if(scope==='222222222222'||scope==='333333333333')assert.ok(!bytes.includes('i-12345678'));
  }
}

module.exports={expectedCases,checkWorkbook,verifyFile,expected,sequence,themes,formats};
