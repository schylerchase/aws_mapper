const shipped=/^(?:src\/|libs\/|dist\/|build\/|(?:index\.html|main\.js|preload\.js|scan-access\.cjs|build(?:-export-kit)?\.js|logo.*\.png)$|scripts\/.*(?:\.ps1|\.sh|\.py|collector-catalog\.json)$)/;
const bumpNames=['major','minor','patch'];

function parts(version){
  if(!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)||
    !version.split('.').map(Number).every(Number.isSafeInteger))throw Error('Invalid app version '+version);
  return version.split('.').map(Number);
}

function requiredBump(message){
  if(/^[a-z]+(?:\([^)]+\))?!:|^BREAKING[ -]CHANGE:/m.test(message))return 0;
  return /^feat(?:\([^)]+\))?:/m.test(message)?1:2;
}

function checkMirrors(version,files){
  const lock=JSON.parse(files['package-lock.json']);
  const html=files['index.html'];
  const found=[lock.version,lock.packages?.['']?.version,
    html.match(/brand-ver">v([^<]+)</)?.[1],
    html.match(/landing-footer">v([^\s<]+)/)?.[1],
    files['README.md'].match(/badge\/version-([^-]+)-blue/)?.[1]];
  if(found.some(v=>v!==version))throw Error('Version mismatch between package, lockfile, app or README. Run npm run build:web and check the staged files.');
}

function runtimeSettings(pkg){
  const {main,build,dependencies,optionalDependencies,engines}=pkg;
  return JSON.stringify({main,build,dependencies,optionalDependencies,engines});
}

function checkVersion(paths,before,after,message=''){
  const previous=JSON.parse(before['package.json']),current=JSON.parse(after['package.json']);
  const changed=paths.some(path=>shipped.test(path))||runtimeSettings(previous)!==runtimeSettings(current);
  if(!changed&&previous.version===current.version)return;
  const from=parts(previous.version),to=parts(current.version);
  const first=from.findIndex((v,index)=>v!==to[index]);
  const bump=requiredBump(message);
  if(first<0||first>bump||to[first]<from[first]){
    throw Error('App version must advance from '+previous.version+'. Run npm run version:bump -- '+bumpNames[bump]+' --production, then stage the version files.');
  }
  checkMirrors(current.version,after);
}

// A version bump updates two text fields and the build refreshes bundle hashes.
function withoutVersion(path,source){
  if(path==='package.json'){
    const pkg=JSON.parse(source);
    delete pkg.version;
    return JSON.stringify(pkg);
  }
  return source.replace(/(brand-ver">v|landing-footer">v)\d+\.\d+\.\d+/g,'$1')
    .replace(/(dist\/(?:app\.bundle|core\.bundle|app-core)\.js\?v=)[a-f0-9]+/g,'$1');
}

function semanticChanges(changes){
  return changes.filter(({path,before,after})=>{
    if(!['package.json','index.html'].includes(path)||!before||!after)return true;
    return withoutVersion(path,before)!==withoutVersion(path,after);
  });
}

module.exports={checkVersion,semanticChanges};
