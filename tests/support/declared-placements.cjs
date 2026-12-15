const path=require('node:path');
const fs=require('node:fs');
const {placementKey}=require('./placement-coverage.cjs');

// Keep an untested top-level card visible in the report even when no fixture renders it.
function declaredPlacements(){
  const core=fs.readFileSync(path.join(__dirname,'../../src/app-core.js'),'utf8');
  const tree=core.match(/function buildResTree\([\s\S]+?return res;\s*\}/);
  if(!tree)throw Error('Map resource tree declaration has changed. Update placement discovery.');
  const kinds=new Set();
  for(const match of tree[0].matchAll(/\bres\s*\.\s*push\s*\(/g)){
    const argument=tree[0].slice(match.index+match[0].length);
    const type=argument.match(/^\s*\{\s*type\s*:\s*([^,}]+)/);
    if(!type)throw Error('Resource card declaration needs a placement check');
    const expr=type[1].trim(),literal=expr.match(/^['"]([A-Za-z][A-Za-z0-9_-]*)['"]$/);
    if(literal)kinds.add(literal[1]);
    else if(expr==='getLoadBalancerLabel(lb.Type)')for(const kind of ['ALB','NLB','GWLB','LB'])kinds.add(kind);
    else throw Error('Map card type needs an explicit placement check: '+expr);
  }
  if(!kinds.size)throw Error('No top-level map card types found');
  return ['grid','landingzone'].flatMap(layout=>[...kinds].map(kind=>placementKey(layout,kind)));
}
module.exports={declaredPlacements};
