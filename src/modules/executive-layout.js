// Executive text and geometry are measured in the same SVG coordinate system.
function textMeasure(scale){
  const canvas=document.createElement('canvas').getContext('2d');
  const family=getComputedStyle(document.documentElement).getPropertyValue('--font-ui') || 'system-ui,sans-serif';
  return (value,size,weight=400)=>{
    canvas.font=weight+' '+(size*scale)+'px '+family;
    return Math.ceil(canvas.measureText(String(value)).width);
  };
}

function wrapName(value,available,measure){
  let remaining=Array.from(value);
  const lines=[];
  while(remaining.length){
    let low=1,high=remaining.length;
    while(low<high){
      const mid=Math.ceil((low+high)/2);
      if(measure(remaining.slice(0,mid).join(''),13,650)<=available)low=mid;else high=mid-1;
    }
    let count=low;
    if(count<remaining.length){
      const wordBreak=remaining.slice(0,count).findLastIndex(c=>/[\s/_-]/u.test(c));
      if(wordBreak>=0)count=wordBreak+1;
    }
    lines.push(remaining.slice(0,count).join(''));
    remaining=remaining.slice(count);
  }
  return lines.length?lines:[''];
}

function totalBadgeHeight(scale){
  const canvas=document.createElement('canvas').getContext('2d');
  canvas.font='700 '+10*scale+'px "Segoe UI",system-ui,sans-serif';
  const metrics=canvas.measureText('0123456789 listed');
  const height=metrics.fontBoundingBoxAscent+metrics.fontBoundingBoxDescent;
  return Math.ceil(Math.max(10*scale,Number.isFinite(height)?height:14*scale))+6;
}

function cardLayout(stats,scale,measure){
  const barLabelWidth=Math.max(52,20+Math.max(0,...stats.flatMap(s=>s.bars.map(b=>measure(b.label,10)))));
  const valueWidth=Math.max(20,6+Math.max(0,...stats.flatMap(s=>s.bars.map(b=>measure(b.resources.length,10,600)))));
  const footerWidths=stats.map(s=>measure(s.gateways.length+' gateways',10)+measure(s.endpoints.length+' endpoints',10)+measure(s.total+' listed',10,700)+55);
  const width=Math.max(300,barLabelWidth+valueWidth+120,...footerWidths,...stats.map(s=>measure(s.region,10)+190),
    ...stats.map(s=>measure(s.vpc.CidrBlock||'N/A',10)+measure(s.subnets.length+' subnets loaded',10)+34));
  const names=stats.map(s=>{
    const name=s.vpc.Tags?.find(t=>t.Key==='Name')?.Value || s.vpc.VpcId || '';
    return wrapName(name,width-26-(s.region?measure(s.region,10)+12:0),measure);
  });
  const line=Math.ceil(16*scale), header=Math.max(32,Math.max(1,...names.map(n=>n.length))*line+10);
  const metadata=Math.max(24,Math.ceil(12*scale)+10), row=Math.max(16,Math.ceil(12*scale)+5);
  const badgeHeight=totalBadgeHeight(scale);
  const footer=Math.max(26,badgeHeight+4);
  return {width,names,line,header,metadata,row,footer,badgeHeight,barLabelWidth,valueWidth,
    height:Math.max(220,header+metadata+4+Math.max(0,...stats.map(s=>s.bars.filter(b=>b.resources.length).length))*row+footer+8)};
}

export function executiveLayout(stats,tiles,region,scale){
  const measure=textMeasure(scale), card=cardLayout(stats,scale,measure);
  const titleHeight=Math.max(32,Math.ceil(19*scale)+9);
  const valueHeight=Math.ceil(16*scale), labelHeight=Math.ceil(13*scale);
  const tileWidth=Math.max(58,...tiles.map(tile=>Math.max(measure(tile.v,12,700),measure(tile.caption,10))+20));
  const tileHeight=Math.max(38,valueHeight+labelHeight+10);
  const headerWidth=Math.max(200,measure('Executive Overview',14,700)+measure(region,10)+36,
    Math.min(8,tiles.length)*(tileWidth+6)-6+24);
  const findingsHeight=Math.max(22,Math.ceil(13*scale)+8);
  return {measure,card,titleHeight,valueHeight,labelHeight,tileWidth,tileHeight,headerWidth,findingsHeight};
}

export function drawExecutiveHeading(group,x,y,card,lines,region){
  const center=y+card.header/2;
  const label=group.append('text').attr('class','exec-vpc-label').attr('dominant-baseline','central')
    .attr('aria-label',lines.join(''));
  lines.forEach((line,i)=>label.append('tspan').attr('x',x+12)
    .attr('y',center+(i-(lines.length-1)/2)*card.line).text(line));
  if(region)group.append('text').attr('class','exec-region-label').attr('text-anchor','end')
    .attr('dominant-baseline','central').attr('x',x+card.width-12).attr('y',center).text(region);
}
