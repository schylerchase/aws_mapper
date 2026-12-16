const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {execFileSync,spawnSync}=require('node:child_process');
const {setTimeout:sleep}=require('node:timers/promises');
const {prepare}=require('./package.cjs');

function getState(vm,list){
  if(!/^\{[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\}$/i.test(vm))throw Error('Expected a braced Dev VM UUID');
  const matches=list.split(/\r?\n/).map(line=>line.trim().split(/\s+/))
    .filter(row=>row[0].toLowerCase()===vm.toLowerCase());
  const row=matches[0];
  if(matches.length!==1||row.slice(1,-1).join(' ')!=='Windows 11 Dev')throw Error('Expected the pinned Windows 11 Dev VM');
  if(!['stopped','running'].includes(row.at(-1)))throw Error('Unexpected Dev VM power state');
  return row.at(-1);
}

function state(vm){
  return getState(vm,execFileSync('prlctl',['list','-a','-o','uuid,name,status'],{encoding:'utf8',timeout:20000}));
}

function checkResult(result,marker){
  if(result.error)throw result.error;
  const output=result.stdout||'';
  if(result.status!==0||!output.split(/\r?\n/).includes(marker)){
    throw Error('Windows command did not complete successfully.\n'+(result.stderr||'')+output.slice(-4000));
  }
  return output;
}

function guest(vm,cmd,input='ignore',timeout=60000){
  const marker='MAPPER_OK_'+randomUUID();
  const script="$ErrorActionPreference='Stop'\ntry {\n"+cmd+"\nWrite-Output '"+marker+"'\n} catch { Write-Output $_.Exception.Message; exit 1 }";
  const args=['exec',vm,'--current-user','powershell.exe','-NoProfile','-NonInteractive','-Command',script];
  const result=spawnSync('prlctl',args,{stdio:[input,'pipe','pipe'],encoding:'utf8',timeout,maxBuffer:16*1024*1024});
  return checkResult(result,marker).replace(marker,'').trim();
}

const receive=`
New-Item -ItemType Directory -Path $d | Out-Null
[IO.File]::WriteAllText((Join-Path $d 'owner'),$runId)
$stream=[Console]::OpenStandardInput()
$file=[IO.File]::Create((Join-Path $d 'qa.tar'))
$buffer=New-Object byte[] 65536
try {
  while($left -gt 0){
    $n=$stream.Read($buffer,0,[Math]::Min($left,$buffer.Length))
    if(!$n){throw 'Incomplete transfer'}
    $file.Write($buffer,0,$n)
    $left-=$n
  }
} finally {$file.Dispose()}
`;

const cleanup=`
if(Test-Path -LiteralPath $d){
  if((Get-Content -LiteralPath (Join-Path $d 'owner') -Raw) -ne $runId){throw 'Unrecognized QA folder'}
  # Chrome can retain its executable briefly after reporting completion.
  $browser=Join-Path $d 'browsers'
  for($n=0;$n -lt 10 -and (Test-Path -LiteralPath $browser);$n++){
    try {Remove-Item -LiteralPath $browser -Recurse -Force}
    catch {
      if($n -eq 9){throw}
      Start-Sleep -Seconds 2
    }
  }
  foreach($item in Get-ChildItem -LiteralPath $d -Force | Where-Object Name -ne 'owner'){
    for($n=0;$n -lt 10 -and (Test-Path -LiteralPath $item.FullName);$n++){
      try {Remove-Item -LiteralPath $item.FullName -Recurse -Force}
      catch {
        if($n -eq 9){throw}
        Start-Sleep -Seconds 2
      }
    }
  }
  Remove-Item -LiteralPath $d -Recurse -Force
  if(Test-Path -LiteralPath $d){throw 'Guest cleanup incomplete'}
}
`;

function guestCommands(base,bundle){
  const script=fs.readFileSync(path.join(__dirname,'guest.ps1'),'utf8');
  const [common,...parts]=script.split(/^# Stage: (\w+)\r?\n/m);
  const commands={};
  const header=base+`$transferHash='${bundle.hash}'
$childHash='${bundle.child}'
$asarHash='${bundle.asar}'
$env:PORTABLE_SHA256='${bundle.exe}'
$env:PORTABLE_VERSION='${bundle.version}'
$env:MAPPER_RELEASE='${bundle.rc?'yes':'no'}'
`;
  for(let i=0;i<parts.length;i+=2)commands[parts[i]]=header+common+parts[i+1];
  return commands;
}

function cleanupBundle(vm,command,execute){
  try{
    execute(vm,command,'ignore',120000);
  }catch(error){
    // Only cleanup is idempotent. Never repeat a launch or accept an unconfirmed exit.
    if(!/PrlJob_Get(?:Result|RetCode): Invalid argument/.test(error.message))throw error;
    console.warn('[Windows Dev] Parallels lost the cleanup result. Retrying the same guarded cleanup once.');
    execute(vm,command,'ignore',120000);
  }
}

function runStage(vm,base,command,stage,timeout,execute){
  const token=randomUUID();
  const marker='STAGE_OK_'+token;
  const file="$log=Join-Path $d 'stage-"+token+".log'\n";
  const capture=base+file+"& {\n"+command.slice(base.length)+"\nWrite-Output '"+marker+"'\n} | Tee-Object -FilePath $log";
  try{
    const result=execute(vm,capture,'ignore',timeout);
    return result?.replace(marker,'').trim();
  }catch(error){
    if(!/PrlJob_Get(?:Result|RetCode): Invalid argument/.test(error.message))throw error;
    const recovery=base+file+`if((Get-Content -LiteralPath (Join-Path $d 'owner') -Raw) -ne $runId){throw 'Unrecognized QA folder'}
Get-Content -LiteralPath $log`;
    const lines=execute(vm,recovery,'ignore',30000).trimEnd().split(/\r?\n/);
    if(lines.at(-1)!==marker)throw Error('Missing Windows stage completion for '+stage);
    console.log('[Windows Dev] Recovered completed '+stage+' output after a lost connection.');
    return lines.slice(0,-1).join('\n');
  }
}

function testBundle(vm,bundle,execute=guest){
  const runId=randomUUID();
  const base=`$runId='${runId}'\n$d=Join-Path $env:TEMP 'MapperQA-${runId}'\n`;
  const commands=guestCommands(base,bundle);
  const output={};
  console.log('[Windows Dev] Transferring to MapperQA-'+runId);
  const fd=fs.openSync(bundle.file,'r');
  let failure;
  try{
    execute(vm,base+'$left='+bundle.size+'\n'+receive,fd,600000);
    const stages=['Setup','Portable','Desktop','Reports'];
    if(bundle.rc){
      stages.splice(1,0,'Native');
      stages.splice(4,0,'Collector');
    }
    for(const stage of stages){
      if(!commands[stage])throw Error('Missing stage '+stage);
      console.log('[Windows Dev]',stage);
      const timeout=bundle.rc&&stage==='Reports'?7200000:stage==='Setup'||stage==='Desktop'?600000:1800000;
      output[stage]=runStage(vm,base,commands[stage],stage,timeout,execute);
      console.log(output[stage]);
    }
  }catch(error){
    failure=error;
  }finally{
    fs.closeSync(fd);
    try{cleanupBundle(vm,base+cleanup,execute);}
    catch(error){throw Error([failure?.message,'Guest cleanup failed: '+error.message].filter(Boolean).join('\n'));}
  }
  if(failure)throw failure;
  return output;
}

const idleCheck=`
$visible=@(Get-Process | Where-Object {$_.MainWindowHandle -and $_.MainWindowTitle})
if(!$visible.Count -and (Get-Command quser.exe -ErrorAction SilentlyContinue)){
  $sessions=@(quser.exe)
  if(!$LASTEXITCODE -and $sessions.Count -eq 2 -and $sessions[1] -match '\\sActive\\s+([0-9]+)\\s' -and [int]$Matches[1] -ge 5){
    Write-Output 'idle'
  }
}
`;

async function waitForDesktop(vm){
  const end=Date.now()+120000;
  while(true){
    try{
      guest(vm,"if(!(Get-Process explorer -ErrorAction SilentlyContinue)){throw 'Sign in to Windows 11 Dev'}",'ignore',12000);
      return;
    }catch(error){
      if(Date.now()>=end)throw error;
      await sleep(4000);
    }
  }
}

async function runSession(vm,autoStart,bundle){
  const started=state(vm)==='stopped';
  if(started&&!autoStart)throw Error('Start Windows 11 Dev and sign in first');
  if(started)execFileSync('prlctl',['start',vm],{timeout:120000});
  try{
    await waitForDesktop(vm);
    return testBundle(vm,bundle);
  }catch(error){
    console.error('[Windows Dev] Session failed:',error.message);
    throw error;
  }finally{
    if(started&&state(vm)==='running'){
      if(guest(vm,idleCheck)==='idle')execFileSync('prlctl',['stop',vm,'--noforce'],{timeout:120000});
      else console.log('[Windows Dev] Idle session unconfirmed. Leaving VM running.');
    }
  }
}

async function main(pin){
  if(process.platform!=='darwin')throw Error('Parallels QA requires a Mac');
  const config=args=>execFileSync('git',['config','--local',...args],{encoding:'utf8'}).trim();
  const vm=pin||config(['--default=unset','--get','mapper.parallelsVm']);
  const autoStart=pin ? process.env.MAPPER_PARALLELS_START==='true' :
    config(['--type=bool','--default=false','--get','mapper.parallelsAutoStart'])==='true';
  if(state(vm)==='stopped'&&!autoStart)throw Error('Start Windows 11 Dev and sign in first');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mapper-win-'));
  try{
    const bundle=prepare(dir);
    const lock=path.join(os.tmpdir(),'mapper-parallels-'+vm.toLowerCase());
    fs.mkdirSync(lock);
    try{await runSession(vm,autoStart,bundle);}
    finally{fs.rmdirSync(lock);}
    console.log('[Windows Dev] Passed under emulation. Native x64 release checks still required.',bundle.exe);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}

if(require.main===module)main(process.argv[2]).catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={getState,checkResult,testBundle,runSession};
