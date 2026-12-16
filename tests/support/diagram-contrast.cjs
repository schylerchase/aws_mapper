// Compare independently measured label colors with the actual rendered image, including local-file exports.
async function diagramContrast(png){
  const live=document.querySelector('#mapSvg .map-root');
  const svg=document.querySelector('#rptPreviewContent .diagram-img').src;
  const data=Uint8Array.from(atob(svg.split(',')[1]),c=>c.charCodeAt(0));
  const source=new DOMParser().parseFromString(new TextDecoder().decode(data),'image/svg+xml');
  const textNodes=svg=>[...svg.querySelectorAll('text')].filter(el=>el.textContent.trim());
  const originals=textNodes(live);
  const copies=textNodes(source.querySelector('.map-root'));
  if(copies.length!==originals.length)throw Error('Preview changed the number of text nodes');
  const labels=[],previewLabels=[];
  const trimmed=source.cloneNode(true);
  const trimmedLabels=textNodes(trimmed.querySelector('.map-root'));
  originals.forEach((el,i)=>{
    if(copies[i].textContent!==el.textContent)throw Error('Preview changed a label: '+el.textContent);
    if(el.getBoundingClientRect().width>0){
      labels.push(el);
      previewLabels.push(copies[i].textContent);
    }else trimmedLabels[i].style.setProperty('visibility','hidden','important');
  });
  const [left,top,width,height]=source.documentElement.getAttribute('viewBox').split(/\s+/).map(Number);
  const canvas=document.createElement('canvas');
  canvas.width=Math.round(width*2);canvas.height=Math.round(height*2);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  async function render(url){
    const img=new Image();img.src=url;await img.decode();
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    return ctx.getImageData(0,0,canvas.width,canvas.height).data;
  }
  if(labels.length!==originals.length){
    const encode=doc=>'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(doc));
    const baseline=await render(encode(source));
    const hidden=await render(encode(trimmed));
    if(baseline.some((value,i)=>value!==hidden[i]))throw Error('Preview revealed a hidden map label');
  }
  for(const label of source.querySelectorAll('text'))label.style.visibility='hidden';
  const withoutText='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(source));
  const background=await render(withoutText);
  const preview=await render(svg);
  const exported=await render(png);
  // The preview and file use their original encodings for contrast.
  const failures=labels.map(check).filter(Boolean);
  return {labels:labels.map(el=>el.textContent),previewLabels,failures};

  function luminance(rgb,at){
    const linear=i=>{const n=rgb[at+i]/255;return n<=0.04045?n/12.92:((n+0.055)/1.055)**2.4;};
    return 0.2126*linear(0)+0.7152*linear(1)+0.0722*linear(2);
  }
  function ratio(a,b){return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);}
  function check(el){
    const bounds=el.getBoundingClientRect(),inverse=live.getScreenCTM().inverse();
    const lo=new DOMPoint(bounds.left,bounds.top).matrixTransform(inverse);
    const hi=new DOMPoint(bounds.right,bounds.bottom).matrixTransform(inverse);
    const x=Math.round((lo.x-left)*2),y=Math.round((lo.y-top)*2);
    const w=Math.round((hi.x-lo.x)*2),h=Math.round((hi.y-lo.y)*2);
    const color=getComputedStyle(el).fill;
    ctx.clearRect(0,0,1,1);ctx.fillStyle=color;ctx.fillRect(0,0,1,1);
    const ink=luminance(ctx.getImageData(0,0,1,1).data,0);
    const center=4*((y+Math.floor(h/2))*canvas.width+x+Math.floor(w/2));
    const values=[ratio(ink,luminance(background,center)),peak(preview,x,y,w,h),peak(exported,x,y,w,h)];
    if(!values.every(n=>n>=4.5))return {label:el.textContent,color,ratios:values.map(n=>n.toFixed(2))};
  }
  function peak(image,x,y,w,h){
    let result=1;
    const samples=[];
    for(let row=y;row<y+h;row++)for(let col=x;col<x+w;col++){
      const at=4*(row*canvas.width+col);
      if(image[at+3]!==255)continue;
      const base=luminance(background,at),actual=luminance(image,at);
      if(ratio(luminance(preview,at),base)<1.05)samples.push(actual);
      else result=Math.max(result,ratio(actual,base));
    }
    if(!samples.length)return 1;
    const nearby=samples.sort((a,b)=>a-b)[Math.floor(samples.length/2)];
    let peakContrast=1;
    for(let row=y;row<y+h;row++)for(let col=x;col<x+w;col++){
      const at=4*(row*canvas.width+col);
      if(image[at+3]===255&&ratio(luminance(preview,at),luminance(background,at))>=1.05)
        peakContrast=Math.max(peakContrast,ratio(luminance(image,at),nearby));
    }
    return Math.min(result,peakContrast);
  }
}
module.exports={diagramContrast};
