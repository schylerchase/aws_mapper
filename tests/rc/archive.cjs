const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {extractFile}=require('@electron/asar');
const {version,build}=require('../../package.json');
const {revision}=require('./proof.cjs');
const name=build.productName+' '+version+'.exe';
const kit='aws-mapper-export-kit.zip';
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const digest=file=>sha(fs.readFileSync(file));

function tool(){
  if(process.env.SEVEN_ZIP)return process.env.SEVEN_ZIP;
  return path.join(process.env.ProgramFiles,'7-Zip','7z.exe');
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
  if(process.platform==='win32')require('./permissions.cjs').check(path.join(base,'Private'));
  else assert.equal(fs.statSync(password).mode&0o077,0,'Keep password.txt private');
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

const childName=build.productName+'.exe';
const scripts=['check-aws-access.ps1','export-aws-data.ps1','export-aws-data.sh'];
const unpacked=file=>'resources/app.asar.unpacked/scripts/'+file;

// NSIS may report a temporary extraction prefix. Require a single, unambiguous app tree.
function portableEntries(listing){
  const paths=[...listing.matchAll(/^Path = ([^\r\n]+)/gm)].map(m=>m[1].replaceAll('\\','/'));
  assert.ok(!paths.some(p=>/(^|\/)app-64\.(7z|zip)$/i.test(p)),'Unexpected nested portable payload');
  const entries=new Map();
  let root;
  for(const member of [childName,'resources/app.asar',...scripts.map(unpacked)]){
    const suffix='/'+member.toLowerCase();
    const matches=paths.filter(p=>('/'+p.toLowerCase()).endsWith(suffix));
    assert.equal(matches.length,1,'Expected exactly one '+member);
    const prefix=matches[0].slice(0,-member.length);
    assert.doesNotMatch(prefix,/(^|\/)\.\.?(\/|$)|^\/|[:*?]/);
    root??=prefix;
    assert.equal(prefix,root,'Split portable app tree');
    entries.set(member,matches[0]);
  }
  return entries;
}

function portableFiles(exe,run=zip){
  const entries=portableEntries(run(['l','-tNsis','-ba','-slt','-sccUTF-8',exe]).toString());
  const read=member=>run(['e','-tNsis','-spd','-so',exe,entries.get(member)]);
  return (member,file)=>{
    assert.ok(entries.has(member),'Unexpected portable file');
    const bytes=read(member);
    assert.ok(bytes.length>0,'Missing '+member);
    if(file)fs.writeFileSync(file,bytes,{flag:'wx'});
    return sha(bytes);
  };
}

function assetsFor(html){
  const assets=new Set(['main.js','preload.js','index.html','scan-access.cjs']);
  for(const [,reference] of html.matchAll(/<(?:script|link)\b[^>]*?\s(?:src|href)=["']([^"']+)["']/gi)){
    const url=new URL(reference,'https://mapper.local/');
    if(url.origin==='https://mapper.local')assets.add(decodeURIComponent(url.pathname.slice(1)));
  }
  return assets;
}

async function kitMembers(bytes){
  const zip=await require('../../libs/jszip.min.js').loadAsync(bytes,{checkCRC32:true});
  const members=[];
  for(const [name,item] of Object.entries(zip.files)){
    if(item.dir)continue;
    if(item.unsafeOriginalName)assert.equal(name,item.unsafeOriginalName);
    members.push([name,sha(await item.async('nodebuffer'))]);
  }
  assert.ok(members.length,'Empty collector kit');
  return members.sort();
}

async function compareKit(embedded,built){
  assert.deepEqual(await kitMembers(embedded),await kitMembers(built),'Stale engineer kit');
}

async function inspect(dir,identity){
  const extract=portableFiles(path.join(dir,name));
  const asar=path.join(dir,'app.asar');
  const child=extract(childName,path.join(dir,'child.exe'));
  const app=extract('resources/app.asar',asar);
  assert.equal(JSON.parse(extractFile(asar,'package.json')).version,version);
  const embedded=extractFile(asar,path.join('dist',kit));
  assert.equal(sha(embedded),identity.kit,'Wrong collector kit');
  await compareKit(embedded,fs.readFileSync(path.join('dist',kit)));
  for(const file of assetsFor(fs.readFileSync('index.html','utf8'))){
    assert.equal(sha(extractFile(asar,path.normalize(file))),digest(file),'Candidate differs from '+file);
  }
  for(const file of scripts){
    assert.equal(extract(unpacked(file)),digest('scripts/'+file),'Wrong portable collector '+file);
  }
  return {...identity,child,asar:app,...revision()};
}

module.exports={compareKit,open,inspect,assetsFor,checkListing,digest,location,name,kit,zip,portableFiles,portableEntries};
