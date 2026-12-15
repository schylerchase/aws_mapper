import catalog from '../../scripts/collector-catalog.json' with {type:'json'};

const byFile = new Map(catalog.map(s=>[s.file,s]));
const byLabel = new Map(catalog.map(s=>[s.label,s]));
const manifest = '_export-log.json';

function parse(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value.replace(/^\uFEFF/,'')); } catch { return null; }
}

function countRows(payload, paths) {
  if (!payload || Array.isArray(payload) || typeof payload !== 'object') return null;
  let total=0;
  for(const path of paths){
    const rows=path.split('.').reduce((value,key)=>value?.[key],payload);
    if(!Array.isArray(rows))return null;
    const validRow=path==='QueueUrls'?r=>typeof r==='string':r=>r && typeof r==='object' && !Array.isArray(r);
    if(!rows.every(validRow))return null;
    total+=rows.length;
  }
  return total;
}

function problemFor(entry, payload, paths) {
  if(entry.status==='ERROR'||entry.status==='PARTIAL')return 'ERROR';
  if(entry.status!=='OK'&&entry.status!=='EMPTY')return 'INVALID';
  if(payload===undefined)return 'MISSING';
  const actual=countRows(payload,paths);
  if(actual===null || (actual===0)!==(entry.status==='EMPTY'))return 'INVALID';
  // Older logs identified sources by label and byte size only.
  if((entry.file||entry.count!==undefined) && actual!==entry.count)return 'INVALID';
  return null;
}

// ERROR, duplicate lines, missing files, invalid envelopes and stale counts
// must never become affirmative evidence by falling back to another JSON file.
export function reconcileCollectorDirectory(files,matchInput) {
  const textareas={},issues={};
  const snapshot=Object.hasOwn(files,manifest);
  if(!snapshot){
    for(const [file,raw] of Object.entries(files)){
      const data=parse(raw);
      if(data && typeof data==='object'){
        const id=matchInput(file,data);
        if(id)textareas[id]=data;
      }
    }
    return {textareas,issues,snapshot};
  }
  const parsed=parse(files[manifest]);
  const rows=Array.isArray(parsed)?parsed:[parsed];
  const seen=new Set();
  for(const entry of rows){
    if(!entry || typeof entry!=='object')continue;
    const spec=entry.file?byFile.get(entry.file):byLabel.get(entry.label);
    if(!spec)continue;
    const id=matchInput(spec.file);
    if(!id)continue;
    const data=parse(files[spec.file]);
    const issue=seen.has(id)?'INVALID':problemFor(entry,data,spec.paths);
    seen.add(id);
    if(issue){issues[id]=issue;delete textareas[id]}
    else textareas[id]=data;
  }
  return {textareas,issues,snapshot};
}

function attachGlobals(context,globals,merge) {
  for(const [id,data] of Object.entries(globals.textareas)){
    if(context.issues[id])continue;
    const local=context.textareas[id];
    context.textareas[id]=local?merge(local,data):data;
  }
  for(const id of Object.keys(globals.issues))delete context.textareas[id];
  Object.assign(context.issues,globals.issues);
  context.snapshot ||= globals.snapshot;
}

function profileSources(profile,label,match,merge) {
  const globals=reconcileCollectorDirectory(profile.files||{},match);
  const rows=Object.entries(profile.regions||{}).sort(([a],[b])=>a.localeCompare(b)).map(([region,files])=>({
    ...reconcileCollectorDirectory(files,match),folderRegion:region,accountLabel:label?label+' / '+region:region
  })).filter(c=>c.snapshot||Object.keys(c.textareas).length);
  if(!rows.length)return [{...globals,accountLabel:label}];
  attachGlobals(rows[0],globals,merge);
  // A scope containing only failures has no resource owner identifier to read.
  // Its sibling regions belong to the same selected collector profile.
  const owners=new Set(rows.flatMap(c=>(c.textareas.in_vpcs?.Vpcs||[]).map(v=>v.OwnerId)).filter(v=>/^\d{12}$/.test(v)));
  const accountId=/^\d{12}$/.test(label)?label:owners.size===1?[...owners][0]:label;
  return rows.map(c=>({...c,accountId}));
}

export function folderInventorySources(result,match,merge){
  if(result._structure==='multi-profile'){
    const sources=Object.entries(result.profiles||{}).sort(([a],[b])=>a.localeCompare(b))
      .flatMap(([label,profile])=>profileSources(profile,label,match,merge));
    if(sources.length)attachGlobals(sources[0],reconcileCollectorDirectory(result.files||{},match),merge);
    return sources;
  }
  return profileSources(result,'',match,merge);
}

