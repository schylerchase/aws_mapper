const fs=require('node:fs');
const assert=require('node:assert/strict');
const {desktopReference}=require('./desktop-reference.cjs');

// Executed inside the verified renderer. Compare whole frames, never a per-pixel mixture.
async function frameDistances(images,decode){
  async function pixels(encoded){
    const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
    const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
    try{
      const canvas=document.createElement('canvas');
      canvas.width=bitmap.width;
      canvas.height=bitmap.height;
      const ctx=canvas.getContext('2d');
      ctx.drawImage(bitmap,0,0);
      return ctx.getImageData(0,0,bitmap.width,bitmap.height);
    }finally{bitmap.close();}
  }
  const [actual,...references]=await Promise.all(images.map(decode||pixels));
  return references.map(ref=>{
    if(ref.width!==actual.width||ref.height!==actual.height)throw Error('Dependency dialog size changed');
    let difference=0;
    for(let i=0;i<actual.data.length;i++)difference+=Math.abs(ref.data[i]-actual.data[i]);
    return difference;
  });
}

async function dialogReference(page,dialog,info,stage=desktopReference){
  if(!page.archived)return 'dependency-dialog.png';
  const names=['dependency-dialog','dependency-dialog-alt'].map(key=>stage(key,info));
  const files=names.map(name=>fs.readFileSync(info.snapshotPath(name)));
  await page.evaluate(async()=>{await document.fonts.ready;});
  const image=await dialog.screenshot({animations:'disabled'});
  const scores=await page.evaluate(frameDistances,[image,...files].map(bytes=>bytes.toString('base64')));
  assert.ok(scores.length===2&&scores.every(n=>Number.isSafeInteger(n)&&n>=0));
  // The caller still runs the full Playwright comparison and original limit.
  return names[scores[1]<scores[0]?1:0];
}

module.exports={dialogReference,frameDistances};
