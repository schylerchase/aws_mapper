const {createPublicKey,createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {verify,policy}=require('./proof.cjs');
const {version,build}=require('../../package.json');

function verifyPromotion(dir,receipt,publicKey){
  assert.ok(publicKey&&receipt,'Both the pinned verification key and Windows Dev receipt are required');
  const record=JSON.parse(receipt);
  const key=createPublicKey({key:Buffer.from(publicKey,'base64'),format:'der',type:'spki'});
  const exe=path.join(dir,build.productName+' '+version+'.exe');
  assert.ok(fs.lstatSync(exe).isFile());
  const hash=createHash('sha256').update(fs.readFileSync(exe)).digest('hex');
  return verify(record,{...record.data.files,exe:hash,version,policy:policy()},key);
}

if(require.main===module){
  verifyPromotion('dist',process.env.DEV_RECEIPT,process.env.DEV_PUBLIC_KEY);
  console.log('Downloaded portable EXE matches the signed Windows 11 Dev run.');
}
module.exports={verifyPromotion};
