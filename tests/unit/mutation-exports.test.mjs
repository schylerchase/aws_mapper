import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {generateDocx} from '../../src/exports/exports-docx.js';
import {reportCount} from '../../src/modules/map-counts.js';
import {generateXlsx} from '../../src/exports/exports-xlsx.js';

const require = createRequire(import.meta.url);
const {DOMParser} = require('@xmldom/xmldom');
const JSZip = require('../../libs/jszip.min.js');
globalThis.localStorage = {getItem:()=>null};
const {_rptScopedAppRows,_rptFilterByAccount} = await import('../../src/modules/report-html.js');
const sections = ['app-summary'];
const resources = [
  {id:'vpc-one',name:'Primary',type:'VPC',tier:'critical',_accountId:'a',vpcName:'Main'},
  {id:'vpc-two',name:'Worker',type:'VPC',tier:'low',_accountId:'a'},
  {id:'vpc-private',name:'Private',type:'VPC',tier:'critical',_accountId:'b'}
];

function prepare(apps){
  const result = {};
  Object.assign(globalThis,{
    window:globalThis, DOMParser, JSZip, reportCount,
    document:{getElementById:id=>id==='rptAccountFilter'?{value:'a'}:null,
      createElement:()=>({}),head:{appendChild:script=>script.onload()}},
    _rlCtx:null,_importedReportData:null,_loadedContexts:[],_inventoryData:[],_classificationData:resources,
    _complianceFindings:[],_budrAssessments:[],_iamReviewData:[],_appRegistry:apps,
    _rptState:{title:'App check',date:'2026-12-08'},_rptEnabledModules:()=>sections,
    _RPT_MODULES:[{id:'app-summary',name:'App Summary'}],_rptGetAccountFilter:()=>'a',
    _rptScopedAppRows,_rptFilterByAccount,_rptSlugify:()=>'test',_awsConsoleUrl:()=>'',
    _matchAppResources:app=>[resources[app.name==='Ledger'?0:1],resources[2]],
    _TIER_RPO_RTO:{critical:{rpo:'Hourly',rto:'2-4 hours'},low:{rpo:'Weekly',rto:'7 days'}},
    _showToast:message=>{result.toast=message;},downloadBlob:blob=>{result.blob=blob;}
  });
  return result;
}

const apps=[{name:'Batch'},{name:'Ledger',type:'Service'}];

async function word(tone,registry=apps,unfiltered=false){
  const result=prepare(registry);
  if(unfiltered){
    globalThis.document.getElementById=()=>null;
    globalThis._rptGetAccountFilter=()=>'all';
    globalThis._matchAppResources=()=>[];
  }
  await generateDocx(tone);
  assert.ok(result.blob,result.toast);
  const zip=await JSZip.loadAsync(await result.blob.arrayBuffer());
  const xml=await zip.file('word/document.xml').async('string');
  const doc=new DOMParser().parseFromString(xml,'application/xml');
  const rows=Array.from(doc.getElementsByTagName('w:tr'),row=>
    Array.from(row.getElementsByTagName('w:tc'),cell=>cell.textContent));
  const paragraphs=Array.from(doc.getElementsByTagName('w:p'),p=>({
    text:p.textContent,style:p.getElementsByTagName('w:pStyle')[0]?.getAttribute('w:val')
  }));
  return {rows,paragraphs,text:doc.documentElement.textContent};
}

test('saved Word summaries order applications by assessed tier and retain only selected resources',async()=>{
  const exec=await word('executive');
  assert.deepEqual(exec.rows.filter(row=>['Ledger','Batch'].includes(row[0])),[
    ['Ledger','Service','CRITICAL','1'],['Batch','','LOW','1']
  ]);
  assert.ok(exec.rows.some(row=>row.join('|')==='Application|Type|Criticality|Resources'));
  assert.match(exec.text,/2 applications registered in the environment/);
  const tech=await word('technical');
  assert.match(tech.text,/Batch \(LOW\).*N\/A.*Weekly.*7 days/s);
  assert.match(tech.text,/Ledger \(CRITICAL\).*Hourly.*2-4 hours/s);
  assert.deepEqual(tech.rows.filter(row=>row[1]==='VPC'),[
    ['Worker','VPC','LOW','vpc-two'],['Primary','VPC','CRITICAL','vpc-one']
  ]);
  assert.doesNotMatch(tech.text,/vpc-private/);
  assert.match((await word('technical',[])).text,/No applications defined/);
});

