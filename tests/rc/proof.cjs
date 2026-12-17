const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {expectedCases,themes}=require('./truth.cjs');
const flags=['update-menu','dialogs','cancel','overwrite','folder','keyboard','persisted','gpu-default','clean-exit'];
const hex=/^[a-f0-9]{64}$/;

function validateMutation(mutation){
  const outcomes=['killed','survived','timeout','noCoverage'].map(key=>mutation[key]);
  assert.ok(outcomes.every(n=>Number.isSafeInteger(n)&&n>=0));
  assert.equal(mutation.total,outcomes.reduce((sum,n)=>sum+n,0));
  assert.ok(mutation.killed>0,'No deliberate change was caught');
}

function validateExeUI(files,results){
  const ui=results.exeUI;
  assert.ok(ui,'Missing archived EXE UI results');
  assert.equal(ui.total,results.discovered);
  assert.equal(ui.workers,results.workers,'Browser and archived EXE workers differ');
  assert.match(results.manifest,hex);
  assert.equal(ui.manifest,results.manifest);
  assert.match(ui.evidence,hex);
  for(const key of ['exe','asar','child'])assert.equal(ui[key],files[key]);
  assert.ok(Number.isSafeInteger(ui.fileSelections)&&ui.fileSelections>0&&ui.fileSelections<=ui.total);
  for(const n of [ui.injected,ui.artifacts])assert.ok(Number.isSafeInteger(n)&&n>=0);
  assert.ok(ui.injected+ui.artifacts<ui.total);
}

function validate(files,results){
  validateExeUI(files,results);
  assert.match(files.version,/^\d+\.\d+\.\d+$/);
  for(const key of ['archive','exe','kit','child','asar','policy'])assert.match(files[key],hex);
  assert.match(files.commit,/^[a-f0-9]{40}$/);
  assert.equal(results.host,'NASA');
  assert.equal(results.platform,'win32-x64');
  assert.ok(Number.isInteger(results.unit)&&results.unit>=540);
  assert.ok(Number.isInteger(results.bash)&&results.bash>=5);
  validateMutation(results.mutation);
  assert.equal(results.terraform,true);
  assert.ok([12,24].includes(results.workers));
  assert.equal(results.browser,results.discovered);
  assert.equal(results.native.exe,files.exe);
  assert.match(results.run,/^[a-f0-9]{32}$/);
  assert.ok(Number.isInteger(results.desktop)&&results.desktop>=15);
  assert.ok(Number.isInteger(results.browser));
  assert.ok(results.browser>=605);
  assert.equal(results.collector,1);
  assert.equal(results.kit,2);
  const c=results.coverage;
  assert.equal(c.total,results.browser);
  for(const value of [c.controls,c.browserEvents,c.scriptOnly,c.indirect,c.simulated])assert.ok(Number.isInteger(value)&&value>=0);
  assert.equal(c.controls,c.browserEvents+c.scriptOnly+c.indirect);
  assert.ok(c.controls>=815&&c.browserEvents>0&&c.simulated<=c.total);
  const n=results.native;
  assert.deepEqual(n.errors,[]);
  assert.equal(n.launches,2);
  assert.deepEqual(n.cases,expectedCases());
  assert.deepEqual(n.layouts,themes.flatMap(theme=>['grid','executive','landingzone'].map(layout=>theme+'-'+layout)));
  assert.deepEqual([...n.flags].sort(),[...flags].sort());
  assert.deepEqual(n.screens.map(s=>s.theme),themes);
  for(const {width,height,dpi,scale} of n.screens){
    assert.ok([width,height,dpi,scale].every(Number.isFinite));
    assert.ok(width>=800&&height>=450&&dpi>=96&&Math.abs(dpi/96-scale)<0.02,'Unverified Windows scale');
  }
}

function revision(commit='HEAD'){
  const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
  const id=git('rev-parse','--verify',commit+'^{commit}');
  assert.match(id,/^[a-f0-9]{40}$/);
  const tree=git('rev-parse',id+'^{tree}');
  const version=JSON.parse(git('show',id+':package.json')).version;
  return {version,commit:id,policy:crypto.createHash('sha256').update(tree).digest('hex')};
}

function publicKey(encoded){
  assert.ok(encoded,'NASA verification key is missing');
  const key=crypto.createPublicKey({key:Buffer.from(encoded.trim(),'base64'),type:'spki',format:'der'});
  assert.equal(key.asymmetricKeyType,'ed25519');
  return key;
}

function sign(files,results,key){
  validate(files,results);
  const data={schema:3,checked:new Date().toISOString(),files,results};
  return {data,signature:crypto.sign(null,Buffer.from(JSON.stringify(data)),key).toString('base64')};
}

function verify(record,files,key){
  const {data,signature}=record;
  assert.ok(data&&data.schema===3&&typeof signature==='string','Missing signed NASA evidence');
  assert.equal(key.asymmetricKeyType,'ed25519');
  assert.ok(crypto.verify(null,Buffer.from(JSON.stringify(data)),key,Buffer.from(signature,'base64')),'Invalid signature');
  assert.deepEqual(data.files,files,'Candidate or test suite changed');
  validate(files,data.results);
  return data.files;
}

module.exports={validateMutation,sign,verify,validate,revision,publicKey};
