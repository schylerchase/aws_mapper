const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {getCandidate,qualify}=require('./portable.cjs');

function verifyHandoff(dir,expected){
  const candidate=getCandidate(dir,false);
  assert.match(expected||'',/^[a-f0-9]{64}$/i,'Supply the SHA-256 from a passing Windows test');
  assert.equal(candidate.hash,expected.toLowerCase(),'Archive EXE differs from the Windows test');
  return candidate.hash;
}

function checkArchive(base,expected){
  const archive=path.join(base,'Send',path.basename(base)+'.7z');
  const password=fs.readFileSync(path.join(base,'Private','password.txt'));
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mapper-handoff-'));
  try{
    execFileSync(process.env.SEVEN_ZIP||'7z',['e',archive,'-r','*.exe','-aou','-o'+dir],
      {input:password,stdio:'pipe',timeout:120000});
    if(process.platform!=='win32')return verifyHandoff(dir,expected);
    if(expected)verifyHandoff(dir,expected);
    return qualify(dir,false);
  }finally{
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  }
}

if(require.main===module){
  const [base,expected]=process.argv.slice(2);
  assert.ok(base,'Provide the handoff directory containing Send and Private');
  console.log('Verified archived portable EXE SHA-256',checkArchive(path.resolve(base),expected));
}
module.exports={verifyHandoff};
