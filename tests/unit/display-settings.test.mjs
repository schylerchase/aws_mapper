import assert from 'node:assert/strict';
import {test} from 'node:test';
import {openDisplaySettings} from '../rc/native.cjs';

// Covers: tests/rc/native.cjs
test('a delayed map collapse must finish before the runner opens display settings',async()=>{
  const clicks=[];
  let finishCollapse;
  const collapse=new Promise(resolve=>{finishCollapse=resolve;});
  const page={
    getByRole(role,{name,exact}){
      assert.equal(role,'button');
      assert.equal(exact,true);
      return {
        isVisible:async()=>false,
        async click(){
          if(name==='Expand sidebar')await collapse;
          clicks.push(name);
        }
      };
    }
  };
  const opening=openDisplaySettings(page);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(clicks,[]);
  finishCollapse();
  await opening;
  assert.deepEqual(clicks,['Expand sidebar','Settings']);
});
