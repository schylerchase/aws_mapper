const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {extractFile}=require('@electron/asar');
const {qualify,inspect}=require('./qualify.cjs');
const {copyTracked,build}=require('../parallels/package.cjs');
const archive=require('./archive.cjs');
const proof=require('./proof.cjs');
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const keys=()=>path.join(git('rev-parse','--absolute-git-dir'),'mapper-dev-qa');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const write=(file,data)=>fs.writeFileSync(file,data,{flag:'wx',mode:0o600});

function signingKey(){
  const dir=keys(),secret=path.join(dir,'signing.pem');
  fs.mkdirSync(dir,{mode:0o700,recursive:true});
  if(!fs.existsSync(secret)){
    const {privateKey}=crypto.generateKeyPairSync('ed25519');
    write(secret,privateKey.export({type:'pkcs8',format:'pem'}));
  }
  assert.equal(fs.statSync(secret).mode&0o077,0);
  const key=crypto.createPrivateKey(fs.readFileSync(secret));
  const pub=crypto.createPublicKey(key).export({type:'spki',format:'der'}).toString('base64');
  const file=path.join(dir,'verification.pub');
  if(!fs.existsSync(file))write(file,pub);
  assert.equal(fs.readFileSync(file,'utf8'),pub);
  return key;
}

function save(receipt,files,results){
  const key=signingKey();
  const record=proof.sign(files,results,key);
  proof.verify(record,files,crypto.createPublicKey(key));
  write(receipt,JSON.stringify(record)+'\n');
  console.log('Signed local QA evidence for',files.exe);
}

function verify(base){
  const file=path.join(base,'Private','Windows-Dev.json');
  assert.ok(fs.existsSync(file),'No signed Windows 11 Dev evidence. Run npm run test:handoff with the archive directory.');
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'mapper-verify-'));
  try{
    const {files}=inspect(base,work,'candidate');
    const key=crypto.createPublicKey({key:Buffer.from(fs.readFileSync(path.join(keys(),'verification.pub'),'utf8'),'base64'),
      type:'spki',format:'der'});
    return proof.verify(read(file),files,key);
  }finally{fs.rmSync(work,{recursive:true,force:true,maxRetries:3});}
}

function inputs(work,source){
  const exe=path.join(work,archive.name);
  if(source){
    assert.ok(fs.lstatSync(source).isFile());
    fs.copyFileSync(source,exe);
  }else{
    const cwd=path.join(work,'build');
    fs.mkdirSync(cwd);
    copyTracked(cwd);
    build(cwd);
    fs.copyFileSync(path.join(cwd,'Mapper.exe'),exe);
  }
  const payload=path.join(work,'archive.7z'),asar=path.join(work,'app.asar');
  write(payload,archive.zip(['e','-so',exe,'$PLUGINSDIR/app-64.7z']));
  write(asar,archive.zip(['e','-so',payload,'resources/app.asar']));
  write(path.join(work,archive.kit),extractFile(asar,'dist/'+archive.kit));
  return exe;
}

function seal(base,work,source){
  const exe=inputs(work,source);
  fs.mkdirSync(base,{mode:0o700});
  for(const dir of ['Private','Send'])fs.mkdirSync(path.join(base,dir),{mode:0o700});
  const secret=crypto.randomBytes(24).toString('base64url')+'\n';
  write(path.join(base,'Private','password.txt'),secret);
  archive.zip(['a','-t7z','-mx=0','-mhe=on','-p',archive.location(base),exe,path.join(work,archive.kit)],secret+secret);
}

function validateFolder(base){
  for(const dir of [base,path.join(base,'Send'),path.join(base,'Private')]){
    assert.ok(fs.lstatSync(dir).isDirectory(),'Not a regular directory: '+dir);
  }
  assert.deepEqual(fs.readdirSync(path.join(base,'Send')),[path.basename(base)+'.7z']);
}

function saveControlEvidence(base){
  const report=read('test-results/ui-coverage/control-coverage.json');
  assert.ok(report.strict&&report.status==='passed'&&report.scenarios.length>0);
  assert.ok(report.scenarios.every(s=>s.status==='passed'),'Incomplete Mac browser coverage');
  const detail={environment:'Mac Chromium, synthetic data',controls:report.interactionEvidence,
    scenarios:report.scenarios,indirect:report.verifiedIndirectly};
  const dest=path.join(base,'Private','Browser-coverage.json');
  fs.rmSync(dest,{force:true});
  write(dest,JSON.stringify(detail,null,2)+'\n');
}

async function approve(base){
  validateFolder(base);
  fs.rmSync(path.join(base,'Private','Windows-Dev.json'),{force:true});
  const suite=proof.policy();
  execFileSync('npm',['run','test:collector:bash'],{stdio:'inherit'});
  execFileSync('npm',['run','test:all'],{stdio:'inherit'});
  saveControlEvidence(base);
  assert.equal(proof.policy(),suite,'The test suite changed during Mac QA');
  await qualify(base,save);
  const files=verify(base);
  console.log('Windows 11 Dev passed for archive',files.archive);
}

async function create(dest,source){
  assert.ok(!fs.existsSync(dest),'Refusing to replace an existing handoff');
  const work=fs.mkdtempSync(path.join(path.dirname(dest),'.mapper-pending-'));
  const base=path.join(work,path.basename(dest));
  try{
    seal(base,work,source);
    await approve(base);
    assert.ok(!fs.existsSync(dest));
    fs.renameSync(base,dest);
  }finally{fs.rmSync(work,{recursive:true,force:true,maxRetries:3});}
}

async function main([mode,folder,source,...extra]){
  assert.equal(process.platform,'darwin','Use the Mac with the pinned Windows 11 Dev VM');
  assert.ok(folder&&!extra.length&&(mode==='create'||!source),'Expected a candidate folder, never a supplied hash');
  const base=path.resolve(folder);
  if(mode==='verify'){
    validateFolder(base);
    console.log('Verified exact signed candidate',verify(base).exe);
  }else if(mode==='create')await create(base,source);
  else if(mode==='qualify')await approve(base);
  else throw Error('Expected create, qualify or verify');
  if(mode!=='verify'){
    const stage=path.join(keys(),crypto.randomUUID());
    write(stage,JSON.stringify({base}));
    fs.renameSync(stage,path.join(keys(),'last.json'));
  }
}

if(require.main===module)main(process.argv.slice(2)).catch(e=>{console.error('RC blocked:',e.message);process.exitCode=1;});
module.exports={main,verify,validateFolder};
