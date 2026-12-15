function addLink(layer,kind,d,stroke) {
  return layer.append('path').attr('class','route-trunk animated '+kind).attr('d',d)
    .attr('fill','none').attr('stroke',stroke).attr('stroke-width',2);
}

function peerLinks(boxes,peers,layer,fromTop) {
  const limit=fromTop?Math.min(...[...boxes.values()].map(b=>b.y)):Math.max(...[...boxes.values()].map(b=>b.y+b.h));
  return peers.flatMap((peer,index)=>{
    const a=peer.RequesterVpcInfo.VpcId,b=peer.AccepterVpcInfo.VpcId,from=boxes.get(a),to=boxes.get(b);
    if(!from||!to)return [];
    const edge=box=>fromTop?box.y:box.y+box.h;
    const lane=limit+(fromTop?-1:1)*(24+index*12);
    const fx=from.x+from.w*.38,tx=to.x+to.w*.62;
    const d='M'+fx+','+edge(from)+' V'+lane+' H'+tx+' V'+edge(to);
    const p=addLink(layer,'summary-peer',d,'var(--pcx-color)').attr('data-source-vpc',a)
      .attr('data-target-vpc',b).attr('data-pcx-id',peer.VpcPeeringConnectionId);
    p.append('title').text('Active VPC peering: '+peer.VpcPeeringConnectionId+' ('+a+', '+b+')');
    return [{p,vids:[a,b],peerId:peer.VpcPeeringConnectionId}];
  });
}

function transitGlyph(layer,x,y,id,members,onSelect) {
  const glyph=layer.append('g').attr('class','lz-tgw-node').attr('data-gwid',id);
  glyph.append('circle').attr('cx',x).attr('cy',y).attr('r',19)
    .attr('fill','var(--bg-card)').attr('stroke','var(--tgw-color)').attr('stroke-width',2);
  glyph.append('text').attr('x',x).attr('y',y).attr('text-anchor','middle').attr('dominant-baseline','central')
    .attr('fill','var(--tgw-color)').attr('font-size',10).text('TGW');
  glyph.append('text').attr('x',x).attr('y',y+31).attr('text-anchor','middle')
    .attr('fill','var(--text-primary)').attr('font-size',10).text(id);
  glyph.append('title').text(id+': '+members.length+' VPCs referenced by active routes or available attachments');
  if(onSelect)glyph.attr('data-map-action','open-tgw').style('cursor','pointer').on('click',event=>{event.stopPropagation();onSelect(id)});
}

function transitSpokes(layer,boxes,members,id,index,x,y,lane) {
  return members.map(vid=>{
    const box=boxes.get(vid), sx=box.x+box.w, sy=box.y+box.h*.55;
    const channel=sx+10+(index%6)*4;
    const d='M'+sx+','+sy+' H'+channel+' V'+lane+' H'+x+' V'+(y-19);
    const p=addLink(layer,'summary-transit',d,'var(--tgw-color)').attr('data-vid',vid).attr('data-gid',id);
    p.append('title').text(vid+' to '+id+' (route or attachment)');
    return {p,vids:[vid],gwId:id};
  });
}

export function drawMapSummaryLinks({layouts,topology,lines,nodes,hub=false,onSelect}) {
  if(!layouts.length)return {paths:[],bottom:0};
  const boxes=new Map(layouts.map(box=>[box.vpc.VpcId,box]));
  const groups=new Map();
  for(const [vid,id] of topology.attachments)if(boxes.has(vid)){
    if(!groups.has(id))groups.set(id,[]);
    groups.get(id).push(vid);
  }
  const paths=peerLinks(boxes,topology.peerings,lines,hub);
  const bottom=Math.max(...layouts.map(b=>b.y+b.h))+(hub?0:topology.peerings.length*12+20);
  const left=Math.min(...layouts.map(b=>b.x));
  const gatewayY=bottom+65+groups.size*26;
  [...groups].forEach(([id,members],i)=>{
    const x=left+100+i*185;
    paths.push(...transitSpokes(lines,boxes,members,id,i,x,gatewayY,bottom+32+i*26));
    transitGlyph(nodes,x,gatewayY,id,members,onSelect);
  });
  return {paths,bottom:groups.size?gatewayY+45:bottom};
}