const priorities=['high','low','medium','critical','unrated'].map(tier=>({name:tier,tier}));
const ordered=['critical','high','medium','low','unrated'];

test('Word headings, field labels, blank separators and detail tables survive the final download',async()=>{
  const {paragraphs,rows}=await word('technical');
  const index=paragraphs.findIndex(p=>p.text==='Application Summary' && p.style==='Heading1');
  assert.ok(index>=0);
  assert.equal(paragraphs[index+1].text,'');
  assert.deepEqual(paragraphs[index+2],{text:'Batch (LOW)',style:'Heading2'});
  assert.deepEqual(paragraphs.slice(index+3,index+7).map(p=>p.text),[
    'Type: N/A','RPO: Weekly','RTO: 7 days','Resources: 1'
  ]);
  assert.deepEqual(rows.filter(r=>r[0]==='Resource'),Array(2).fill(['Resource','Type','Tier','ID']));
  const empty=await word('technical',[{name:'Empty'}],true);
  assert.match(empty.text,/Resources: 0/);
  assert.equal(empty.rows.some(r=>r[0]==='Resource'),false);
  const exec=await word('executive',priorities);
  assert.deepEqual(exec.rows.filter(r=>ordered.includes(r[0])).map(r=>r[0]),ordered);
});

async function excel(result){
  globalThis.XLSX??=vm.runInNewContext(readFileSync('libs/xlsx.bundle.min.js','utf8')+'\nXLSX',
    {ArrayBuffer,Uint8Array,DataView,TextEncoder,TextDecoder});
  await generateXlsx();
  assert.ok(result.blob,result.toast);
  const book=XLSX.read(Buffer.from(await result.blob.arrayBuffer()),{type:'buffer',cellStyles:true});
  return book;
}

test('saved Excel sheets preserve application tiers, targets, counts and scoped resource IDs',async()=>{
  const book=await excel(prepare(apps));
  const rows=sheet=>JSON.parse(JSON.stringify(XLSX.utils.sheet_to_json(book.Sheets[sheet],{header:1,defval:''})));
  assert.deepEqual(rows('App Summary')[0],['Application','Type','Criticality','Resources','RPO','RTO']);
  assert.deepEqual(rows('App Summary').slice(1),[
    ['Ledger','Service','CRITICAL',1,'Hourly','2-4 hours'],
    ['Batch','','LOW',1,'Weekly','7 days']
  ]);
  assert.deepEqual(rows('App Resources'),[
    ['Application','Resource','Type','Tier','VPC','ID'],
    ['Batch','Worker','VPC','LOW','','vpc-two'],
    ['Ledger','Primary','VPC','CRITICAL','Main','vpc-one']
  ]);
  assert.ok(book.Sheets['App Summary']['!cols'][0].wch>=24);
  assert.ok(book.Sheets['App Resources']['!cols'][1].wch>=29);
  assert.equal(book.Sheets['App Resources'].F2.l,undefined);
  const blank=await excel(prepare([]));
  assert.equal(blank.Sheets['App Summary'],undefined);
  assert.equal(blank.Sheets['App Resources'],undefined);
});

test('Excel classifies once before discovery and saves sorted rows with links to the right resources',async()=>{
  const result=prepare([]);
  const calls=[];
  const context={vpcs:[]};
  Object.assign(globalThis,{
    _rlCtx:context,_classificationData:[],
    runClassificationEngine(ctx){calls.push(ctx);globalThis._classificationData=resources;},
    _autoDiscoverApps(){calls.push('discover');if(_classificationData.length)globalThis._appRegistry=priorities;},
    _awsConsoleUrl:(type,id,region)=>'https://example.invalid/'+region+'/'+type+'/'+id
  });
  try{
    const book=await excel(result);
    assert.deepEqual(calls,[context,'discover']);
    assert.deepEqual(ordered.map((_,i)=>book.Sheets['App Summary']['A'+(i+2)].v),ordered);
    assert.equal(book.Sheets['App Resources'].F2.l.Target,'https://example.invalid/us-east-1/VPC/vpc-two');
    await excel(result);
    assert.deepEqual(calls,[context,'discover','discover']);
  }finally{
    delete globalThis.runClassificationEngine;
    delete globalThis._autoDiscoverApps;
  }
});
