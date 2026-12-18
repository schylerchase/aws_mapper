const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {extractFile}=require('@electron/asar');
const archive=require('./archive.cjs');
const permissions=require('./permissions.cjs');
const proof=require('./proof.cjs');
const {version}=require('../../package.json');
const write=(file,data)=>fs.writeFileSync(file,data,{flag:'wx'});
const evidence=file=>path.join(process.env.MAPPER_EVIDENCE,file);

class StageFailure extends Error {}

function requiredStages(stages,checkIdentity){
  const results={},errors=[];
  for(const [name,execute] of Object.entries(stages)){
    checkIdentity();
    try{results[name]=execute();}
    catch(error){
      if(!(error instanceof StageFailure))throw error;
      errors.push(error);
      console.error('[NASA]',error.message);
    }
  }
  checkIdentity();
  if(errors.length)throw new AggregateError(errors,errors.map(e=>e.message).join('\n'));
  return results;
}

function stageCommand(name,program,args,env){
  if(!env.EXE && name!=='browser')return [program,args];
  return ['pwsh.exe',['-NoProfile','-NonInteractive','-File',
    path.join(__dirname,'stage-job.ps1'),JSON.stringify([program,...args])]];
}

function run(name,args,env={},program=process.execPath){
  [program,args]=stageCommand(name,program,args,env);
  const start=Date.now();
  console.log('[NASA] Starting',name);
  const fd=fs.openSync(evidence(name+'.log'),'wx');
  let result;
  try{
    result=spawnSync(program,args,{env:{...process.env,...env},stdio:['ignore',fd,fd],timeout:3600000});
  }finally{fs.closeSync(fd);}
  const seconds=(Date.now()-start)/1000;
  if((result.error||result.status!==0)&&['exe-ui','replay'].includes(name)){
    const inputs={commit:process.env.MAPPER_COMMIT,archive:env.MAPPER_ARCHIVE,exe:env.PORTABLE_SHA256};
    write(evidence('blocked.json'),JSON.stringify(inputs));
  }
  fs.appendFileSync(evidence('timing.jsonl'),JSON.stringify({name,seconds,status:result.status})+'\n');
  if(result.error)throw result.error;
  if(result.status===1&&['browser','exe-ui'].includes(name))throw new StageFailure(name+' failed. See '+evidence(name+'.log'));
  assert.equal(result.status,0,name+' failed. See '+evidence(name+'.log'));
  console.log('[NASA] Passed',name,seconds,'seconds');
  return fs.readFileSync(evidence(name+'.log'),'utf8');
}

function capture(text,pattern){
  const matches=[...text.matchAll(pattern)];
  assert.equal(matches.length,1,'Missing or duplicated result '+pattern);
  return matches[0][1];
}

