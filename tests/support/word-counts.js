const zip=require('../../libs/jszip.min.js');

async function getWordCounts(page,bytes,label){
  const doc=await zip.loadAsync(bytes);
  const xml=await doc.file('word/document.xml').async('string');
  return page.evaluate(({xml,label})=>{
    const document=new DOMParser().parseFromString(xml,'application/xml');
    if(document.querySelector('parsererror'))throw new Error('Invalid Word document XML');
    const ns='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const elements=(root,tag)=>Array.from(root.getElementsByTagNameNS(ns,tag));
    const rows=elements(document,'tr').map(row=>elements(row,'tc').map(cell=>
      elements(cell,'t').map(text=>text.textContent).join('').trim()));
    return [...new Set(rows.filter(row=>row[0]===label).map(row=>row[1]))];
  },{xml,label});
}

module.exports={getWordCounts};
