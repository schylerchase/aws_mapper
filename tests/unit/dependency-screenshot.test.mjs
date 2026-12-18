import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {dialogReference,frameDistances} from '../rc/dependency-screenshot.cjs';

const first={width:1,height:2,data:[255,0,0,255,0,0,0,255]};
const second={width:1,height:2,data:[0,0,0,255,255,0,0,255]};
const decode=image=>image;

// Covers: tests/rc/dependency-screenshot.cjs tests/rc/desktop-reference.json
test('compare complete known text placements and reject dimension changes',async()=>{
  const resized={...second,width:2,height:1};
  assert.deepEqual(await frameDistances([first,first,second],decode),[0,510]);
  assert.deepEqual(await frameDistances([second,first,second],decode),[510,0]);
  const missing={...first,data:[0,0,0,255,0,0,0,255]};
  assert.deepEqual(await frameDistances([missing,first,second],decode),[255,255]);
  await assert.rejects(frameDistances([first,resized],decode),/size changed/);
});

// Covers: tests/rc/desktop-reference.json tests/rc/dependency-screenshot.cjs
test('mouse and keyboard have one approved dependency highlight',()=>{
  const manifest=JSON.parse(fs.readFileSync('tests/rc/desktop-reference.json','utf8'));
  assert.deepEqual(Object.keys(manifest).filter(key=>key.startsWith('dependency-map-')),['dependency-map-highlight']);
  assert.equal(manifest['dependency-map-highlight'],'7d1901cd772436cda3d0f4ec22189fc200fd5119e2b810516bbe9e3fa6f7697a');
});

// Covers: tests/rc/dependency-screenshot.cjs
test('the selector only returns a staged name and never writes the captured image',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'dialog-ref-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const info={snapshotPath:name=>path.join(root,name)};
  const stage=name=>name+'.png';
  const refs=['dependency-dialog.png','dependency-dialog-alt.png'];
  for(const name of refs)fs.writeFileSync(info.snapshotPath(name),name);
  const dialog={screenshot:async()=>Buffer.from('unreviewed')};
  const select=scores=>dialogReference({archived:true,evaluate:async(fn,images)=>{
    if(fn!==frameDistances)return;
    assert.deepEqual(images.map(x=>Buffer.from(x,'base64').toString()),['unreviewed',...refs]);
    return scores;
  }},dialog,info,stage);
  assert.equal(await dialogReference({},null,null),refs[0]);
  assert.equal(await select([17,2]),refs[1]);
  assert.equal(await select([2,17]),refs[0]);
  await assert.rejects(select([NaN,0]),assert.AssertionError);
  for(const name of refs)assert.equal(fs.readFileSync(info.snapshotPath(name),'utf8'),name);
  fs.unlinkSync(info.snapshotPath(refs[1]));
  await assert.rejects(select([0,1]),/ENOENT/);
});