function passed(text){
  for(const key of ['skipped','fail','cancelled','todo']){
    assert.equal(capture(text,new RegExp('^# '+key+' (\\d+)\\s*$','gm')),'0');
  }
  return Number(capture(text,/^# pass (\d+)\s*$/gm));
}

function suite(name,file,env){
  return run(name,['--test','--test-reporter=tap',file],env);
}

function desktopPassed(desktop){
  assert.match(desktop,/^[ \t]*ok \d+ - portable Tools menu explains replacement without checking for updates\s*$/m);
  return passed(desktop);
}

function mutationResults(report){
  const module='src/modules/recovery-estimates.js';
  const entries=Object.entries(report.files);
  assert.equal(entries.length,1);
  assert.equal(entries[0][0].replaceAll('\\','/'),module);
  const counts={total:0,killed:0,survived:0,timeout:0,noCoverage:0};
  const labels={Killed:'killed',Survived:'survived',Timeout:'timeout',NoCoverage:'noCoverage'};
  for(const {status} of entries[0][1].mutants){
    assert.ok(Object.hasOwn(labels,status),'Unverified mutation outcome '+status);
    counts[labels[status]]++;
    counts.total++;
  }
  proof.validateMutation(counts);
  return counts;
}

function sourceChecks(){
  run('chromium',[require.resolve('@playwright/test/cli'),'install','chromium','--only-shell']);
  const unit=passed(suite('unit','tests/unit/*.test.mjs'));
  const bash=passed(suite('bash','tests/collector/bash.test.cjs'));
  const kit=passed(suite('powershell','tests/collector/powershell.test.cjs'));
  run('terraform',['scripts/validate-terraform-export.mjs'],{LOCALAPPDATA:os.tmpdir()});
  run('mutation',['-NoProfile','-NonInteractive','-Command','npm.cmd run test:mutation; exit $LASTEXITCODE'],{},'pwsh.exe');
  const mutation=mutationResults(JSON.parse(fs.readFileSync('test-results/mutation/results.json','utf8')));
  console.log('[NASA] Mutation outcomes',JSON.stringify(mutation));
  return {unit,bash,kit,terraform:true,mutation};
}

function browserChecks(){
  const report=JSON.parse(capture(run('browser',['tests/rc/full-ui.cjs']),/^RC_BROWSER (.+)$/gm));
  fs.copyFileSync('browser-progress.log',evidence('browser-progress.log'));
  return {coverage:report.summary,browser:report.summary.total,
    workers:report.workers,discovered:report.discovered,manifest:report.manifest};
}

function desktopChecks(env){
  run('wait-native',['-NoProfile','-NonInteractive','-File','tests/rc/idle.ps1'],{},'powershell.exe');
  const native=JSON.parse(capture(run('native',['tests/rc/native.cjs'],env),/^RC_NATIVE (.+)$/gm));
  const portable=run('portable',['-NoProfile','-NonInteractive','-File','tests/rc/desktop.ps1'],
    {...env,PORTABLE_PROFILE:path.resolve('portable-profile')},'powershell.exe');
  assert.match(portable,/Verified responsive window and extracted application/);
  assert.match(portable,/Portable startup stayed clear/);
  assert.match(portable,/Portable relaunch, synthetic reports and clean exit passed/);
  const desktop=suite('desktop','tests/electron/packaged.test.cjs',
    {...env,AWS_MAPPER_ELECTRON_EXE:path.resolve('payload','AWS Network Mapper.exe')});
  const scan=suite('scan','tests/electron/collector.test.cjs',
    {...env,PORTABLE_PROFILE:path.resolve('scan-profile'),MAPPER_RC_SCAN:'1'});
  assert.match(scan,/^ok \d+ - Windows desktop scan collects a synthetic VPC/m);
  assert.equal(capture(scan,/^# Verified collector launcher ([a-f0-9]{64})\s*$/gm),env.PORTABLE_SHA256);
  return {native,desktop:desktopPassed(desktop),collector:passed(scan)};
}

function runReplay(history,env){
  const folder=evidence('replay');
  fs.mkdirSync(folder);
  write(path.join(folder,'history.json'),JSON.stringify(history));
  run('wait-replay',['-NoProfile','-NonInteractive','-File','tests/rc/idle.ps1'],{},'powershell.exe');
  const output=run('replay',['tests/rc/replay.cjs'],{...env,MAPPER_EVIDENCE:folder});
  const summary=JSON.parse(capture(output,/^RC_REPLAY (.+)$/gm));
  assert.equal(summary.workers,Number(process.env.MAPPER_WORKERS));
  assert.ok(summary.total>=3*summary.workers);
  return summary;
}

function candidateEnv({dir,files}){
  return {EXE:path.join(dir,archive.name),MAPPER_ARCHIVE:files.archive,PORTABLE_SHA256:files.exe,PORTABLE_VERSION:version,
    PORTABLE_PROFILE:path.resolve('release-profile'),MAPPER_CHILD:files.child,MAPPER_ASAR:files.asar};
}

function runChecks({dir,files}){
  const env=candidateEnv({dir,files});
  const checkIdentity=()=>assert.equal(archive.digest(env.EXE),files.exe);
  const history=require('./replay.cjs').previous(process.env.MAPPER_EVIDENCE,files);
  checkIdentity();
  const recovery=history.failed.length?runReplay(history,env):null;
  checkIdentity();
  const source=sourceChecks();
  const {browser,exeUI,desktop}=requiredStages({
    // Exercise real Windows focus before starting hundreds of parallel windows.
    desktop:()=>desktopChecks(env),
    browser:browserChecks,
    exeUI:()=>{
      run('wait-exe-ui',['-NoProfile','-NonInteractive','-File','tests/rc/idle.ps1'],{},'powershell.exe');
      const result=run('exe-ui',['tests/rc/exe-ui.cjs'],env);
      fs.copyFileSync('exe-progress.log',evidence('exe-progress.log'));
      return JSON.parse(capture(result,/^RC_EXE_UI (.+)$/gm));
    }
  },checkIdentity);
  assert.equal(exeUI.manifest,browser.manifest);
  return {host:'NASA',platform:'win32-x64',run:crypto.randomBytes(16).toString('hex'),recovery,...source,...browser,exeUI,...desktop};
}

function packageInputs(source){
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'inputs-'));
  const exe=path.join(work,archive.name);
  if(!source){
    run('build',['node_modules/electron-builder/cli.js','--win','portable','--x64','--publish','never',
      '--config.directories.output=out/portable','--config.win.signExecutable=false']);
    source=path.join('out','portable',archive.name);
  }
  assert.ok(fs.lstatSync(source).isFile());
  fs.copyFileSync(source,exe);
  const asar=path.join(work,'app.asar');
  const extract=archive.portableFiles(exe);
  extract('resources/app.asar',asar);
  const kit=path.join(work,archive.kit);
  write(kit,extractFile(asar,path.join('dist',archive.kit)));
  return {exe,kit};
}

function seal(base,source){
  const {exe,kit}=packageInputs(source);
  fs.mkdirSync(base);
  const priv=path.join(base,'Private');
  fs.mkdirSync(priv);
  permissions.check(priv,true);
  fs.mkdirSync(path.join(base,'Send'));
  const secret=crypto.randomBytes(24).toString('base64url')+'\n';
  write(path.join(priv,'password.txt'),secret);
  archive.zip(['a','-t7z','-mx=0','-mhe=on','-p',archive.location(base),exe,kit],secret+secret);
  const tests=['l','-slt','-ba',archive.location(base)];
  assert.throws(()=>archive.zip(tests,'\n'),/7-Zip/);
  assert.throws(()=>archive.zip(tests,'incorrect\n'),/7-Zip/);
  return {exe:archive.digest(exe),kit:archive.digest(kit)};
}

async function inspect(base,name){
  for(const dir of [base,path.join(base,'Send'),path.join(base,'Private')])assert.ok(fs.lstatSync(dir).isDirectory());
  assert.deepEqual(fs.readdirSync(path.join(base,'Send')),[path.basename(base)+'.7z']);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),name+'-'));
  const files=await archive.inspect(dir,archive.open(base,dir));
  return {dir,files};
}

