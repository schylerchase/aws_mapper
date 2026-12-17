const {expect}=require('@playwright/test');
const {openDashTab}=require('../helpers');

async function chooseLayout(page,layout){
  await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
  const svg=page.locator('#mapSvg');
  await expect(svg.locator(layout==='executive'?'.exec-cards':layout==='landingzone'?'.lz-overlay':'.struct-group')).toBeAttached();
  await expect(svg).not.toHaveClass(/map-moving|map-rendering/);
}

async function mapReference(page,kind){
  return page.locator('#mapSvg').evaluate((live,kind)=>{
    const root=live.querySelector('.map-root'),box=root.getBBox(),direct=kind==='png';
    const pad=direct?30:40, w=box.width+2*pad,h=box.height+2*pad;
    const ratio=Math.min(direct?3:2,(direct?16000:8000)/w,(direct?16000:8000)/h);
    const width=Math.round(w*ratio),height=Math.round(h*ratio);
    const copy=live.cloneNode(true), layer=copy.querySelector('.map-root');
    copy.style.setProperty('--txt-scale',getComputedStyle(live).getPropertyValue('--txt-scale'));
    layer.removeAttribute('transform');
    copy.setAttribute('viewBox',[box.x-pad,box.y-pad,w,h].join(' '));
    copy.setAttribute('width',direct?width:w);copy.setAttribute('height',direct?height:h);
    if(document.documentElement.dataset.theme==='light')copy.setAttribute('data-theme','light');
    const style=document.createElementNS(live.namespaceURI,'style');
    style.textContent=[...document.styleSheets].flatMap(sheet=>[...sheet.cssRules].map(rule=>rule.cssText)).join('\n');
    copy.prepend(style);
    const bg=document.createElementNS(live.namespaceURI,'rect');
    for(const [key,value] of Object.entries({x:box.x-pad,y:box.y-pad,width:w,height:h,
      fill:document.documentElement.dataset.theme==='light'?'#f1f5f9':'#0a0e17'}))bg.setAttribute(key,value);
    if(direct)layer.prepend(bg);else copy.prepend(bg);
    return {width,height,background:direct?bg.getAttribute('fill'):null,xml:new XMLSerializer().serializeToString(copy)};
  },kind);
}

async function verifyPixels(page,expected,base64){
  const result=await page.evaluate(async({expected,base64})=>{
    async function pixels(src,background){
      const image=new Image();image.src=src;await image.decode();
      const canvas=document.createElement('canvas');canvas.width=expected.width;canvas.height=expected.height;
      // Match the exporter's default drawing surface for both images.
      const ctx=canvas.getContext('2d');
      if(background){ctx.fillStyle=background;ctx.fillRect(0,0,canvas.width,canvas.height);}
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      return {data:ctx.getImageData(0,0,canvas.width,canvas.height).data,w:image.naturalWidth,h:image.naturalHeight};
    }
    const url=URL.createObjectURL(new Blob([expected.xml],{type:'image/svg+xml;charset=utf-8'}));
    try{
      const reference=await pixels(url,expected.background), actual=await pixels('data:image/png;base64,'+base64);
      let different=0,ink=0;
      for(let i=0;i<actual.data.length;i+=4){
        if([0,1,2,3].some(k=>actual.data[i+k]!==reference.data[i+k]))different++;
        if(Math.abs(actual.data[i]-actual.data[0])+Math.abs(actual.data[i+1]-actual.data[1])+Math.abs(actual.data[i+2]-actual.data[2])>65)ink++;
      }
      return {width:actual.w,height:actual.h,different,ink};
    }finally{URL.revokeObjectURL(url);}
  },{expected,base64});
  expect([result.width,result.height]).toEqual([expected.width,expected.height]);
  expect(result.ink,'labels, nodes, and visible paths').toBeGreaterThan(200);
  expect(result.different,'pixels differing from the verified map at export resolution').toBe(0);
}

async function verifyMapImages(page,fixture,layout,save){
  await chooseLayout(page,layout);
  const ids=await page.locator('#mapSvg [data-vpc-id]').evaluateAll(nodes=>[...new Set(nodes.map(n=>n.dataset.vpcId))].sort());
  expect(ids).toEqual([...fixture.expected.vpcs].sort());
  const peers=await page.locator('#mapSvg path[data-pcx-id],#mapSvg line[data-pcx-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.pcxId).sort());
  expect(peers).toEqual(fixture.expected.peerings.map(([id])=>id).sort());
  const png=await mapReference(page,'png'),report=await mapReference(page,'report');
  if(!await page.locator('#expPng').isVisible())await page.locator('#ebToggle').click();
  await verifyPixels(page,png,(await save('#expPng','png')).toString('base64'));
  await openDashTab(page,'reports');
  const html=(await save('#rptExportHTML','html')).toString('utf8');
  const src=await page.evaluate(text=>new DOMParser().parseFromString(text,'text/html').querySelector('#s-architecture img')?.getAttribute('src'),html);
  expect(src).toMatch(/^data:image\/png;base64,/);
  await verifyPixels(page,report,src.split(',')[1]);
}
module.exports={verifyMapImages,chooseLayout,verifyPixels,mapReference};
