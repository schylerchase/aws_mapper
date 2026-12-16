const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const nodeHash='05f458a6f16a9f035b1ee8e007416892b081fc3e3ce89f8f60feba99a8efae61';
const runtime='https://nodejs.org/dist/v22.24.0/node-v22.24.0-win-arm64.zip';
const guestFiles=['Mapper.exe','node.zip','package.json','package-lock.json','playwright.config.js',
  'vercel.json','tests','libs','out/web','evidence.cjs','scripts/collector-catalog.json'];
const inputs=['build.js','build-export-kit.js','index.html','logo.png','main.js','preload.js','scan-access.cjs',
  'package.json','package-lock.json','playwright.config.js','vercel.json','src','scripts','tests','libs','build'];

function copyTracked(cwd){
  const files=execFileSync('git',['ls-files','-z','--',...inputs],{encoding:'utf8'});
  const root=fs.realpathSync('.')+path.sep;
  for(const file of files.split('\0').filter(Boolean)){
    const stat=fs.lstatSync(file,{throwIfNoEntry:false});
    if(!stat)continue; // A locally deleted tracked file.
    if(!stat.isFile()||fs.realpathSync(file)!==root+file)throw Error('Unsafe QA input: '+file);
    const dest=path.join(cwd,file);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.copyFileSync(file,dest,fs.constants.COPYFILE_EXCL);
  }
}

function sha256(file){
  const hash=createHash('sha256');
  const fd=fs.openSync(file,'r');
  const buffer=Buffer.alloc(1024*1024);
  try{
    let count;
    while((count=fs.readSync(fd,buffer)))hash.update(buffer.subarray(0,count));
    return hash.digest('hex');
  }finally{fs.closeSync(fd);}
}

function build(cwd){
  const options={cwd,stdio:'inherit',timeout:600000};
  execFileSync('npm',['ci','--ignore-scripts','--prefer-offline','--no-audit','--no-fund','--cache','../npm-cache'],options);
  execFileSync('npm',['run','build:web'],options);
  execFileSync(process.execPath,['node_modules/electron-builder/cli.js','--win','portable','--x64',
    '--publish','never','--config.directories.output=out/portable','--config.win.signExecutable=false'],options);
  const version=JSON.parse(fs.readFileSync(path.join(cwd,'package.json'),'utf8')).version;
  if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('Expected a numeric Mapper version');
  const dir=path.join(cwd,'out/portable');
  fs.copyFileSync(path.join(dir,'AWS Network Mapper '+version+'.exe'),path.join(cwd,'Mapper.exe'));
  return {version,exe:sha256(path.join(cwd,'Mapper.exe')),
    child:sha256(path.join(dir,'win-unpacked/AWS Network Mapper.exe')),
    asar:sha256(path.join(dir,'win-unpacked/resources/app.asar'))};
}

function prepare(dir){
  const cwd=path.join(dir,'suite');
  fs.mkdirSync(cwd);
  copyTracked(cwd);
  const manifest=build(cwd);
  console.log('[Windows Dev] Local x64 portable SHA256',manifest.exe);
  execFileSync('curl',['--fail','--silent','--show-error','--location','--proto','=https','--max-time','180',
    '--output','node.zip',runtime],{cwd,stdio:'inherit'});
  if(sha256(path.join(cwd,'node.zip'))!==nodeHash)throw Error('Unexpected Windows Node runtime');
  fs.copyFileSync(path.join(__dirname,'evidence.cjs'),path.join(cwd,'evidence.cjs'));
  for(const file of guestFiles)fs.accessSync(path.join(cwd,file),fs.constants.R_OK);
  execFileSync('tar',['-cf','../qa.tar',...guestFiles],{cwd,env:{...process.env,COPYFILE_DISABLE:'1'}});
  const file=path.join(dir,'qa.tar');
  return {...manifest,file,size:fs.statSync(file).size,hash:sha256(file)};
}

module.exports={prepare,guestFiles,copyTracked,sha256,runtime,nodeHash,build};
