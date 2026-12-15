// Keep the public resource key for display; use additional identity evidence only
// to decide which baseline and current rows represent the same AWS resource.
function scopeOf(resource) {
  const arn = [resource.Arn,resource.ARN,resource.arn,resource.DBInstanceArn,resource.FunctionArn,
    resource.serviceArn,resource.LoadBalancerArn,resource.ClusterArn,resource.CacheClusterArn]
    .find(value => typeof value === 'string' && value.startsWith('arn:')) || '';
  const parts = arn.split(':');
  const known = value => value && !['default','unknown'].includes(value) ? value : '';
  const identity=parts[4] || resource.OwnerId || resource.AccountId || known(resource._accountId);
  const numericAccount=/^\d{12}$/.test(identity) ? identity : '';
  // An import alias can identify two labeled files but cannot contradict an AWS account number.
  return [arn,numericAccount,parts[3] || known(resource._region),resource.clusterArn || '',
    numericAccount ? '' : identity];
}

function scopeScore(left,right) {
  let score = 0;
  for (let i=0;i<left.length;i++) {
    if (!left[i] || !right[i]) continue;
    if (left[i] !== right[i]) return -1;
    score++;
  }
  return score;
}

function indexed(resources,field) {
  const groups = new Map();
  for (const resource of resources) {
    const key = resource[field];
    if (!key) continue;
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push({resource,scope:scopeOf(resource)});
  }
  return groups;
}

function matchingRows(before,after,key) {
  const left = new Set(before), right = new Set(after), pairs = [];
  for (let score=5;score>=0;score--) {
    const candidates=[];
    const leftCounts=new Map(), rightCounts=new Map();
    for (const b of left) for (const c of right) {
      if (scopeScore(b.scope,c.scope)!==score) continue;
      candidates.push([b,c]);
      leftCounts.set(b,(leftCounts.get(b)||0)+1); rightCounts.set(c,(rightCounts.get(c)||0)+1);
    }
    for (const [b,c] of candidates) {
      if (leftCounts.get(b)!==1 || rightCounts.get(c)!==1) {
        throw new Error('Multiple records share '+key+' without enough identity information to match them.');
      }
      pairs.push([b.resource,c.resource]); left.delete(b); right.delete(c);
    }
  }
  for (const b of left) pairs.push([b.resource,null]);
  for (const c of right) pairs.push([null,c.resource]);
  return pairs;
}

export function* getDiffPairs(baseline,current,keyField) {
  const base=indexed(baseline,keyField), live=indexed(current,keyField);
  const keys=new Set([...base.keys(),...live.keys()]);
  for (const key of keys) {
    const pairs=matchingRows(base.get(key)||[],live.get(key)||[],key);
    for (const [before,after] of pairs) {
      const scope=scopeOf(after||before);
      const scopeLabel=scope[0]||[scope[1]||scope[4],scope[2],scope[3]].filter(Boolean).join(' / ');
      yield {key,before,after,sharedKey:pairs.length>1,scopeLabel};
    }
  }
}

