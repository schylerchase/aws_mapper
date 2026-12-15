import {esc,getLoadBalancerLabel} from './utils.js';

const names={ALB:'Application load balancer',NLB:'Network load balancer',GWLB:'Gateway load balancer',LB:'Load balancer'};

function identifier(label,value,ui){
  const copy=value?'<button type="button" class="copyable lb-copy" aria-label="Copy '+label+'" data-copy="'+esc(value)+'">Copy</button>':'';
  return '<div class="lb-identifier"><div class="lb-field-label"><span>'+label+'</span>'+copy+'</div>'+
    '<code>'+ui.value(value)+'</code></div>';
}

function overview(lb,ui){
  const state=lb.State?.Code;
  const status='<span class="lb-state'+(state==='active'?' is-active':'')+'">'+ui.value(state)+'</span>';
  return '<div class="lb-specs">'+ui.facts([['Scheme',ui.value(lb.Scheme)],['State',status],['IP address type',ui.value(lb.IpAddressType)]])+'</div>'+
    identifier('DNS name',lb.DNSName,ui)+identifier('ARN',lb.LoadBalancerArn,ui);
}

function placements(zones,ui){
  if(!Array.isArray(zones))return '';
  if(!zones.length)return '<p class="lb-empty">No zones listed.</p>';
  const rows=zones.filter(Boolean).map(z=>'<tr><td>'+ui.value(z.ZoneName)+'</td><td><code>'+ui.value(z.SubnetId)+'</code></td></tr>');
  return '<table class="lb-zones"><thead><tr><th scope="col">Availability zone</th><th scope="col">Subnet</th></tr></thead><tbody>'+rows.join('')+'</tbody></table>';
}

function networkFields(lb,ui){
  let html='<dl class="lb-network-id"><dt>VPC</dt><dd><code>'+ui.value(lb.VpcId)+'</code></dd></dl>'+placements(lb.AvailabilityZones,ui);
  if(Array.isArray(lb.SecurityGroups)){
    const ids=[...new Set(lb.SecurityGroups)].map(id=>'<li><code>'+esc(id)+'</code></li>');
    html+='<div class="lb-groups"><h4>Security groups</h4>'+(ids.length?'<ul>'+ids.join('')+'</ul>':'<p>None listed</p>')+'</div>';
  }
  return html;
}

function targetGroups(groups,ui){
  const rows=groups.map(g=>'<li><strong>'+ui.value(g.TargetGroupName||g.TargetGroupArn)+'</strong><span>'+
    ui.value([g.Protocol,g.Port].filter(v=>v!=null).join(' '))+'</span></li>');
  return '<ul class="lb-targets">'+rows.join('')+'</ul>';
}

export function loadBalancerRecord(lb,ctx,ui){
  const kind=names[getLoadBalancerLabel(lb.Type)], arn=lb.LoadBalancerArn;
  const groups=arn && ctx.tgByAlb?.[arn];
  const sections=[ui.section('Overview','',overview(lb,ui),true),ui.section('Network','',networkFields(lb,ui),true)];
  if(groups?.length)sections.push(ui.section('Target groups',groups.length,targetGroups(groups,ui),true));
  return {label:kind,className:'lb-record',title:'<h2 class="gateway-heading-name">'+esc(lb.LoadBalancerName||arn||kind)+'</h2>',
    subtitle:esc(kind),body:sections.join('')};
}
