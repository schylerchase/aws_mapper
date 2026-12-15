// Both syntaxes are serialized from the same resource blocks. Terraform references
// are explicit so imported names and tag values stay literal, including template markers.
const EXPRESSION = Symbol('Terraform expression');
const BLOCKS = Symbol('Terraform nested blocks');
const JSON_DEFAULTS = Symbol('Optional provider attributes required by JSON configuration');
export const tfExpression = text => ({[EXPRESSION]:String(text)});
export const tfBlocks = (...bodies) => ({[BLOCKS]:bodies});
export const tfAttributeBlocks = (defaults,...bodies) => ({[BLOCKS]:bodies,[JSON_DEFAULTS]:defaults});

function literal(value) {
  return value.replace(/\$\{|%\{/g, marker => marker[0]+marker);
}
const identifier = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const entries = object => Object.entries(object).filter(([,value])=>value!==undefined);
const block = (type,labels,body) => ({type,labels,body});

function valueForJson(value, raw=false) {
  if(value?.[EXPRESSION] !== undefined) return raw ? value[EXPRESSION] : '${'+value[EXPRESSION]+'}';
  if(value?.[BLOCKS] !== undefined){
    const defaults=value[JSON_DEFAULTS];
    return value[BLOCKS].map(body=>bodyForJson(defaults?{...defaults,...Object.fromEntries(entries(body))}:body));
  }
  if(Array.isArray(value)) return value.map(entry=>valueForJson(entry,raw));
  if(value && typeof value==='object') return Object.fromEntries(entries(value).map(([k,v])=>[k,valueForJson(v,raw)]));
  if(typeof value==='string') return raw ? value : literal(value);
  return value;
}

function bodyForJson(body,type) {
  return Object.fromEntries(entries(body).map(([name,value])=>{
    const raw=type==='variable' || (type==='import' && name==='to') || (type==='module' && name==='source');
    if(name==='required_providers' && type==='terraform') return [name,bodyForJson(value[BLOCKS][0])];
    return [name,valueForJson(value,raw)];
  }));
}

function jsonFile(blocks) {
  const root=Object.create(null);
  for(const {type,labels,body} of blocks) {
    const item=bodyForJson(body,type);
    if(type==='import'){(root.import??=[]).push(item);continue;}
    if(!labels.length){root[type]=item;continue;}
    let parent=root[type]??=Object.create(null);
    for(const label of labels.slice(0,-1))parent=parent[label]??=Object.create(null);
    const key=labels.at(-1);
    if(Object.hasOwn(parent,key))throw new Error('Duplicate Terraform block '+[type,...labels].join('.'));
    parent[key]=item;
  }
  return JSON.stringify(root,null,2)+'\n';
}

function hclValue(value) {
  if(value?.[EXPRESSION] !== undefined)return value[EXPRESSION];
  if(Array.isArray(value))return '['+value.map(hclValue).join(', ')+']';
  if(value && typeof value==='object'){
    return '{'+entries(value).map(([k,v])=>(identifier.test(k)?k:JSON.stringify(literal(k)))+' = '+hclValue(v)).join(', ')+'}';
  }
  return typeof value==='string'?JSON.stringify(literal(value)):JSON.stringify(value);
}

function hclBody(body,depth) {
  const out=[], indent='  '.repeat(depth);
  for(const [key,value] of entries(body)){
    const name=identifier.test(key)?key:JSON.stringify(literal(key));
    if(value?.[BLOCKS] !== undefined){
      for(const child of value[BLOCKS])out.push(indent+name+' {',...hclBody(child,depth+1),indent+'}');
    }else{
      out.push(indent+name+' = '+hclValue(value));
    }
  }
  return out;
}

function hclFile(blocks) {
  return blocks.map(({type,labels,body,comment})=>{
    const header=[type,...labels.map(label=>JSON.stringify(label))].join(' ');
    const prefix=comment?'# '+String(comment).replace(/[\r\n]+/g,' ')+'\n':'';
    return prefix+[header+' {',...hclBody(body,1),'}'].join('\n');
  }).join('\n\n')+'\n';
}

function providerRequirement(){
  return block('terraform',[],{required_version:'>= 1.5.0',required_providers:tfBlocks({aws:{source:'hashicorp/aws',version:'~> 5.0'}})});
}

function variableBlock(v,hasDefault){
  return block('variable',[v.name],{type:tfExpression(v.type),description:v.description,default:hasDefault?v.default:undefined});
}

export function renderTerraformFiles(inventory,options={}) {
  const {blocks,imports,region,warnings,stats}=inventory;
  const json=options.format==='json', modular=Boolean(options.modular), vars=options.includeVars!==false;
  const suffix=json?'.tf.json':'.tf', filename='main'+suffix, serialize=json?jsonFile:hclFile;
  const inputs=(inventory.variables||[]).filter(variable=>vars || variable.required);
  const regionVariable={name:'aws_region',type:'string',description:'AWS region',default:region};
  const variables=vars?[regionVariable,...inputs]:inputs;
  const root=[providerRequirement(),...variables.map(v=>variableBlock(v,true)),block('provider',['aws'],{
    region:vars?tfExpression('var.aws_region'):region,
    default_tags:tfBlocks({tags:{ManagedBy:'terraform',GeneratedBy:'aws-mapper'}})
  })];
  const files={};
  if(modular){
    const args=Object.fromEntries(inputs.map(v=>[v.name,tfExpression('var.'+v.name)]));
    root.push(block('module',['network'],{source:'./modules/network',...args}));
    files['modules/network/'+filename]=serialize([providerRequirement(),...inputs.map(v=>variableBlock(v,false)),...blocks]);
  }else{
    root.push(...blocks);
  }
  if((options.mode||'import')==='import'){
    for(const {to,id} of imports)root.push(block('import',[],{to:tfExpression((modular?'module.network.':'')+to),id}));
  }
  const code=serialize(root);
  return {code,files:{[filename]:code,...files},warnings,stats};
}
