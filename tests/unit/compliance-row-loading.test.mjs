import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync('src/app-core.js','utf8');
const start=source.indexOf('const _compChunkSize=');
const end=source.indexOf('function _renderCompShellAction(',start);
const tableLogic=source.slice(start,end);

function makeBody(){
  return {
    rows:[],isConnected:true,
    set textContent(value){assert.equal(value,'');this.rows=[];},
    setAttribute(name,value){assert.equal(name,'aria-busy');this.busy=value;},
    appendChild(row){this.rows.push(row.value);row.remove();}
  };
}

function stagingBody(){
  const rows=[];
  return {
    set innerHTML(html){for(const value of html.split('|').slice(0,-1))rows.push({value,remove:()=>rows.shift()});},
    get firstChild(){return rows[0];}
  };
}

function harness(){
  const body=makeBody(),pending=[];
  let open=0;
  class Channel {
    constructor(){
      open+=2;
      this.port1={close:()=>open--};
      this.port2={close:()=>open--,postMessage:()=>pending.push(()=>this.port1.onmessage())};
    }
  }
  const document={getElementById:()=>body,createElement:()=>stagingBody()};
  // The fake DOM transfers a child from the detached staging table on append.
  const context={MessageChannel:Channel,requestIdleCallback:()=>{},document};
  vm.runInNewContext(tableLogic,context);
  context._buildCompRow=item=>item.resource+'|';
  const load=(length,prefix='vpc-')=>{
    const findings=Array.from({length},(_,i)=>({resource:prefix+i}));
    context._renderCompTableRows(findings);
    return findings.map(f=>f.resource);
  };
  return {body,load,pending,open:()=>open};
}

// Covers: src/app-core.js
test('all 4,287 findings render in order without an idle callback',()=>{
  const {load,body,pending,open}=harness();
  const expected=load(4287);
  assert.equal(body.busy,'true');
  assert.deepEqual(body.rows,expected.slice(0,50));
  for(let turn=0;pending.length&&turn<50;turn++)pending.shift()();
  assert.equal(pending.length,0);
  assert.deepEqual(body.rows,expected);
  assert.equal(body.busy,'false');
  assert.equal(open(),0);
});

// Covers: src/app-core.js
test('a replaced or detached table cannot receive stale rows or a stale ready signal',()=>{
  const {load,body,pending,open}=harness();
  load(300);
  pending.shift()();
  const current=load(151,'current-');
  pending.shift()();
  assert.equal(body.busy,'true');
  assert.deepEqual(body.rows,current.slice(0,50));
  pending.shift()();
  pending.shift()();
  assert.equal(body.busy,'false');
  assert.deepEqual(body.rows,current);
  load(200);
  body.isConnected=false;
  pending.shift()();
  assert.equal(body.rows.length,50);
  assert.equal(pending.length,0);
  assert.equal(open(),0);
});

// Covers: src/app-core.js
test('a short filter result is complete immediately even with a pending large table',()=>{
  const {load,body,pending,open}=harness();
  load(200);
  const filtered=load(3,'only-');
  assert.equal(body.busy,'false');
  pending.shift()();
  assert.deepEqual(body.rows,filtered);
  assert.equal(pending.length,0);
  assert.equal(open(),0);
});
