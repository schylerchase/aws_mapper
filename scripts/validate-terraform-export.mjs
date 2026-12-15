import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile,realpath,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {generateDemoContexts} from '../src/modules/demo-data.js';
import {buildRlCtxFromData} from '../src/modules/multi-account.js';
import {generateTerraform} from '../src/exports/exports-iac.js';

const tmp=await realpath(os.tmpdir()), root=await mkdtemp(path.join(tmp,'aws-mapper-terraform-'));
const home=path.join(root,'home'), cli=path.join(root,'terraformrc');
const userCache=process.platform==='win32'?(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local')):
  (process.env.XDG_CACHE_HOME||path.join(os.homedir(),'.cache'));
const cache=path.join(userCache,'aws-network-mapper','terraform','providers');
const mirror=process.env.AWS_MAPPER_TF_PROVIDER_MIRROR;
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>
  /^(?:Path|PathExt|SystemRoot|SystemDrive|ComSpec|TEMP|TMP|https?_proxy|no_proxy|SSL_CERT_FILE|SSL_CERT_DIR)$/i.test(k)));
Object.assign(env,{HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,TF_CLI_CONFIG_FILE:cli,TF_IN_AUTOMATION:'1',
  CHECKPOINT_DISABLE:'1',AWS_EC2_METADATA_DISABLED:'true',AWS_CONFIG_FILE:path.join(home,'config'),
  AWS_SHARED_CREDENTIALS_FILE:path.join(home,'credentials')});

function terraform(args,cwd){
  const result=spawnSync('terraform',args,{cwd,env,encoding:'utf8',windowsHide:true,timeout:240000,maxBuffer:64*1024*1024});
  if(result.error)throw Error('Terraform '+args[0]+': '+result.error.message);
  return {status:result.status,out:result.stdout,err:result.stderr};
}

async function configureSource(){
  if(mirror){
    const mirrorPath=JSON.stringify(path.resolve(mirror).replaceAll('\\','/'));
    await writeFile(cli,'provider_installation {\n  filesystem_mirror {\n    path = '+mirrorPath+'\n    include = ["registry.terraform.io/hashicorp/aws"]\n  }\n}\n');
    delete env.TF_PLUGIN_CACHE_DIR;
  }else{
    await writeFile(cli,'disable_checkpoint = true\n');
    await mkdir(cache,{recursive:true,mode:0o700});
    env.TF_PLUGIN_CACHE_DIR=cache;
  }
}

function validate(dir){
  const result=terraform(['validate','-json'],dir);
  let report;
  try{report=JSON.parse(result.out)}catch{throw Error('Terraform validate returned '+result.status+': '+result.err.slice(-1000))}
  if(result.status!==0||!report.valid){
    const unique=new Map();
    for(const d of report.diagnostics.filter(d=>d.severity==='error')){
      const key=d.summary+' / '+d.detail;
      if(!unique.has(key))unique.set(key,(d.address||d.range?.filename||'config')+': '+key);
    }
    throw Error(report.error_count+' errors\n'+[...unique.values()].slice(0,12).join('\n'));
  }
  return report.warning_count;
}

async function check(ctx,format,modular,lock){
  const name=format+'-'+(modular?'module':'flat'),dir=path.join(root,name);
  await mkdir(dir);
  const result=generateTerraform(ctx,{format,modular,mode:'import',includeVars:true});
  assert.ok(result.stats.total>0,'expected a populated synthetic project');
  for(const [filename,contents] of Object.entries(result.files)){
    const file=path.resolve(dir,filename);
    assert.ok(file.startsWith(dir+path.sep),'exported path must stay in project');
    await mkdir(path.dirname(file),{recursive:true});await writeFile(file,contents);
  }
  if(lock)await writeFile(path.join(dir,'.terraform.lock.hcl'),lock);
  const init=terraform(['init','-backend=false','-input=false','-no-color',...(lock?['-lockfile=readonly']:[])],dir);
  if(init.status!==0)throw Error('Terraform init failed for '+name+'\n'+init.err.trim());
  const updatedLock=await readFile(path.join(dir,'.terraform.lock.hcl'),'utf8');
  try{
    const warnings=validate(dir);
    console.log(name+': '+result.stats.total+' resources; terraform validate passed ('+warnings+' warnings)');
  }catch(e){console.error(name+': '+e.message);process.exitCode=1;}
  return updatedLock;
}

try{
  await mkdir(home);await writeFile(env.AWS_CONFIG_FILE,'');await writeFile(env.AWS_SHARED_CREDENTIALS_FILE,'');
  await configureSource();
  const cliVersion=terraform(['version','-json'],root);
  if(cliVersion.status!==0)throw Error(cliVersion.err);
  console.log('Terraform '+JSON.parse(cliVersion.out).terraform_version);
  const source=generateDemoContexts()[0];
  const ctx=buildRlCtxFromData(source.textareas,source.accountId,source.folderRegion);
  assert.ok(ctx?.sgs?.length &&ctx?.nacls?.length &&ctx?.rts?.length,'generated test scope is incomplete');
  let lock='';
  for(const format of ['hcl','json'])for(const modular of [false,true]){
    lock=await check(ctx,format,modular,lock);
  }
  console.log('AWS provider '+(lock.match(/version\s*=\s*"([^"]+)"/)?.[1]||'unknown'));
}finally{
  const target=await realpath(root);
  assert.equal(path.dirname(target),tmp);assert.ok(path.basename(target).startsWith('aws-mapper-terraform-'));
  await rm(target,{recursive:true,force:true,maxRetries:5});
}

