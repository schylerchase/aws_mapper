const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const crypto=require('node:crypto');
const archive=require('./archive.cjs');
const proof=require('./proof.cjs');
const {copyTracked,runtime,nodeHash,guestFiles,sha256}=require('../parallels/package.cjs');
const {runSession,getState}=require('../parallels/run.cjs');
const pwshUrl='https://github.com/PowerShell/PowerShell/releases/download/v7.4.13/PowerShell-7.4.13-win-arm64.zip';
const pwshHash='1820febe6f9567c8bab21be601dacb902777c1185e1beb81843c3a6f902d6b9d';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();

function dependency(cwd,name,url,hash){
  const output=path.join(cwd,name);
  execFileSync('curl',['--fail','--silent','--show-error','--location','--proto','=https',
    '--max-time','200','--output',output,url],{timeout:220000});
  assert.equal(sha256(output),hash,'Checksum mismatch for '+name);
}

const {tools}=require('./tools.cjs');

function stage(work,dir,files){
  const cwd=path.join(work,'suite');
  fs.mkdirSync(cwd);
  copyTracked(cwd);
  for(const name of fs.readdirSync(__dirname)){
    const file=path.join(__dirname,name);
    assert.ok(fs.lstatSync(file).isFile()&&/\.(?:cjs|ps1)$/.test(name));
    fs.mkdirSync(path.join(cwd,'tests/rc'),{recursive:true});
    fs.copyFileSync(file,path.join(cwd,'tests/rc',name));
  }
  const baseline='tests/map-placement-visual.spec.js-snapshots/selected-lower-subnet-contrast-win32.png';
  fs.copyFileSync(baseline,path.join(cwd,baseline));
  fs.cpSync('out/web',path.join(cwd,'out/web'),{recursive:true});
  fs.copyFileSync(path.join(dir,archive.name),path.join(cwd,'Mapper.exe'));
  assert.equal(sha256(path.join(cwd,'Mapper.exe')),files.exe);
  fs.copyFileSync('tests/parallels/evidence.cjs',path.join(cwd,'evidence.cjs'));
  dependency(cwd,'node.zip',runtime,nodeHash);
  dependency(cwd,'pwsh.zip',pwshUrl,pwshHash);
  fs.mkdirSync(path.join(cwd,'dist'),{recursive:true});
  const kit='dist/'+archive.kit;
  fs.copyFileSync(path.join(dir,archive.kit),path.join(cwd,kit));
  assert.equal(sha256(path.join(cwd,kit)),files.kit);
  const file=path.join(work,'rc.tar');
  for(const [name,url,hash] of tools)dependency(cwd,name,url,hash);
  const inputs=['build/icon.iconset/icon_16x16.png','scripts/export-aws-data.ps1','scripts/export-aws-data.sh'];
  for(const file of inputs)fs.accessSync(path.join(cwd,file),fs.constants.R_OK);
  const extras=['pwsh.zip',kit,'src','index.html',...inputs,...tools.map(([name])=>name)];
  execFileSync('tar',['-cf',file,...guestFiles,...extras],{cwd,env:{...process.env,COPYFILE_DISABLE:'1'}});
  return {...files,rc:true,file,size:fs.statSync(file).size,hash:sha256(file)};
}

function match(text,regex){
  const hits=[...text.matchAll(regex)];
  assert.equal(hits.length,1,'Missing or repeated evidence '+regex);
  return hits[0][1];
}

function passed(tap){
  assert.equal(match(tap,/^# skipped (\d+)\s*$/gm),'0');
  assert.equal(match(tap,/^# fail (\d+)\s*$/gm),'0');
  assert.equal(match(tap,/^# cancelled (\d+)\s*$/gm),'0');
  return Number(match(tap,/^# pass (\d+)\s*$/gm));
}

function evidence(output,files){
  assert.match(output.Portable,/Verified responsive window and extracted application/);
  assert.match(output.Portable,/Portable startup stayed clear/);
  assert.match(output.Portable,/Portable relaunch, synthetic reports and clean exit passed/);
  assert.match(output.Desktop,/ok \d+ - portable Tools menu explains replacement/);
  assert.match(output.Collector,/ok \d+ - Windows desktop scan collects a synthetic VPC/);
  assert.equal(match(output.Collector,/^# Verified collector launcher ([a-f0-9]{64})\s*$/gm),files.exe);
  const [scan,kit,...rest]=output.Collector.split(/(?=^TAP version 13)/m).filter(s=>s.trim().startsWith('TAP version 13'));
  assert.equal(rest.length,0);
  const coverage=JSON.parse(match(output.Reports,/^RC_BROWSER (.+)$/gm));
  const results={vm:'Windows 11 Dev',run:crypto.randomBytes(16).toString('hex'),coverage,kit:passed(kit),
    native:JSON.parse(match(output.Native,/^RC_NATIVE (.+)$/gm)),desktop:passed(output.Desktop),
    collector:passed(scan),browser:coverage.total};
  proof.validate(files,results);
  return results;
}

function pinned(){
  assert.equal(process.platform,'darwin','Archive qualification requires the pinned Mac and Windows 11 Dev');
  const vm=git('config','--local','--get','mapper.parallelsVm');
  const list=execFileSync('prlctl',['list','-a','-o','uuid,name,status'],{encoding:'utf8'});
  getState(vm,list);
  return {vm,auto:git('config','--local','--type=bool','--default=false','--get','mapper.parallelsAutoStart')==='true'};
}

function inspect(base,work,name){
  const dir=path.join(work,name);
  fs.mkdirSync(dir);
  return {dir,files:archive.inspect(dir,archive.open(base,dir))};
}

async function qualify(base,save){
  const {vm,auto}=pinned();
  const lock=path.join(os.tmpdir(),'mapper-parallels-'+vm.toLowerCase());
  fs.mkdirSync(lock);
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'mapper-rc-'));
  try{
    const receipt=path.join(base,'Private','Windows-Dev.json');
    fs.rmSync(receipt,{force:true});
    const {dir,files}=inspect(base,work,'before');
    console.log('[RC] Testing extracted EXE',files.exe);
    const output=await runSession(vm,auto,stage(work,dir,files));
    const results=evidence(output,files);
    assert.deepEqual(inspect(base,work,'after').files,files,'Candidate changed during test');
    save(receipt,files,results);
  }finally{
    try{fs.rmSync(work,{recursive:true,force:true,maxRetries:3});}
    finally{fs.rmdirSync(lock);}
  }
}
module.exports={qualify,pinned,evidence,inspect,stage};