async function recheck(base,expected,read=inspect,test=runChecks){
  assert.match(expected,/^[a-f0-9]{64}$/);
  const before=await read(base,'before');
  assert.equal(before.files.archive,expected);
  try{return await test(before);}
  finally{
    const after=await read(base,'after');
    assert.deepEqual(after.files,before.files,'Candidate changed during QA');
  }
}

async function compareShutdown(base){
  const inputs=seal(base);
  const expected=archive.digest(archive.location(base));
  const {compare}=require('./shutdown-comparison.cjs');
  const summary=await recheck(base,expected,inspect,candidate=>{
    const {files}=candidate;
    assert.deepEqual({exe:files.exe,kit:files.kit},inputs);
    return compare(base,candidateEnv(candidate),run);
  });
  write(evidence('shutdown-comparison.json'),JSON.stringify(summary,null,2));
  console.log('UNSIGNED_SHUTDOWN_COMPARISON '+JSON.stringify(summary));
}

async function main([mode,base,source]){
  assert.ok(process.platform==='win32'&&process.arch==='x64','Use NASA on Windows x64');
  assert.equal(process.env.MAPPER_COMMIT,proof.revision().commit);
  assert.ok(['create','qualify','verify','test-only','compare-shutdown'].includes(mode)&&path.isAbsolute(base));
  const keys=permissions.keys(); // Check the protected directory and NASA machine identity.
  if(mode==='compare-shutdown'){
    assert.equal(source,undefined);
    await compareShutdown(base);
    return;
  }
  if(mode==='test-only'){
    const results=await recheck(base,source);
    console.log('UNSIGNED_TEST_RESULTS '+JSON.stringify(results));
    return;
  }
  const pub=proof.publicKey(fs.readFileSync(path.join(keys,'verification.pub'),'utf8'));
  const inputs=mode==='create'?seal(base,source):null;
  const file=path.join(base,'Private','NASA.json');
  const before=await inspect(base,'before');
  if(mode==='verify'){
    const record=JSON.parse(fs.readFileSync(file,'utf8'));
    proof.verify(record,before.files,pub);
    console.log('Verified signed NASA candidate',before.files.exe);
    return;
  }
  if(inputs)assert.deepEqual({exe:before.files.exe,kit:before.files.kit},inputs);
  if(fs.existsSync(file))fs.renameSync(file,file+'.previous-'+crypto.randomUUID());
  const results=runChecks(before);
  const after=await inspect(base,'after');
  assert.deepEqual(after.files,before.files,'Candidate changed during QA');
  const key=crypto.createPrivateKey(fs.readFileSync(path.join(keys,'signing.pem')));
  const signed=proof.sign(after.files,results,key);
  proof.verify(signed,after.files,pub);
  write(evidence('NASA.pending.json'),JSON.stringify(signed)+'\n');
  console.log('NASA tested archived EXE',after.files.exe);
}

if(require.main===module){
  main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports={passed,capture,desktopPassed,mutationResults,StageFailure,requiredStages,recheck,stageCommand};
