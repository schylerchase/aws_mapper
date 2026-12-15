const fs=require('node:fs');
const path=require('node:path');

const rootDefault=path.resolve(__dirname,'../..');
const interactive=new Set(['button','input','select','textarea','summary']);
const proxies=new Set(['loadDemo','layoutMode','hubVpcName']);
const desktop=new Set(['budrExportXLSX','scanAwsBtn','scanProfile','scanRegion','scanCancel','scanStart','scanAbort','scanDone','scanEdit']);
const stable=/^[A-Za-z_][\w-]*$/;

// Follow source entrypoints that actually contribute to the shipped renderer.
// Historical copies, test markup, dependencies and minified output are not declarations.
function sourceFiles(root){
  const seen=new Set(['index.html']);
  function include(file){
    if(seen.has(file))return;
    seen.add(file);
    const source=fs.readFileSync(path.join(root,file),'utf8');
    for(const m of source.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?:[^;]{0,1800}?\sfrom\s*)?['"](\.[^'"]+?\.js)['"]/g)){
      include(path.posix.normalize(path.posix.join(path.posix.dirname(file),m[1])));
    }
  }
  for(const file of ['src/app-core.js','src/main.js','src/exports/index.js'])include(file);
  return [...seen];
}

function attribute(text,key){
  for(const match of text.matchAll(/(?:^|\s)([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>/]+))/gi)){
    if(match[1].toLowerCase()===key)return match[2]??match[3]??match[4];
  }
}

function declarationKind(id,type){
  if(desktop.has(id))return 'desktop-only';
  if(type==='hidden')return 'hidden-input';
  if(type==='file')return 'file-input';
  if(proxies.has(id))return 'proxy';
  return 'control';
}

function locations(source) {
  const starts=[0];
  for(let i=0;i<source.length;i++)if(source[i]==='\n')starts.push(i+1);
  return index=>{
    let lo=0,hi=starts.length;
    while(lo+1<hi){const mid=(lo+hi)>>1;if(starts[mid]<=index)lo=mid;else hi=mid;}
    return lo+1;
  };
}

function matchMarkup(source,record){
  // Preserve source offsets. A literal element in an HTML string is included; a
  // concatenated or interpolated id such as "row-${id}" is a runtime family.
  const markup=source.replace(/<!--[\s\S]*?-->|^\s*\/\/[^\n]*/gm,comment=>comment.replace(/[^\n]/g,' '));
  for(const match of markup.matchAll(/<([a-z][\w:-]*)(?=[\s/>])((?:[^<>]|<(?![a-z/!]))*)>/gi)){
    const tag=match[1].toLowerCase(), attrs=match[2].replace(/\\(["'])/g,'$1');
    if(!interactive.has(tag)&&!(tag==='a'&&attribute(attrs,'href')!==undefined)&&!['button','tab'].includes(attribute(attrs,'role')))continue;
    const id=attribute(attrs,'id');
    if(id&&stable.test(id))record(id,tag,declarationKind(id,attribute(attrs,'type')),match.index);
  }
}

function matchConstructors(source,record){
  for(const match of source.matchAll(/\b(\w+)\s*=\s*document\.createElement\(['"](button|input|select|textarea|summary|a)['"]\)/g)){
    const variable=match[1],follow=source.slice(match.index+match[0].length).split(/\n\s*[}\n]/,1)[0].slice(0,800);
    const id=new RegExp('\\b'+variable+'\\.id\\s*=\\s*([\'"])([A-Za-z_][\\w-]*)\\1\\s*(?=[;,]|$)').exec(follow);
    if(!id)continue;
    const type=new RegExp('\\b'+variable+'\\.type\\s*=\\s*([\'"])([a-z]+)\\1').exec(follow)?.[2];
    record(id[2],match[2],declarationKind(id[2],type),match.index);
  }
}

function matchRegistry(source,declaration,tag,prefix,record){
  const start=source.indexOf(declaration);if(start<0)return;
  const end=source.indexOf('\n];',start);if(end<0)return;
  for(const m of source.slice(start,end).matchAll(/\{\s*id\s*:\s*['"]([A-Za-z_][\w-]*)['"]/g)){
    record(prefix+m[1],tag,'control',start+m.index);
  }
}

function fixedButtonActions(source,record){
  const html=source.replace(/<!--[\s\S]*?-->/g,x=>x.replace(/[^\n]/g,' '));
  for(const match of html.matchAll(/<button\b([^>]*)>/gi)){
    const attrs=match[1];
    if(attribute(attrs,'id'))continue;
    const choices=[['data-theme-choice',v=>'sidebar/theme:'+v],['data-layout',v=>'map/button[data-layout='+v+']'],
      ['data-tb-click',v=>'map/overflow:'+v],['data-fa-mode',v=>'map/analysis-mode:'+v],['data-dir',v=>'map/fw-tab:'+v]];
    const action=choices.find(([name])=>attribute(attrs,name));
    if(!action)throw Error('A button in index.html needs a stable ID or a registered action at offset '+match.index);
    record(action[1](attribute(attrs,action[0])),'button','control',match.index);
  }
}

function getDeclaredControls(root=rootDefault){
  const controls=new Map();
  for(const file of sourceFiles(root)){
    const source=fs.readFileSync(path.join(root,file),'utf8').replace(/\r\n/g,'\n');
    const line=locations(source);
    const documents=[...source.matchAll(/^(?:async )?function (?:_rptFullHTML|_exportComplianceHTML)\(/gm)].map(m=>{
      const rest=source.slice(m.index+1),next=/\n(?:async )?function \w+\(/.exec(rest);
      return [m.index,next?m.index+1+next.index:source.length];
    });
    function record(id,tag,kind,index){
      if(documents.some(([start,end])=>index>=start&&index<end))kind='generated-document';
      const linePrefix=source.slice(source.lastIndexOf('\n',index)+1,index);
      if(/if\s*\(\s*_isElectron\s*\)\s*[^;]*$/.test(linePrefix))kind='desktop-only';
      const entry=controls.get(id)||{id,tag,kind,sources:[]};
      const location=file+':'+line(index);
      if(!entry.sources.includes(location))entry.sources.push(location);
      controls.set(id,entry);
    }
    const recordId=(name,tag,kind,index)=>record('#'+name,tag,kind,index);
    if(file==='index.html')fixedButtonActions(source,record);
    matchMarkup(source,recordId);
    if(file.endsWith('.js'))matchConstructors(source,recordId);
    if(file==='src/app-core.js'){
      matchRegistry(source,'const inputSections=[','textarea','',recordId);
      matchRegistry(source,'var _RPT_MODULES=[','input','rpt-section-',recordId);
    }
  }
  return [...controls.values()].sort((a,b)=>a.id.localeCompare(b.id));
}

module.exports={getDeclaredControls,matchMarkup,matchConstructors,fixedButtonActions};

