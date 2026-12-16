// A second measurement for native dialogs and dense reports. Only infer solid backgrounds.
// Treat an unknown image or gradient as manual review, never a successful measurement.
function textContrast(root){
  const cache=new Map(),failed=[],review=[];
  let passed=0;
  function rgba(value){
    if(!cache.has(value)){
      const match=value.match(/^rgba?\(([^)]+)\)$/);
      cache.set(value,match?match[1].split(',').map(Number):null);
    }
    return cache.get(value);
  }
  function over(top,bottom){
    const a=top[3]??1,b=(bottom[3]??1)*(1-a),sum=a+b;
    return [0,1,2].map(i=>sum?(a*top[i]+b*bottom[i])/sum:0).concat(sum);
  }
  function luminance(color){
    const [r,g,b]=color.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
    return .2126*r+.7152*g+.0722*b;
  }
  function colors(el,style){
    let fg=rgba(style.color),bg=[0,0,0,0];
    if(!fg)return;
    for(let p=el;p;p=p.parentElement){
      const parent=getComputedStyle(p),layer=rgba(parent.backgroundColor);
      if(!layer||bg[3]<1&&parent.backgroundImage!=='none')return;
      fg=over(fg,layer);bg=over(bg,layer);
      fg[3]*=Number(parent.opacity);bg[3]*=Number(parent.opacity);
    }
    const white=[255,255,255];
    return [over(fg,white),over(bg,white)];
  }
  function check(el){
    if(el.namespaceURI!=='http://www.w3.org/1999/xhtml'||el.matches(':disabled'))return;
    if(![...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()))return;
    if(!el.getClientRects().length||!el.checkVisibility({opacityProperty:true,visibilityProperty:true}))return;
    const style=getComputedStyle(el),pair=colors(el,style);
    const target=el.id||el.className||el.tagName;
    if(!pair){review.push(target);return;}
    const [a,b]=pair.map(luminance),ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
    const size=parseFloat(style.fontSize),large=size>=24||size>=56/3&&Number(style.fontWeight)>=700;
    if(ratio>=(large?3:4.5)){passed++;return;}
    const hex=c=>'#'+c.slice(0,3).map(v=>Math.round(v).toString(16).padStart(2,'0')).join('');
    const [fgColor,bgColor]=pair.map(hex);
    failed.push({target,element:el.outerHTML.slice(0,120),colors:{fgColor,bgColor,contrastRatio:ratio.toFixed(2)}});
  }
  check(root);
  for(const el of root.querySelectorAll('*'))check(el);
  return {passed,failed,review};
}
module.exports={textContrast};
