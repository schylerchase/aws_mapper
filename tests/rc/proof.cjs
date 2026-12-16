const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {expectedCases,themes}=require('./truth.cjs');
const flags=['update-menu','dialogs','cancel','overwrite','folder','keyboard','persisted','gpu-default','clean-exit'];
const hex=/^[a-f0-9]{64}$/;

function validate(files,results){
  assert.match(files.version,/^\d+\.\d+\.\d+$/);
  for(const key of ['archive','exe','kit','child','asar','policy'])assert.match(files[key],hex);
  assert.equal(results.vm,'Windows 11 Dev');
  assert.match(results.run,/^[a-f0-9]{32}$/);
  assert.ok(Number.isInteger(results.desktop)&&results.desktop>=15);
  assert.ok(Number.isInteger(results.browser)&&results.browser>=72);
  assert.equal(results.collector,1);
  assert.equal(results.kit,2);
  const c=results.coverage;
  assert.equal(c.total,results.browser);
  for(const value of [c.controls,c.browserEvents,c.scriptOnly,c.indirect,c.simulated])assert.ok(Number.isInteger(value)&&value>=0);
  assert.equal(c.controls,c.browserEvents+c.scriptOnly+c.indirect);
  assert.ok(c.controls>0&&c.browserEvents>0&&c.simulated<=c.total);
  const n=results.native;
  assert.equal(n.exe,files.exe);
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

function policy(){
  const hash=crypto.createHash('sha256');
  const files=['package.json','package-lock.json','playwright.config.js','tests/electron/handoff.cjs'];
  const snapshots=fs.readdirSync('tests').filter(name=>name.endsWith('-snapshots'));
  const dirs=['rc','parallels','electron','support','fixtures','unit','collector',...snapshots];
  for(const dir of dirs.map(name=>'tests/'+name)){
    for(const file of fs.readdirSync(dir,{recursive:true})){
      const name=dir+'/'+file.replaceAll('\\','/');
      if(fs.statSync(name).isFile()&&!name.split('/').some(s=>s.startsWith('.')))files.push(name);
    }
  }
  for(const file of fs.readdirSync('tests').filter(s=>/\.[cm]?js$/.test(s)))files.push('tests/'+file);
  for(const file of [...new Set(files)].sort()){
    hash.update(file+'\0').update(crypto.createHash('sha256').update(fs.readFileSync(file)).digest());
  }
  return hash.digest('hex');
}

function sign(files,results,key){
  validate(files,results);
  const data={schema:1,checked:new Date().toISOString(),files,results};
  return {data,signature:crypto.sign(null,Buffer.from(JSON.stringify(data)),key).toString('base64')};
}

function verify(record,files,key){
  const {data,signature}=record;
  assert.ok(data&&data.schema===1&&typeof signature==='string','Missing signed Windows Dev evidence');
  assert.equal(key.asymmetricKeyType,'ed25519');
  assert.ok(crypto.verify(null,Buffer.from(JSON.stringify(data)),key,Buffer.from(signature,'base64')),'Invalid signature');
  assert.deepEqual(data.files,files,'Candidate or test suite changed');
  validate(files,data.results);
  return data.files;
}

module.exports={sign,verify,validate,policy};
