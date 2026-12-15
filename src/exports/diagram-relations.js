import {mapCollectionState} from '../modules/map-counts.js';
import {buildExecutiveVpcStats} from '../modules/executive-counts.js';
import {esc,gn} from '../modules/utils.js';

export function inventoryCount(ctx,service,owner,count){
  const state=mapCollectionState(ctx,service,owner);
  if(state==='complete')return String(count);
  return count?count+' observed':'Unknown';
}

export function endpointGroups(endpoints){
  const groups={};
  for(const endpoint of endpoints){
    if(!endpoint.VpcId||!endpoint.VpcEndpointId)continue;
    const group=groups[endpoint.VpcId] ||= [];
    if(!group.some(gw=>gw.id===endpoint.VpcEndpointId))group.push({type:'VPCE',id:endpoint.VpcEndpointId});
  }
  return groups;
}

export function lucidLink(lines,shapeIds,from,to,color,meta=[],joints,positions){
  if(!shapeIds[from]||!shapeIds[to])return;
  const anchors=positions||[{x:1,y:0.5},{x:0,y:0.5}];
  lines.push({id:'edge_'+lines.length,lineType:joints?'straight':'elbow',stroke:{color,width:2},
    endpoint1:{type:'shapeEndpoint',style:'none',shapeId:shapeIds[from],position:anchors[0]},
    endpoint2:{type:'shapeEndpoint',style:'none',shapeId:shapeIds[to],position:anchors[1]},
    customData:meta,...(joints?{joints}:{})});
}

function rect(id,x,y,w,h,text,customData,color){
  return {id,type:'rectangle',boundingBox:{x,y,w,h},text:'<p>'+text+'</p>',customData,
    style:{stroke:{color,width:2},fill:{type:'color',color:'#FFFFFF'}}};
}

export function addOverviewRelations(shapes,lines,ids,graph,x,y,showGateways=false){
  const transits=[...new Set(graph.attachments.map(([,id])=>id))];
  transits.forEach((id,i)=>{
    ids[id]='transit_'+i;
    shapes.push(rect(ids[id],x,y+i*90,240,60,'Transit gateway<br>'+esc(id),
      [{key:'Gateway ID',value:id}], '#2563EB'));
  });
  if(showGateways)addOwnedGateways(shapes,lines,ids,graph,x,y+transits.length*90);
  for(const [from,to] of graph.attachments)lucidLink(lines,ids,from,to,'#2563EB',[{key:'Relationship',value:'Transit gateway association'}]);
  for(const p of graph.peerings){
    lucidLink(lines,ids,p.RequesterVpcInfo.VpcId,p.AccepterVpcInfo.VpcId,'#C2410C',
      [{key:'Peering ID',value:p.VpcPeeringConnectionId}]);
  }
}

function addOwnedGateways(shapes,lines,ids,graph,x,y){
  let row=0;
  for(const [vpc,id] of graph.gateways){
    if(!ids[id]){
      ids[id]='owned_'+row;
      shapes.push(rect(ids[id],x,y+row++*90,240,60,esc(id),[{key:'Gateway ID',value:id}],'#047857'));
    }
    lucidLink(lines,ids,vpc,id,'#047857',[{key:'Relationship',value:'Gateway ownership'}]);
  }
  if(!graph.internet.length)return;
  ids.internet='internet';
  shapes.push(rect('internet',x+350,y,160,55,'Internet',[{key:'Type',value:'Internet'}],'#047857'));
  for(const id of graph.internet)lucidLink(lines,ids,id,'internet','#047857',[{key:'Relationship',value:'Internet gateway'}]);
}

export function buildExecutiveDiagram(ctx,graph){
  const shapes=[],lines=[],ids={};
  const sources={EC2:'instances',ALBs:'albs',RDS:'rdsInstances',ECS:'ecsServices',Lambda:'lambdaFns',ENIs:'enis',Volumes:'volumes',SGs:'sgs'};
  const stats=buildExecutiveVpcStats({...ctx,pvGws:ctx.pvGws||{},vpceByVpc:ctx.vpceByVpc||{}});
  stats.forEach(({vpc,subnets,bars,total},i)=>{
    const id=vpc.VpcId, complete=Object.values(sources).every(key=>mapCollectionState(ctx,key,vpc)==='complete');
    const value=complete?String(total):total?total+' observed':'Unknown';
    const data=[{key:'VPC ID',value:id},{key:'Resources',value},{key:'Subnets',value:inventoryCount(ctx,'subnets',vpc,subnets.length)}];
    for(const bar of bars)data.push({key:bar.type==='ALBs'?'Load Balancers':bar.type,value:inventoryCount(ctx,sources[bar.type],vpc,bar.resources.length)});
    ids[id]='vpc_'+i;
    const label=esc(gn(vpc,id))+'<br>'+esc(id)+'<br>Resources: '+value+'<br>Subnets: '+data[2].value;
    shapes.push(rect(ids[id],80+(i%3)*400,100+Math.floor(i/3)*280,300,160,label,data,'#2563EB'));
  });
  addOverviewRelations(shapes,lines,ids,graph,1360,100);
  return {doc:{version:1,pages:[{id:'page1',title:'AWS Executive Overview',shapes,lines}]},iconSet:new Set()};
}
