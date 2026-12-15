import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {getDeclaredControls,matchMarkup,matchConstructors,fixedButtonActions}=require('../support/declared-controls.cjs');

test('literal controls are inventoried without counting local references or dynamic row IDs',()=>{
  const result=[];
  const source=[
    '<button aria-label="A" id="apply">Apply</button>',
    '<div id="nonInteractive"></div><a id="anchorOnly">Section</a>',
    '<span role="button" id="expand">Expand</span><a href="#" id="external">Link</a>',
    '<input id="secret-state" type="hidden"><input type="file" id="picker">',
    '<select id="generated-${i}"></select><!-- <button id="comment"></button> -->',
    '  // <button id="codeComment"></button>',
    'fh+=\'<button id="invPrev"\'+(page<=1?\' disabled\':\'\')+\'>Previous</button>\';'
  ].join('\n');
  matchMarkup(source,(id,tag,kind)=>result.push([id,tag,kind]));
  assert.deepEqual(result,[
    ['apply','button','control'],['expand','span','control'],['external','a','control'],
    ['secret-state','input','hidden-input'],['picker','input','file-input'],['invPrev','button','control']]);
});

test('every static button without an ID must declare a recognized action',()=>{
  const actions=[];
  fixedButtonActions('<button data-tb-click="notesBtn">Notes</button><button data-theme-choice="dark">Dark</button>',id=>actions.push(id));
  assert.deepEqual(actions,['map/overflow:notesBtn','sidebar/theme:dark']);
  assert.throws(()=>fixedButtonActions('<button>New action</button>',()=>{}),/stable ID/);
});

test('stable programmatically-created IDs are distinct from computed values',()=>{
  const rows=[];
  matchConstructors("const a=document.createElement('button');a.id='visible';\n\nconst b=document.createElement('input');b.id='repeated-'+n;",id=>rows.push(id));
  assert.deepEqual(rows,['visible']);
});

test('live sources declare generated sidebar, report and desktop controls independently of browser states',()=>{
  const result=getDeclaredControls(), lookup=new Map(result.map(r=>[r.id,r]));
  assert.equal(lookup.size,result.length,'IDs are unique across declarations');
  assert.equal(lookup.get('#in_flowlogs').tag,'textarea');
  assert.equal(lookup.get('#rpt-section-inventory').tag,'input');
  assert.equal(lookup.get('#scanStart').kind,'desktop-only');
  assert.equal(lookup.get('#budrExportXLSX').kind,'desktop-only');
  assert.equal(lookup.get('#loadDemo').kind,'proxy');
  assert.equal(lookup.get('#fileInput').kind,'file-input');
  assert.equal(lookup.get('#rpt-back-top').kind,'generated-document');
  for(const id of ['#invPrev','#govPrev','#budrExportXLSX','#mhAddWpBtn','#summaryEditBtn'])assert.ok(lookup.has(id),id);
  assert.ok(result.every(r=>r.sources.length>0&&r.sources.every(s=>/:\d+$/.test(s))));
  assert.equal(lookup.has('#scanModal'),false,'noninteractive dialog container');
});

