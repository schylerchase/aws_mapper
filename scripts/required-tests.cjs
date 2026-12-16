const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {checkVersion,semanticChanges}=require('./version-policy.cjs');
const {parse}=require('@babel/parser');

const runnable=/^tests\/(?:[^/]+\.spec\.js|unit\/[^/]+\.test\.mjs|collector\/(?:bash|powershell)\.test\.cjs|electron\/packaged\.test\.cjs)$/;
const generated=new Set(['dist/app.bundle.js','dist/core.bundle.js','package-lock.json']);

function implementation(path){
  if(generated.has(path)||/\.(?:md|txt|png|jpe?g|ico|icns|woff2?)$/i.test(path))return false;
  if(path.startsWith('tests/'))return path.startsWith('tests/rc/')||path.startsWith('tests/parallels/');
  return true;
}

function git(args){
  return execFileSync('git',args,{encoding:'utf8',maxBuffer:32*1024*1024});
}

function visit(node,callback){
  if(!node?.type||callback(node)===false)return;
  for(const child of Object.values(node)){
    if(Array.isArray(child))child.forEach(item=>visit(item,callback));
    else if(child?.type)visit(child,callback);
  }
}

function method(node){
  const callee=node.callee;
  if(callee?.type==='Identifier')return callee.name;
  return callee?.object?.name+'.'+callee?.property?.name;
}

function isAssertion(node){
  if(node.type!=='CallExpression')return false;
  if(/^assert(?:\.\w+)?$/.test(method(node)))return node.arguments.length>0;
  if(!/^to[A-Z]/.test(node.callee.property?.name))return false;
  let target=node.callee.object;
  if(target.property?.name==='not')target=target.object;
  return target.type==='CallExpression'&&['expect','expect.soft'].includes(method(target));
}

// Ignore diagnostic messages and formatting when comparing assertion behavior.
function fingerprint(call,tokens){
  const name=method(call);
  const count=/^assert(\.ok)?$/.test(name)?1:2;
  const args=name.startsWith('assert')?call.arguments.slice(0,count):call.arguments;
  let target=call.callee.object;
  if(target?.property?.name==='not')target=target.object;
  const end=args.at(-1)?.end??call.callee.end;
  const parts=tokens.filter(t=>t.start>=call.start&&t.end<=end&&typeof t.type!=='string');
  const message=target?.arguments?.[1];
  const relevant=message?parts.filter(t=>t.start<target.arguments[0].end||t.start>=target.end-1):parts;
  return JSON.stringify(relevant.map(t=>[t.type.label,t.value]));
}

function collectAssertions(node,tokens){
  const checks=[];
  let skipped=false;
  visit(node,child=>{
    if(child.type==='CallExpression'&&/^(?:test|t)\.(skip|fixme|todo)$/.test(method(child)))skipped=true;
    if(!isAssertion(child))return;
    checks.push(fingerprint(child,tokens));
    return false;
  });
  return skipped?[]:checks;
}

function analyze(source){
  const ast=parse(source,{sourceType:'unambiguous',tokens:true});
  const links=new Map();
  for(const c of ast.comments){
    const paths=c.value.trim().match(/^Covers:\s+(.+)$/)?.[1];
    if(paths&&c.type==='CommentLine')links.set(c.loc.end.line+1,paths.split(/\s+/));
  }
  const checks=new Map();
  visit(ast.program,node=>{
    if(node.type!=='CallExpression')return;
    if(['skip','only','fixme','todo'].includes(node.callee.property?.name))return false;
    if(method(node)!=='test')return;
    const fn=node.arguments.at(-1);
    if(!['ArrowFunctionExpression','FunctionExpression'].includes(fn?.type))return false;
    if(node.arguments.some(arg=>arg.properties?.some(p=>['skip','todo','only'].includes(p.key?.name)&&p.value?.type==='BooleanLiteral'&&p.value.value)))return false;
    const paths=links.get(node.loc.start.line)||[];
    for(const key of collectAssertions(fn.body,ast.tokens)){
      checks.set(key,[...(checks.get(key)||[]),...paths]);
    }
    return false;
  });
  return checks;
}

function checkChanges(changes){
  const missing=new Set(changes.map(x=>x.path).filter(implementation));
  if(!missing.size)return;
  for(const {path,before,after} of changes){
    if(!runnable.test(path)||!after)continue;
    const next=analyze(after);
    const previous=analyze(before||'');
    for(const [key,paths] of next){
      if(!previous.has(key))paths.forEach(file=>missing.delete(file));
    }
  }
  if (missing.size) throw Error('Missing tests for ' + [...missing].join(', ') +
    '. Add a changed assertion in a runnable test with a // Covers: path comment.');
}

function diff(args){
  const fields=git(['diff','--raw','--no-abbrev','--no-renames','-z',...args,'--']).split('\0');
  const changes=[];
  for(let i=0;i<fields.length-1;i+=2){
    const [,,oldId,newId,status]=fields[i].split(' ');
    const path=fields[i+1];
    if(status==='U')throw Error('Unmerged file '+path);
    const change={path};
    if((runnable.test(path)||['package.json','index.html'].includes(path))&&!/^0+$/.test(newId)){
      change.after=git(['cat-file','blob',newId]);
      if(!/^0+$/.test(oldId))change.before=git(['cat-file','blob',oldId]);
    }
    changes.push(change);
  }
  return changes;
}

function validateChanges(changes,base,head,message){
  const files=semanticChanges(changes);
  checkChanges(files);
  if(!changes.length||changes.some(c=>c.path==='package.json'&&!c.before))return;
  const paths=files.map(c=>c.path);
  const before={'package.json':git(['show',base+':package.json'])};
  const after={};
  for(const file of ['package.json','package-lock.json','index.html','README.md']){
    after[file]=git(['show',head+':'+file]);
  }
  checkVersion(paths,before,after,message);
}

function validateStaged(message){
  validateChanges(diff(['--cached']),'HEAD','',message);
}

function validateRange(base,head,mergeBase=false){
  for(const id of [base,head]){
    if(!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(id))throw Error('Invalid revision for test checks');
  }
  if(/^0+$/.test(base)){
    const ref=git(['for-each-ref','--format=%(refname)','refs/remotes/origin/main']).trim();
    if(!ref)throw Error('First push needs origin/main locally. Fetch the base branch first.');
    base=ref;
    mergeBase=true;
  }
  const start=mergeBase?git(['merge-base',base,head]).trim():base;
  const message=git(['cat-file','-t',head]).trim()==='commit'?
    git(['log','--format=%B',start+'..'+head]):'';
  validateChanges(diff([start,head]),start,head,message);
}

if(require.main===module){
  const {TEST_BASE,TEST_HEAD,GITHUB_EVENT_NAME}=process.env;
  if(process.argv[2]==='--message')validateStaged(readFileSync(process.argv[3],'utf8'));
  else validateRange(TEST_BASE,TEST_HEAD,GITHUB_EVENT_NAME==='pull_request');
}

module.exports={checkChanges,validateStaged,validateRange};
