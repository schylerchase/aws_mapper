const assert=require('node:assert/strict');
const {getCandidate}=require('./portable.cjs');

function verifyHandoff(dir,expected){
  const candidate=getCandidate(dir,false);
  assert.match(expected||'',/^[a-f0-9]{64}$/i,'Supply the SHA-256 from a passing Windows test');
  assert.equal(candidate.hash,expected.toLowerCase(),'Archive EXE differs from the Windows test');
  return candidate.hash;
}

if(require.main===module){
  require('../rc/cli.cjs').main(['qualify', ...process.argv.slice(2)])
    .catch(error=>{console.error('RC blocked:',error.message);process.exitCode=1;});
}
module.exports={verifyHandoff};
