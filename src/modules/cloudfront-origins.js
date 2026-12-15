function canonicalHost(value){
  return typeof value==='string'?value.trim().toLowerCase().replace(/\.$/,''):'';
}

// Match the configured origin directly. A custom alias needs separate DNS evidence.
export function distributionsByLoadBalancer(distributions,loadBalancers){
  const targets=new Map(),index=Object.create(null);
  for(const lb of loadBalancers){
    const host=canonicalHost(lb.DNSName),arn=lb.LoadBalancerArn;
    if(!host||!arn)continue;
    if(!targets.has(host))targets.set(host,arn);
    else if(targets.get(host)!==arn)targets.set(host,null);
  }
  const seen=new Map();
  for(const dist of distributions)for(const origin of dist.Origins?.Items||[]){
    const target=targets.get(canonicalHost(origin?.DomainName));
    if(!target)continue;
    const id=dist.ARN||dist.Id||canonicalHost(dist.DomainName)||dist;
    if(!seen.has(target))seen.set(target,new Set());
    if(seen.get(target).has(id))continue;
    seen.get(target).add(id);
    (index[target]||=[]).push(dist);
  }
  return index;
}

