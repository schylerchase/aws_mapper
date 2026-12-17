import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import archive from '../rc/archive.cjs';

const {build}=JSON.parse(fs.readFileSync('package.json','utf8'));
const members=['AWS Network Mapper.exe','resources/app.asar',
  ...['check-aws-access.ps1','export-aws-data.ps1','export-aws-data.sh']
    .map(name=>'resources/app.asar.unpacked/scripts/'+name)];
const listing=names=>names.map(name=>'Path = '+name.replaceAll('/','\\')+'\r\nSize = 10\r\n').join('\r\n');

// Covers: package.json tests/rc/archive.cjs tests/rc/qualify.cjs
test('portable packaging embeds one directly readable app tree for sealing and inspection',()=>{
  assert.equal(build.portable.useZip,true);
  assert.equal(build.win.target.includes('portable'),true);
  assert.match(fs.readFileSync('tests/rc/qualify.cjs','utf8'),/archive\.portableFiles\(exe\)[\s\S]*extract\('resources\/app\.asar',asar\)/);
  for(const prefix of ['','$TEMP/build-id/']){
    const paths=members.map(name=>prefix+name);
    const entries=archive.portableEntries(listing(paths));
    assert.deepEqual([...entries.keys()],members);
    assert.deepEqual([...entries.values()],paths);
  }
});

// Covers: tests/rc/archive.cjs
test('a partial, duplicated, mixed or staged portable payload cannot qualify',()=>{
  assert.throws(()=>archive.portableEntries(listing(members.slice(1))),/Expected exactly one/);
  for(const member of members){
    const rest=members.filter(name=>name!==member);
    assert.throws(()=>archive.portableEntries(listing(rest)),/Expected exactly one/);
    assert.throws(()=>archive.portableEntries(listing([...members,member.toUpperCase()])),/Expected exactly one/);
    assert.throws(()=>archive.portableEntries(listing([...rest,'other/'+member])),/Split portable app tree/);
  }
  assert.throws(()=>archive.portableEntries(listing([...members,'$PLUGINSDIR/app-64.7z'])),/nested portable payload/);
  assert.throws(()=>archive.portableEntries(listing(members.map(name=>'../'+name))));
});

// Covers: tests/rc/archive.cjs tests/rc/qualify.cjs
test('the selector reads exact bytes from the EXE and refuses empty files and overwrites',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'portable-input-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const target=path.join(root,'app.asar');
  const exe=path.join(root,archive.name);
  const bytes=Buffer.from([0,255,13,10,0]);
  const extract=archive.portableFiles(exe,args=>{
    if(args[0]==='l'){
      assert.equal(args.at(-1),exe);
      return Buffer.from(listing(members));
    }
    assert.deepEqual(args.slice(0,5),['e','-tNsis','-spd','-so',exe]);
    return args[5]==='resources/app.asar'?bytes:Buffer.alloc(0);
  });
  assert.equal(extract('resources/app.asar',target),archive.digest(target));
  assert.deepEqual(fs.readFileSync(target),bytes);
  assert.throws(()=>extract('resources/app.asar',target),{code:'EEXIST'});
  assert.throws(()=>extract(members[0]),/Missing/);
  assert.throws(()=>extract('*.exe'),/Unexpected portable file/);
});
