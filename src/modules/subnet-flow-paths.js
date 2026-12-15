import { esc, gn } from './utils.js';
import { getGatewayLabel } from './gateway-record.js';
import { getMapTopology, getRouteGatewayId } from './map-topology.js';

const gatewayKinds={
  igw:['IGW','Internet gateway','Internet'],tgw:['TGW','Transit gateway','connected networks'],
  vgw:['VGW','Virtual private gateway','the VPN'],pcx:['PCX','VPC peering','the peered VPC'],
  lgw:['LGW','Local gateway','the local network'],nat:['NAT','NAT gateway'],
  eigw:['EIGW','Egress-only internet gateway'],vpce:['VPCE','VPC endpoint']
};

function routeTargets(ctx,subnet,table) {
  const routes=getMapTopology({...ctx,subnets:[subnet],rts:[table]}).routes;
  const allowed=new Set(routes.map(([,id])=>id)), targets=new Map();
  for(const route of table.Routes){
    const id=getRouteGatewayId(route);
    if(!allowed.has(id))continue;
    if(!targets.has(id)){
      const [type,kind,source]=gatewayKinds[id.split('-')[0]] || ['GW','Gateway'];
      targets.set(id,{id,type,kind,source,label:getGatewayLabel(id,type,ctx),destinations:new Set()});
    }
    const prefix=route.DestinationCidrBlock||route.DestinationIpv6CidrBlock||route.DestinationPrefixListId;
    if(prefix)targets.get(id).destinations.add(prefix);
  }
  return [...targets.values()];
}

const plural=(count,one,many=one+'s')=>count+' '+(count===1?one:many);
const sectionLink=name=>'data-rel-scroll="'+esc(name)+'"';

function step(label,detail,action='') {
  const content='<span class="flow-step-title">'+esc(label)+'</span><span class="flow-step-detail">'+detail+'</span>';
  return action?'<button type="button" class="subnet-flow-step flow-jump" '+action+'>'+content+'</button>':
    '<div class="subnet-flow-step">'+content+'</div>';
}

function gatewayStep(g) {
  return step(g.kind,g.label,'data-rel-gw="'+esc(g.id)+'" data-rel-gwtype="'+esc(g.type)+'"');
}

function aclStep(acl,outbound) {
  if(!Array.isArray(acl?.Entries))return step('Network ACL','Rules not reported',acl?sectionLink('NACLs'):'');
  const rules=acl.Entries.filter(e=>e.Egress===outbound);
  const count=action=>rules.filter(e=>e.RuleAction===action).length;
  return step('Network ACL',count('allow')+' allow · '+count('deny')+' deny',sectionLink('NACLs'));
}

function groupStep(groups,outbound) {
  if(!groups.length)return step('Security groups','No groups mapped to these resources');
  const key=outbound?'IpPermissionsEgress':'IpPermissions', direction=outbound?'outbound':'inbound';
  const prefix=plural(groups.length,'group');
  if(groups.some(g=>!Array.isArray(g[key])))return step('Security groups',prefix+' · '+direction+' rules not reported',sectionLink('Security Groups'));
  const rules=groups.flatMap(g=>g[key]);
  const ports=new Set();
  if(!outbound)for(const p of rules){
    if(p.IpProtocol==='-1')ports.add('all');
    else if(['tcp','udp','6','17'].includes(String(p.IpProtocol)) && Number.isInteger(p.FromPort) && Number.isInteger(p.ToPort)){
      ports.add(p.FromPort===p.ToPort?String(p.FromPort):p.FromPort+'–'+p.ToPort);
    }
  }
  const detail=prefix+' · '+plural(rules.length,direction+' rule')+(ports.size?' · Ports: '+[...ports].join(', '):'');
  return step('Security groups',esc(detail),sectionLink('Security Groups'));
}

function resourceStep(resources) {
  if(!resources.length)return step('Subnet resources','No mapped resources');
  if(resources.length===1)return step('Subnet resources',esc(resources[0].label),sectionLink(resources[0].section));
  const links=resources.map(r=>'<button type="button" class="flow-resource-link" '+sectionLink(r.section)+'>'+esc(r.label)+'</button>');
  return '<div class="subnet-flow-step"><span class="flow-step-title">Subnet resources</span><span class="flow-step-links">'+links.join('')+'</span></div>';
}

function path(title,caption,steps) {
  const rows=steps.map((content,i)=>'<li><span class="flow-step-number" aria-hidden="true">'+(i+1)+'</span>'+content+'</li>');
  return '<details class="subnet-path"><summary><span class="flow-path-title">'+esc(title)+'</span>'+
    '<span class="flow-path-caption">'+caption+'</span></summary><ol aria-label="Path steps">'+rows.join('')+'</ol></details>';
}

function group(title,paths,empty) {
  return '<section class="subnet-flow-direction"><h4>'+title+'</h4>'+
    (paths.length?paths.join(''):'<p class="flow-unavailable">'+empty+'</p>')+'</section>';
}

export function renderSubnetPaths(ctx,subnet,table,acl,groups,resources) {
  if(!Array.isArray(table?.Routes))return '';
  const targets=routeTargets(ctx,subnet,table), incoming=[], outgoing=[];
  const tableStep=step('Route table',gn(table,table.RouteTableId)+' · '+plural(table.Routes.length,'route'),sectionLink('Route Table'));
  const resource=resourceStep(resources);
  const inbound=[tableStep,aclStep(acl,false),groupStep(groups,false),resource];
  const outbound=[resource,groupStep(groups,true),aclStep(acl,true),tableStep];
  for(const g of targets){
    const ranges=esc([...g.destinations].join(', ')||'Destination not reported');
    const caption=g.label+' · '+ranges;
    if(g.source){
      const source=g.source[0].toUpperCase()+g.source.slice(1);
      incoming.push(path(source+' to subnet',caption,[step(source,'Traffic origin'),gatewayStep(g),...inbound]));
    }
    outgoing.push(path('Subnet to '+(g.source||g.kind),caption,[...outbound,gatewayStep(g),step('Route destination',ranges)]));
  }
  const local=table.Routes.filter(r=>r?.GatewayId==='local' && (!r.State||r.State==='active'));
  if(local.length){
    const ranges=esc(local.map(r=>r.DestinationCidrBlock||r.DestinationIpv6CidrBlock).filter(Boolean).join(', ')||'Local route');
    if(!incoming.length)incoming.push(path('VPC to subnet',ranges,[step('Local network',ranges),...inbound]));
    if(!outgoing.length)outgoing.push(path('Subnet to VPC',ranges,[...outbound,step('Local network',ranges)]));
  }
  return '<div class="dp-flow-paths">'+group('Ingress',incoming,'No inbound path mapped.')+
    group('Egress',outgoing,'No outbound path mapped.')+'</div>';
}
