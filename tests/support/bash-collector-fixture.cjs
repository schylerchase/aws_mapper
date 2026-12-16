const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
const {prepareResponses}=require('./mock-collector-cli.cjs');
const win=process.platform==='win32', root=path.resolve(__dirname,'../..');
const quote=value=>"'"+value.replaceAll("'","'\\''")+"'";

function gitBash(){
  if(!win)return '/bin/bash';
  const candidates=[process.env.AWS_MAPPER_TEST_BASH,path.join(process.env.ProgramFiles||'C:/Program Files','Git','bin','bash.exe')].filter(Boolean);
  const bash=candidates.find(file=>require('node:fs').existsSync(file));
  if(!bash)throw Error('Install Git Bash or set AWS_MAPPER_TEST_BASH to its executable.');
  return bash;
}

function pythonExecutable(){
  if(!win)return 'python3';
  const where=path.join(process.env.SystemRoot,'System32','where.exe');
  const candidates=(spawnSync(where,['python.exe'],{encoding:'utf8',windowsHide:true}).stdout||'').trim().split(/\r?\n/);
  const exe=candidates.find(p=>p&&!p.includes('WindowsApps')&&spawnSync(p,['-c','import json'],{windowsHide:true}).status===0);
  if(!exe)throw Error('Python 3 is required by the standalone Bash collector.');
  return exe;
}

async function fixture(t){
  const temp=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(temp,'aws-mapper-bash-contract-'));
  t.after(async()=>{
    const resolved=await fs.realpath(dir);assert.equal(path.dirname(resolved),temp);
    assert.ok(path.basename(resolved).startsWith('aws-mapper-bash-contract-'));
    await fs.rm(resolved,{recursive:true,force:true,maxRetries:5});
  });
  const bin=path.join(dir,'bin'),home=path.join(dir,'home'),script=path.join(dir,'export-aws-data.sh');
  await Promise.all([fs.mkdir(bin),fs.mkdir(home),fs.copyFile(path.join(root,'scripts','export-aws-data.sh'),script)]);
  const shellPath=s=>s.replaceAll('\\','/');
  const stub=path.join(__dirname,'mock-collector-cli.cjs');
  await fs.writeFile(path.join(bin,'aws'),'#!/bin/sh\nexec '+quote(shellPath(process.execPath))+' '+quote(shellPath(stub))+' "$@"\n',{mode:0o700});
  if(win)await fs.writeFile(path.join(bin,'python3'),'#!/bin/sh\nexec '+quote(shellPath(pythonExecutable()))+' "$@"\n',{mode:0o700});
  const bash=gitBash();
  const tools=win?[path.dirname(bash),path.resolve(path.dirname(bash),'../usr/bin'),
    path.join(process.env.SystemRoot,'System32')]:['/usr/bin','/bin','/usr/local/bin'];
  const log=path.join(dir,'calls.ndjson'),responses=await prepareResponses(dir);
  const env={PATH:[bin,...tools].join(path.delimiter),HOME:home,USERPROFILE:home,TMPDIR:dir,TEMP:dir,TMP:dir,
    AWS_CONFIG_FILE:path.join(home,'empty-config'),AWS_SHARED_CREDENTIALS_FILE:path.join(home,'empty-creds'),AWS_ENDPOINT_URL:'http://127.0.0.1:9',
    AWS_EC2_METADATA_DISABLED:'true',AWS_PAGER:'',AWS_MAPPER_STUB_LOG:log,AWS_MAPPER_STUB_FIXTURES:responses};
  if(win){
    Object.assign(env,{SystemRoot:process.env.SystemRoot,ComSpec:process.env.ComSpec},
      await require('./collector-windows-shim.cjs').installWindowsShim(dir,bin,stub));
  }
  const lookup=spawnSync(bash,['--noprofile','--norc','-c','[[ "$(command -v aws)" -ef ./bin/aws ]]'],{cwd:dir,env,encoding:'utf8',windowsHide:true});
  assert.equal(lookup.status,0,'isolated shell must resolve the synthetic AWS executable: '+lookup.stderr);
  return {dir,log,run:(args,mode)=>spawnSync(bash,['--noprofile','--norc','./export-aws-data.sh',...args],{
    cwd:dir,env:{...env,AWS_MAPPER_STUB_MODE:mode},encoding:'utf8',windowsHide:true,timeout:240000,maxBuffer:8*1024*1024})};
}
module.exports={fixture};

