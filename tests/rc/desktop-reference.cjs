const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');

function stageReference(name,hash,root,info){
  assert.match(name,/^[a-z0-9-]+$/);
  assert.match(hash,/^[a-f0-9]{64}$/);
  const file=path.join(root,hash+'.png');
  assert.ok(fs.lstatSync(file).isFile(),'Expected a regular Windows reference');
  const bytes=fs.readFileSync(file);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),hash);
  const filename='desktop-'+name+'.png';
  const target=info.snapshotPath(filename);
  fs.writeFileSync(target,bytes,{flag:'wx'});
  return filename;
}

function desktopReference(name,info){
  assert.ok(process.platform==='win32'&&process.env.MAPPER_EXE_UI,'Archived UI only');
  const hashes=require('./desktop-reference.json');
  assert.ok(Object.hasOwn(hashes,name),'Missing approved desktop reference for '+name);
  const root=path.join(process.env.LOCALAPPDATA,'NasaQA','VisualReferences');
  const prefix=process.env.MAPPER_REPLAY==='yes'?'replay-':'';
  return stageReference(prefix+name,hashes[name],root,info);
}

module.exports={desktopReference,stageReference};
