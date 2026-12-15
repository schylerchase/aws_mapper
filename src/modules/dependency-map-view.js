import {mapCardPlacement} from './map-card-selection.js';
import {sameResourceScope} from './posture-evidence.js';

const nodeSelector='.vpc-group,.subnet-node,.gw-node,.res-node,.lz-tgw-node,.lz-gw-node,.exec-card';
const relationLabels={contains:'Contains',attached:'Attached to',associated:'Associated with',secured_by:'Secured by',
  targets:'Targets',references:'References',routes_through:'Routes through',connects:'Connects to'};

function element(tag,className,text) {
  const el=document.createElement(tag);
  el.className=className;
  if(text!==undefined)el.textContent=text;
  return el;
}

function nodeId(el) {
  return el.dataset.vpcId || el.dataset.subnetId || el.dataset.gwid || el.dataset.id;
}

export function dependencySource(root,id,clicked) {
  if(clicked?.isConnected && root.contains(clicked))return clicked;
  const candidates=[...root.querySelectorAll(nodeSelector)].filter(el=>nodeId(el)===id);
  return candidates.length===1?candidates[0]:null;
}

export function dependencyRows(ctx,edges,root,source,getName,getType) {
  const origin=mapCardPlacement(source),index=new Map(),names=new Map();
  for(const node of root.querySelectorAll(nodeSelector)){
    if(node===source)continue;
    const id=nodeId(node),card=mapCardPlacement(node);
    if(origin && card && !sameResourceScope(origin.record,card.record))continue;
    if(!index.has(id))index.set(id,[]);
    index.get(id).push(node);
  }
  return edges.map(edge=>{
    const type=edge.rel==='secured_by'||edge.rel==='references'?'SG':getType(edge.id,ctx);
    const nodes=(index.get(edge.id)||[]).filter(node=>{
      const card=mapCardPlacement(node);
      return !card || card.type===type || (card.type==='LB' && type==='ALB');
    });
    if(!names.has(edge.id))names.set(edge.id,getName(edge.id,ctx));
    return {...edge,name:names.get(edge.id),nodes};
  });
}

export function dependencyList(origin,edges,inDialog) {
  if(!edges.length)return element('p','dep-empty','No recorded relationships for this resource.');
  const list=element('ul','dep-list');
  for(const edge of edges){
    const item=element('li','dep-row'),endpoint=element('div','dep-endpoint');
    if(edge.parent!==origin)item.append(element('span','dep-parent',edge.parent));
    item.append(element('span','dep-relation',relationLabels[edge.rel] || edge.rel));
    endpoint.append(element('strong','dep-target',edge.name));
    if(edge.name!==edge.id)endpoint.append(element('span','dep-id',edge.id));
    if(inDialog || edge.nodes.length)endpoint.append(element('span','dep-presence',
      edge.nodes.length?(inDialog?'Drawn on map':'Outlined on map'):'Shown beside selected resource'));
    item.append(endpoint);list.append(item);
  }
  return list;
}

function availableFloor(map,left,width) {
  let bottom=map.bottom;
  for(const control of document.querySelectorAll('#statsBar,#bottomToolbar,#legend,.zoom-controls')){
    const box=control.getBoundingClientRect();
    if(box.height && box.right>left && box.left<left+width && box.top>map.top && getComputedStyle(control).visibility!=='hidden')
      bottom=Math.min(bottom,box.top);
  }
  return bottom;
}

function positionAnnotation(source,svg,panel,ring) {
  const map=svg.getBoundingClientRect(),host=panel.parentElement.getBoundingClientRect();
  const shape=source.querySelector(':scope > rect,:scope > circle') || source;
  const bounds=shape.getBoundingClientRect(),w=panel.offsetWidth,h=panel.offsetHeight;
  const gap=10,margin=8;
  let left=bounds.right+gap,top=bounds.top;
  if(left+w>map.right-margin){
    left=bounds.left-w-gap;
    if(left<map.left+margin){left=bounds.left;top=bounds.bottom+h+gap<availableFloor(map,left,w)?bounds.bottom+gap:bounds.top-h-gap;}
  }
  left=Math.max(map.left+margin,Math.min(left,map.right-w-margin));
  top=Math.max(map.top+margin,Math.min(top,availableFloor(map,left,w)-h-margin));
  panel.style.left=(left-host.left)+'px';panel.style.top=(top-host.top)+'px';
  ring.style.left=(bounds.left-host.left-3)+'px';ring.style.top=(bounds.top-host.top-3)+'px';
  ring.style.width=(bounds.width+6)+'px';ring.style.height=(bounds.height+6)+'px';
}

export function annotateDependencies(root,source,id,name,rows,clear) {
  const svg=root.ownerSVGElement,host=svg.parentElement;
  const ring=element('div','dep-selection-outline'),panel=element('aside','dep-map-annotation');
  panel.setAttribute('aria-label','Highlighted dependencies');panel.dataset.source=id;
  const header=element('header','dep-annotation-header'),identity=element('div','dep-identity');
  identity.append(element('span','dep-annotation-label','Selected resource'),element('strong','dep-origin',name));
  if(name!==id)identity.append(element('span','dep-id',id));
  const button=element('button','dep-clear','Clear');
  button.type='button';button.setAttribute('aria-label','Clear dependency highlights');button.title='Clear highlights (B)';
  button.onclick=event=>{event.stopPropagation();clear();if(source.isConnected)source.focus({preventScroll:true})};
  header.append(identity,button);panel.append(header,dependencyList(id,rows,false));panel.onclick=event=>event.stopPropagation();
  host.append(ring,panel);
  let frame=0;
  const draw=()=>{frame=0;if(!source.isConnected || !root.contains(source)){clear();return;}positionAnnotation(source,svg,panel,ring)};
  const schedule=()=>{if(!frame)frame=requestAnimationFrame(draw)};
  const changes=new MutationObserver(schedule),sizes=new ResizeObserver(schedule);
  changes.observe(root,{attributes:true,attributeFilter:['transform'],childList:true,subtree:true});
  changes.observe(svg,{childList:true});sizes.observe(svg);sizes.observe(panel);draw();
  return ()=>{changes.disconnect();sizes.disconnect();cancelAnimationFrame(frame);panel.remove();ring.remove()};
}
