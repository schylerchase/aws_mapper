const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {version,build}=require('../../package.json');

const portable=`${build.productName} ${version}.exe`;
const setup=build.nsis.artifactName.replace('${version}',version).replace('${ext}','exe');
const receipt='portable.sha256';

function getCandidate(dir,release){
  const files=fs.readdirSync(dir).filter(name=>/\.exe$/i.test(name)).sort();
  const expected=release?[portable,setup]:[portable];
  assert.deepEqual(files,expected.sort(),'Unexpected Windows executables for '+version);
  const exe=path.resolve(dir,portable);
  assert.ok(fs.lstatSync(exe).isFile()&&fs.statSync(exe).size>0,'Missing portable binary');
  const hash=createHash('sha256').update(fs.readFileSync(exe)).digest('hex');
  return {exe,hash,record:`${hash}  ${portable}\n`};
}

function runWindows({exe,hash}){
  assert.equal(process.platform,'win32','Run the portable check on Windows');
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'mapper-profile-'));
  const env={...process.env,EXE:exe,PORTABLE_PROFILE:profile,PORTABLE_VERSION:version,PORTABLE_SHA256:hash};
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  const options={stdio:'inherit',env,timeout:170000};
  try{
    execFileSync('pwsh',['-NoProfile','-NonInteractive','-File',path.join(__dirname,'portable-launch.ps1')],options);
    execFileSync(process.execPath,[path.join(__dirname,'portable-reports.cjs')],options);
  }finally{
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:3});
  }
}

function qualify(dir,release,run=runWindows){
  const proof=path.join(dir,receipt);
  fs.rmSync(proof,{force:true});
  const candidate=getCandidate(dir,release);
  run(candidate);
  assert.equal(getCandidate(dir,release).hash,candidate.hash,'EXE changed during testing');
  fs.writeFileSync(proof,candidate.record,{flag:'wx'});
  return candidate.hash;
}

function verifyRelease(dir){
  const candidate=getCandidate(dir,true);
  const saved=fs.readFileSync(path.join(dir,receipt),'utf8');
  assert.equal(saved,candidate.record,'Release EXE differs from tested portable file');
  return candidate.hash;
}

if(require.main===module){
  const [dir,mode='--portable']=process.argv.slice(2);
  if(mode==='--host'&&process.platform!=='win32')process.exit(0);
  assert.ok(dir&&['--host','--portable','--release','--verify-release'].includes(mode),'Invalid portable check');
  const hash=mode==='--verify-release'?verifyRelease(dir):qualify(dir,mode!=='--portable');
  const result=`Verified ${portable} SHA-256 ${hash}`;
  console.log(result);
  if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,result+'\n');
}
module.exports={getCandidate,qualify,verifyRelease,portable,setup};
