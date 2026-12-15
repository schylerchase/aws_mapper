const fs=require('node:fs');
const path=require('node:path');
const testRoot=path.resolve(__dirname,'..');
const lineCache=new Map();

function assertionSource(location){
  if(!location?.file)return null;
  const relative=path.relative(testRoot,location.file);
  if(relative.startsWith('..')||path.isAbsolute(relative))return null;
  if(!lineCache.has(location.file))lineCache.set(location.file,fs.readFileSync(location.file,'utf8').split(/\r?\n/));
  const lines=lineCache.get(location.file);
  let text=lines[location.line-1]?.trim()||'';
  // A multiline expectation may put its matcher on the next line.
  for(let n=location.line;n<Math.min(lines.length,location.line+5)&&!text.includes(';');n++){
    if(/^\s*(?:await\s+)?expect\b/.test(lines[n]))break;
    text+=' '+lines[n].trim();
  }
  return {source:'tests/'+relative.split(path.sep).join('/')+':'+location.line,text};
}

function captureSteps(result){
  const checked=[];
  function walk(steps,parents){
    for(const s of steps||[]){
      if(s.error)continue;
      if(s.category==='expect'){
        const code=assertionSource(s.location);
        if(code)checked.push({...code,after:s.startTime.getTime()+s.duration,parents});
      }
      walk(s.steps,s.category==='test.step'?[...parents,s.title]:parents);
    }
  }
  walk(result.steps,[]);
  return checked;
}

function readContracts(){
  const tables=['workspace','project','editors','dashboards','map-symbols'];
  return tables.flatMap(group=>{
    const file=path.join(__dirname,'control-outcomes-'+group+'.cjs');
    return fs.existsSync(file)?require(file):[];
  });
}

function matches(pattern,value){
  return pattern instanceof RegExp?pattern.test(value):pattern===value;
}
function proof(assertions,required,after){
  const expected=Array.isArray(required)?required:[required];
  if(!expected.length||expected.some(x=>typeof x!=='string'||!x.trim()))return null;
  const sources=expected.map(key=>assertions.find(s=>s.after>=after &&
    (key.startsWith('step:')?s.parents.includes(key.slice(5)):s.text.includes(key)))?.source);
  return sources.every(Boolean)?[...new Set(sources)]:null;
}

function controlOutcomes(controls,evidence,indirect,contracts=readContracts()){
  const byId=new Map();
  for(const [scenario,result,keys,required] of contracts){
    if(!Array.isArray(keys)||!required||!result)throw Error('Incomplete control contract: '+String(scenario));
    for(const id of keys){
      if(!byId.has(id))byId.set(id,[]);
      byId.get(id).push({scenario,result,required});
    }
  }
  const direct=new Map();
  for(const run of evidence)for(const s of run.assertions)for(const parent of s.parents){
    if(!parent.startsWith('control outcome | '))continue;
    const [,id,result]=parent.split(' | ');
    if(result && run.actions[id]!=null && s.after>=run.actions[id])direct.set(id,{id,verified:true,result,test:run.test,assertions:[s.source]});
  }
  const ids=new Set([...controls.map(c=>c.id),...byId.keys(),...direct.keys()]);
  return [...ids].sort().map(id=>{
    const action=indirect[id]?.via||id;
    const results=direct.has(id)?[direct.get(id)]:[], missing=[];
    for(const {scenario,result,required} of byId.get(id)||[]){
      let found;
      for(const run of evidence){
        if(run.actions[action]==null||!matches(scenario,run.test))continue;
        const assertions=proof(run.assertions,required,run.actions[action]);
        if(assertions){found={result,test:run.test,assertions};break;}
      }
      if(found)results.push(found);else missing.push(result);
    }
    if(results.length && !missing.length)return {id,verified:true,results,...(action!==id?{via:action}:{})};
    return {id,verified:false,results,missing,reason:missing.length?'Missing post-action proof':'No outcome contract'};
  });
}
module.exports={captureSteps,controlOutcomes};
