const {validateStaged,validateRange}=require('./required-tests.cjs');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');

function git(args,env=process.env){
  return execFileSync('git',args,{env,encoding:'utf8'}).trim();
}

function getPushTrees(input,resolve,check=()=>{}){
  const trees=new Set();
  for(const line of input.split(/\r?\n/).filter(Boolean)){
    const [,oid,,base]=line.split(' ');
    if(!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid))throw Error('Invalid Git push input');
    if(/^0+$/.test(oid))continue;
    check(base,oid);
    trees.add(resolve(oid));
  }
  return trees;
}

function getChecks(stage,platform){
  if(stage==='commit')return ['build:web','test:unit'];
  const collector=platform==='win32'?'powershell':'bash';
  return ['test:all',`test:collector:${collector}`,'test:mutation'];
}

function checkout(dir,tree){
  const env={...process.env};
  if(tree){
    env.GIT_INDEX_FILE=path.join(dir,'index');
    git(['read-tree',tree],env);
  }
  const cwd=path.join(dir,'project');
  fs.mkdirSync(cwd);
  const prefix=cwd.split(path.sep).join('/')+'/';
  git(['checkout-index','--all','--ignore-skip-worktree-bits','--prefix='+prefix],env);
  return cwd;
}

function prepareTests(cwd){
  const env={...process.env};
  for(const key of git(['rev-parse','--local-env-vars']).split(/\r?\n/))delete env[key];
  // The authored-copy test enumerates files via git ls-files, including tracked ignores.
  execFileSync('git',['init','--quiet','--template='],{cwd,env});
  execFileSync('git',['add','--intent-to-add','--force','--','.'],{cwd,env});
  fs.symlinkSync(fs.realpathSync('node_modules'),path.join(cwd,'node_modules'),'junction');
  if(process.platform==='linux')env.CI='1';
  return env;
}

function runChecks(cwd,stage){
  const env=prepareTests(cwd);
  for(const check of getChecks(stage,process.platform)){
    console.log(`[QA] ${check}`);
    const options={cwd,env,stdio:['ignore','inherit','inherit']};
    if(check==='test:collector:powershell'){
      execFileSync(process.execPath,['--test','tests/collector/powershell.test.cjs'],options);
    }else{
      execFileSync('npm',['run',check],{...options,shell:process.platform==='win32'});
    }
  }
  if(stage==='push')runParallels(cwd,env);
}

function runParallels(cwd,env){
  const enabled=git(['config','--local','--type=bool','--default=false','--get','mapper.parallelsPrePush']);
  if(enabled==='true'){
    const vm=git(['config','--local','--get','mapper.parallelsVm']);
    env.MAPPER_PARALLELS_START=git(['config','--local','--type=bool','--default=false','--get','mapper.parallelsAutoStart']);
    execFileSync(process.execPath,['tests/parallels/run.cjs',vm],{cwd,env,stdio:'inherit'});
  }
}

function verify(stage,tree){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mapper-qa-'));
  console.log(`[QA] Testing ${tree||'staged files'}`);
  try{
    runChecks(checkout(dir,tree),stage);
  }catch(error){
    console.error(`[QA] ${stage} blocked. Inspect the temporary copy in ${dir}`);
    throw error;
  }
  fs.rmSync(dir,{recursive:true,force:true});
  console.log(`[QA] ${stage} checks passed`);
}

function checkReleaseTags(input,verifyTag){
  for(const line of input.split(/\r?\n/).filter(Boolean)){
    const [,id,target]=line.split(' ');
    if(target?.startsWith('refs/tags/v')&&!/^0+$/.test(id))verifyTag(id,target.slice(10));
  }
}

function requireCandidate(id,tag){
  const {verify,validateFolder}=require('../tests/rc/cli.cjs');
  const pointer=path.join(git(['rev-parse','--absolute-git-dir']),'mapper-dev-qa','last.json');
  if(!fs.existsSync(pointer))throw Error('Release tag blocked. Qualify the encrypted archive on Windows 11 Dev first.');
  const {base}=JSON.parse(fs.readFileSync(pointer,'utf8'));
  validateFolder(base);
  git(['diff','--quiet',id+'^{tree}','--']);
  const files=verify(base);
  if(tag!=='v'+files.version)throw Error('Tag differs from the qualified version');
}

function main(stage){
  if(stage==='commit'){
    execFileSync('git',['diff','--cached','--check'],{stdio:'inherit'});
    validateStaged();
    return verify(stage);
  }
  if(stage!=='push')throw Error('Expected commit or push');
  const input=fs.readFileSync(0,'utf8');
  const trees=getPushTrees(input,oid=>git(['rev-parse','--verify',oid+'^{tree}']),validateRange);
  checkReleaseTags(input,requireCandidate);
  for(const tree of trees)verify(stage,tree);
}

if(require.main===module){
  try{main(process.argv[2]);}
  catch(error){console.error(error.message);process.exitCode=1;}
}

module.exports={getPushTrees,getChecks,checkReleaseTags};
