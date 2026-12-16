const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const os=require('node:os');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {extractFile}=require('@electron/asar');
const {version,build}=require('../../package.json');
const {policy}=require('./proof.cjs');
const name=build.productName+' '+version+'.exe';
const kit='aws-mapper-export-kit.zip';
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const digest=file=>sha(fs.readFileSync(file));

function tool(){
  if(process.env.SEVEN_ZIP)return process.env.SEVEN_ZIP;
  const cache=path.join(os.homedir(),'Library/Caches/electron-builder/7zip@1.0.0');
  const entry=fs.existsSync(cache)&&fs.readdirSync(cache,{withFileTypes:true})
    .find(e=>e.isDirectory()&&e.name.startsWith('7zip-darwin-'+process.arch+'-'));
  return entry?path.join(cache,entry.name,'bin','7zz'):'7zz';
}

function zip(args,input){
  const r=spawnSync(tool(),args,{input,stdio:'pipe',timeout:180000,maxBuffer:400*1024*1024});
  if(r.error)throw r.error;
  if(r.status!==0)throw Error('7-Zip '+args[0]+' failed. Check the archive, password and 7-Zip version.');
  return r.stdout;
}

function checkListing(text,expected){
  const rows=text.split(/^Path = /m).slice(1);
  assert.deepEqual(rows.map(r=>r.split(/\r?\n/)[0]).sort(),[...expected].sort(),'Unexpected handoff files');
  for(const row of rows){
    assert.match(row,/^Encrypted = \+\r?$/m);
    assert.match(row,/^Attributes = A(?: -[rwx-]{9})?\r?$/m);
    assert.doesNotMatch(row,/^(?:Symbolic Link|Hard Link|Alternate Stream) = /m);
    const size=Number(row.match(/^Size = (\d+)/m)?.[1]);
    assert.ok(size>0&&size<350*1024*1024);
  }
}

function location(base){
  return path.join(base,'Send',path.basename(base)+'.7z');
}

function open(base,dir){
  const archive=location(base);
  const password=path.join(base,'Private','password.txt');
  for(const f of [archive,password])assert.ok(fs.lstatSync(f).isFile(),'Expected regular handoff file');
  assert.equal(fs.statSync(password).mode&0o077,0,'Keep password.txt private');
  const input=fs.readFileSync(password);
  assert.ok(input.toString().trim().length>0);
  const before=digest(archive);
  checkListing(zip(['l','-slt','-ba',archive],input).toString(),[name,kit]);
  zip(['e','-o'+dir,archive],input);
  assert.deepEqual(fs.readdirSync(dir).sort(),[name,kit].sort());
  for(const f of [name,kit])assert.ok(fs.lstatSync(path.join(dir,f)).isFile());
  assert.equal(digest(archive),before);
  return {archive:before,exe:digest(path.join(dir,name)),kit:digest(path.join(dir,kit))};
}

function extract(source,entry,file){
  const bytes=zip(['e','-so',source,entry]);
  assert.ok(bytes.length>0,'Missing '+entry);
  fs.writeFileSync(file,bytes,{flag:'wx'});
  return sha(bytes);
}

function assetsFor(html){
  const assets=new Set(['main.js','preload.js','index.html','scan-access.cjs']);
  for(const [,reference] of html.matchAll(/<(?:script|link)\b[^>]*?\s(?:src|href)=["']([^"']+)["']/gi)){
    const url=new URL(reference,'https://mapper.local/');
    if(url.origin==='https://mapper.local')assets.add(decodeURIComponent(url.pathname.slice(1)));
  }
  return assets;
}

function inspect(dir,identity){
  const payload=path.join(dir,'app-64.7z'),asar=path.join(dir,'app.asar');
  extract(path.join(dir,name),'$PLUGINSDIR/app-64.7z',payload);
  const child=extract(payload,build.productName+'.exe',path.join(dir,'child.exe'));
  const app=extract(payload,'resources/app.asar',asar);
  assert.equal(JSON.parse(extractFile(asar,'package.json')).version,version);
  assert.equal(sha(extractFile(asar,'dist/'+kit)),identity.kit,'Wrong collector kit');
  for(const file of assetsFor(fs.readFileSync('index.html','utf8'))){
    assert.equal(sha(extractFile(asar,file)),digest(file),'Candidate differs from '+file);
  }
  for(const file of ['check-aws-access.ps1','export-aws-data.ps1','export-aws-data.sh']){
    assert.equal(sha(zip(['e','-so',payload,'resources/app.asar.unpacked/scripts/'+file])),digest('scripts/'+file));
  }
  return {...identity,child,asar:app,version,policy:policy()};
}

module.exports={open,inspect,assetsFor,checkListing,digest,location,name,kit,zip};
