import {parseCIDR,cidrContains} from './cidr-engine.js';

export function getSubnetIPv4Capacity(subnet) {
  const range=parseCIDR(subnet.CidrBlock), available=subnet.AvailableIpAddressCount;
  const unknown=note=>({available:null,usable:null,note});
  if(subnet.Ipv6Native || !range || range.prefix<16 || range.prefix>28)
    return unknown('A valid AWS IPv4 subnet CIDR is required to calculate capacity.');
  if(!Number.isInteger(available) || available<0 || available>range.size)
    return unknown('A valid available IPv4 address count was not supplied.');
  // BYOIP address space can have a different reservation policy.
  const standard=['10.0.0.0/8','172.16.0.0/12','192.168.0.0/16','100.64.0.0/10'].some(block=>cidrContains(block,subnet.CidrBlock));
  if(!standard)return {available,usable:null,note:'The IPv4 reservation policy for this address range is unknown.'};
  const usable=range.size-5;
  if(available>usable)return unknown('The available IPv4 address count exceeds this subnet’s usable capacity.');
  return {available,usable,note:range.size+' total − 5 AWS reserved = '+usable+' usable'};
}

export function subnetCapacityView(subnet) {
  const {available,usable,note}=getSubnetIPv4Capacity(subnet);
  const prefix='<div class="dp-capacity-heading"><strong>IP Capacity</strong><span>';
  if(usable==null){
    const summary=available==null?'IPv4 availability unknown':available+' IPv4 available';
    const hasCapacityFields=subnet.CidrBlock || subnet.Ipv6Native || subnet.AvailableIpAddressCount!=null;
    const html=hasCapacityFields?'<div class="dp-capacity">'+prefix+'Unknown</span></div><p>'+note+'</p></div>':'';
    return {summary,color:'var(--text-secondary)',html};
  }
  const unavailable=usable-available, percent=(unavailable/usable)*100;
  const label=percent>0&&percent<1?'&lt;1':percent>99&&percent<100?'&gt;99':String(Math.round(percent));
  const color=percent>=90?'var(--accent-red)':percent>=70?'var(--accent-orange)':'var(--accent-green)';
  const summary=available+'/'+usable+' IPv4 available';
  const html='<div class="dp-capacity" style="--usage-color:'+color+'">'+prefix+label+'% ('+unavailable+' of '+usable+' unavailable)</span></div>'+
    '<div class="dp-capacity-track" aria-hidden="true"><div style="width:'+percent+'%"></div></div><p>'+note+'</p></div>';
  return {summary,color,html};
}
