import {tfExpression} from './terraform-format.js';
import {kinds,scopedResources,includeDesign} from './terraform-scope.js';
import {networkBody,networkChildren} from './terraform-network.js';
import {workloadBody} from './terraform-workloads.js';

const cleanName = value => String(value||'resource').replace(/[^a-z0-9_]/gi,'_').replace(/^[0-9]/,'r$&').toLowerCase();
const owner = r=>r._accountId||r.OwnerId||'';
const region = r=>r._region||r.Region||r.AvailabilityZone?.replace(/[a-z]$/,'')||r.Placement?.AvailabilityZone?.replace(/[a-z]$/,'')||'';
function register(resources) {
  const entries=[],byId=new Map(),names=new Set();
  function reserve(type,base){
    base=cleanName(base);
    let name=base,i=2;
    while(names.has(type+'.'+name))name=base+'_'+i++;
    names.add(type+'.'+name);return name;
  }
  for(const [key,[type,idKey,nameKey]] of Object.entries(kinds)){
    const values=resources[key].map(r=>{
      const id=r[idKey]||r[nameKey];
      const name=r.Tags?.find(t=>t.Key==='Name')?.Value||r[nameKey]||id;
      return {key,r,id,type,base:cleanName(name),stable:[owner(r),region(r),id,name].join('|')};
    }).sort((a,b)=>a.base.localeCompare(b.base)||a.stable.localeCompare(b.stable));
    for(const value of values){
      const name=reserve(type,value.base), entry={...value,name,address:type+'.'+name};
      entries.push(entry);
      if(entry.id){if(!byId.has(entry.id))byId.set(entry.id,[]);byId.get(entry.id).push(entry);}
    }
  }
  return {entries,byId,reserve};
}

function references(byId,current){
  return (id,attr='id')=>{
    if(id==null||id==='')return undefined;
    const compatible=(a,b)=>!a||!b||a==='default'||b==='default'||a==='unknown'||b==='unknown'||a===b;
    const matches=(byId.get(id)||[]).filter(e=>compatible(owner(e.r),owner(current))&&compatible(region(e.r),region(current)));
    return matches.length===1?tfExpression(matches[0].address+'.'+attr):id;
  };
}

function importId(entry){
  const r=entry.r;
  if(entry.key==='ecsServices'){
    const cluster=r.clusterArn?.split('/').pop();
    return cluster&&r.serviceName?cluster+'/'+r.serviceName:undefined;
  }
  if(entry.key==='lambdaFns')return r.FunctionName;
  return r[kinds[entry.key][1]];
}

function renderResource(state,entry){
  const ref=references(state.byId,entry.r);
  function required(value,field,type='string'){
    if(value!=null&&value!=='')return value;
    const name=entry.type+'_'+entry.name+'_'+field;
    if(!state.variables.has(name))state.variables.set(name,{name,type,required:true,description:field+' for '+entry.address+' (supply at plan time)'});
    return tfExpression('var.'+name);
  }
  const options={ref,required,warn:message=>state.warnings.add(message),cyclic:state.cyclic};
  const body=networkBody(entry,options)??workloadBody(entry,options);
  const tags=(entry.r.Tags||entry.r.TagList||[]).filter(t=>typeof t.Key==='string'&&!t.Key.startsWith('aws:'));
  if(tags.length)body.tags=Object.fromEntries(tags.map(t=>[t.Key,String(t.Value??'')]));
  const comment=entry.key==='vpcs'?'VPC: '+(entry.r.Tags?.find(t=>t.Key==='Name')?.Value ||entry.id ||entry.name):undefined;
  state.blocks.push({type:'resource',labels:[entry.type,entry.name],body,comment});
  const id=importId(entry);
  if(state.doImport&&id)state.imports.push({to:entry.address,id});
  for(const child of networkChildren(entry,options)){
    const name=state.reserve(child.type,entry.name+'_'+child.suffix);
    state.blocks.push({type:'resource',labels:[child.type,name],body:child.body});
    if(state.doImport&&child.id)state.imports.push({to:child.type+'.'+name,id:child.id});
  }
}

export function buildTerraformInventory(ctx={},opts={},detectCircularSGs){
  const resources=includeDesign(scopedResources(ctx||{},opts.scopeVpcId),opts.designIds);
  const registry=register(resources), cycles=detectCircularSGs(resources.sgs);
  const state={...registry,blocks:[],imports:[],variables:new Map(),warnings:new Set(),cyclic:new Set(cycles.flat()),doImport:(opts.mode||'import')==='import'};
  if(cycles.length)state.warnings.add('Circular security group rules are emitted as separate resources.');
  const accounts=new Set(registry.entries.map(e=>owner(e.r)).filter(x=>x&&x!=='default'));
  const regions=new Set(registry.entries.map(e=>region(e.r)).filter(x=>x&&x!=='global'&&x!=='unknown'));
  if(accounts.size>1||regions.size>1)state.warnings.add('Multiple AWS scopes are present. Separate resources by account and region and configure matching providers before planning imports or changes.');
  for(const entry of registry.entries)renderResource(state,entry);
  const inferredRegion=regions.values().next().value || opts.region || 'us-east-1';
  const addresses=Object.fromEntries([...registry.byId].filter(([,v])=>v.length===1).map(([id,[e]])=>[id,e.address]));
  return {region:inferredRegion,addresses,blocks:state.blocks,imports:state.imports,variables:[...state.variables.values()],warnings:[...state.warnings],
    stats:{vpcs:resources.vpcs.length,subnets:resources.subnets.length,sgs:resources.sgs.length,instances:resources.instances.length,total:state.blocks.length}};
}

