const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {verify,revision,publicKey}=require('./proof.cjs');
const {version,build}=require('../../package.json');

function verifyPromotion(dir,receipt,encoded){
  assert.ok(encoded&&receipt,'Both the pinned NASA key and NASA receipt are required');
  const record=JSON.parse(receipt);
  const exe=path.join(dir,build.productName+' '+version+'.exe');
  assert.ok(fs.lstatSync(exe).isFile());
  const hash=createHash('sha256').update(fs.readFileSync(exe)).digest('hex');
  const expected={...record.data.files,...revision(),exe:hash};
  return verify(record,expected,publicKey(encoded));
}

if(require.main===module){
  verifyPromotion('dist',process.env.NASA_RECEIPT,process.env.NASA_PUBLIC_KEY);
  console.log('Downloaded portable EXE matches the signed NASA run.');
}
module.exports={verifyPromotion};
