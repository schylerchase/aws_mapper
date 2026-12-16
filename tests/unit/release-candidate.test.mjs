import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {generateKeyPairSync} from 'node:crypto';
import proof from '../rc/proof.cjs';
import archive from '../rc/archive.cjs';
import truth from '../rc/truth.cjs';
import qa from '../../scripts/local-qa.cjs';
import runner from '../parallels/run.cjs';
import promotion from '../rc/promotion.cjs';
import cli from '../rc/cli.cjs';
import {tools} from '../rc/tools.cjs';
import Progress from '../rc/progress.cjs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import watch from '../rc/watch.cjs';
import reporter from '../support/control-coverage-reporter.cjs';

// Covers: tests/support/browser-test.js tests/support/control-coverage-reporter.cjs
test('a scripted click and an indirect result cannot count as browser input',()=>{
  const groups=reporter.classify([{id:'file',trustedEvent:false,interactedIn:['test']},
    {id:'submit',trustedEvent:true,interactedIn:['test']},{id:'hidden',interactedIn:[]}]);
  assert.deepEqual(groups,{browserEvents:['submit'],scriptOnly:['file'],indirectOrUntouched:['hidden']});
  const record=new reporter();
  record.onTestEnd({title:'sample',titlePath:()=>['a','sample'],location:{file:'sample.spec.js'}},
    {status:'passed',attachments:[{name:'simulated-desktop'}]});
  assert.equal(record.scenarios[0].simulatedElectron,true);
});

// Covers: scripts/local-qa.cjs
test('all version tag destinations require a passing archive before push',()=>{
  const id='a'.repeat(40),zero='0'.repeat(40);
  const input=(ref,oid=id)=>'refs/heads/main '+oid+' refs/'+ref+' '+zero+'\n';
  const seen=[];
  qa.checkReleaseTags(input('heads/main')+input('tags/v2.8.36',zero)+input('tags/v2.8.37'),(...args)=>seen.push(args));
  assert.deepEqual(seen,[[id,'v2.8.37']]);
  assert.throws(()=>qa.checkReleaseTags(input('tags/v2.8.37'),()=>{throw Error('no Dev run');}),/no Dev run/);
});

// Covers: package.json .github/workflows/release.yml
test('build, version and native x64 alone cannot publish or qualify a handoff',async()=>{
  const scripts=JSON.parse(fs.readFileSync('package.json')).scripts;
  for(const alias of ['test:release:win','test:handoff'])assert.equal(scripts[alias],'node tests/rc/cli.cjs qualify');
  assert.equal(scripts['rc:create'],'node tests/rc/cli.cjs create');
  assert.throws(()=>promotion.verifyPromotion('dist','',''),/required/);
  await assert.rejects(cli.main(['qualify','never-read','a'.repeat(64)]));
  const legacy=fs.readFileSync('tests/electron/handoff.cjs','utf8');
  assert.match(legacy,/main\(\['qualify', \.\.\.process.argv.slice\(2\)\]\)/);
  assert.doesNotMatch(legacy,/checkArchive\(/);
  const gate=fs.readFileSync('tests/rc/cli.cjs','utf8');
  assert.match(gate,/test:collector:bash[\s\S]*test:all[\s\S]*saveControlEvidence\(base\)[\s\S]*await qualify/);
  const full=fs.readFileSync('tests/rc/full-ui.cjs','utf8');
  assert.match(full,/--forbid-only/);
  assert.doesNotMatch(full,/\.spec\.js/);
  const yaml=fs.readFileSync('.github/workflows/release.yml','utf8');
  const lf=yaml.replaceAll('\r\n','\n');
  for(const source of [lf,lf.replaceAll('\n','\r\n')]){
    const promote=source.split(/\r?\n  release:\r?\n/)[1];
    assert.ok(promote,'Missing release job in the workflow');
    assert.match(promote,/workflow_dispatch.*inputs.candidate_run != ''/);
    assert.match(promote,/head_sha == \$sha[\s\S]*actions\/download-artifact[\s\S]*run-id:[\s\S]*vars.MAPPER_DEV_PUBLIC_KEY[\s\S]*node tests\/rc\/promotion.cjs[\s\S]*--verify-release[\s\S]*action-gh-release/);
    assert.doesNotMatch(promote,/npm run build/);
  }
});

// Covers: tests/parallels/run.cjs tests/parallels/guest.ps1 tests/parallels/package.cjs
test('archive mode includes required real desktop and offline collector stages before cleanup',()=>{
  const calls=[];
  const artifact={file:import.meta.filename,size:100,rc:true};
  const out=runner.testBundle('{dev}',artifact,(_,cmd)=>{calls.push(cmd);return 'ok';});
  assert.deepEqual(Object.keys(out),['Setup','Native','Portable','Desktop','Collector','Reports']);
  assert.match(calls[2],/Confirm-FileHash.*\$env:PORTABLE_SHA256[\s\S]*tests\/rc\/native.cjs/);
  assert.match(calls[5],/Confirm-FileHash.*pwsh.zip[\s\S]*collector.test.cjs/);
  assert.ok(calls.every(cmd=>cmd.length<3600));
  assert.throws(()=>runner.testBundle('{dev}',artifact,(_,cmd)=>{
    if(cmd.includes('tests/rc/native.cjs'))throw Error('failed native');
  }),/failed native/);
});

// Covers: tests/rc/tools.cjs tests/rc/progress.cjs tests/rc/full-ui.cjs tests/rc/qualify.cjs tests/support/bash-collector-fixture.cjs
test('the Windows collector tools are pinned and every browser outcome is reported',t=>{
  assert.deepEqual(tools.map(([name])=>name),['git.zip','python.zip']);
  for(const [,url,hash] of tools){
    assert.match(url,/^https:\/\//);
    assert.match(hash,/^[a-f0-9]{64}$/);
  }
  assert.match(fs.readFileSync('tests/rc/proof.cjs','utf8'),/endsWith\('-snapshots'\)/);
  const runner=fs.readFileSync('tests/rc/qualify.cjs','utf8');
  for(const entry of ['build/icon.iconset/icon_16x16.png','scripts/export-aws-data.sh','scripts/export-aws-data.ps1']){
    assert.ok(runner.includes("'"+entry+"'"),'Windows bundle is missing '+entry);
    assert.ok(fs.statSync(entry).isFile());
  }
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qa-progress-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'progress');
  const progress=new Progress({file});
  const suite={allTests:()=>[1,2]};
  progress.onBegin({},suite);
  progress.onTestEnd({title:'a'},{status:'failed'});
  progress.onTestEnd({title:'b'},{status:'passed'});
  assert.deepEqual(fs.readFileSync(file,'utf8').trim().split('\n').map(line=>JSON.parse(line)),
    [{completed:1,total:2,status:'failed',test:'a'},{completed:2,total:2,status:'passed',test:'b'}]);
  assert.throws(()=>progress.onBegin({},suite),/EEXIST/);
});

// Covers: playwright.config.js
test('only the Windows Dev release run gets the longer assertion deadline',()=>{
  function deadline(platform,mode){
    const config=fs.readFileSync('playwright.config.js','utf8');
    const sandbox={module:{},process:{platform,env:{MAPPER_RELEASE:mode}},require:()=>({defineConfig:options=>options})};
    vm.runInNewContext(config,sandbox);
    return sandbox.module.exports.expect.timeout;
  }
  assert.equal(deadline('win32','yes'),20000);
  assert.equal(deadline('win32','no'),5000);
  assert.equal(deadline('darwin','yes'),5000);
});

test('non-updater diagnostics fail the native test',()=>{
  for(const line of ['ERROR: could not write','WARNING: render failed','Uncaught Exception','ENOENT','FATAL'])assert.ok(watch.diagnostic(line));
  assert.equal(watch.diagnostic('Started application'),false);
});

const sha='a'.repeat(64);
const specimen={version:'2.8.37',archive:sha,exe:sha,kit:sha,child:sha,asar:sha,policy:sha};
const native={exe:sha,launches:2,errors:[],cases:truth.expectedCases(),
  layouts:['light-grid','light-executive','light-landingzone','dark-grid','dark-executive','dark-landingzone'],
  screens:['light','dark'].map(theme=>({theme,width:1500,height:900,dpi:192,scale:2})),
  flags:['update-menu','dialogs','cancel','overwrite','folder','keyboard','persisted','gpu-default','clean-exit']};
const coverage={total:400,controls:815,browserEvents:743,scriptOnly:71,indirect:1,simulated:23};
const results={native,desktop:15,browser:400,coverage,kit:2,collector:1,vm:'Windows 11 Dev',run:'b'.repeat(32)};

test('an exact archive cannot be represented by a typed digest or an earlier result',()=>{
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const record=proof.sign(specimen,results,privateKey);
  assert.equal(proof.verify(record,specimen,publicKey).exe,sha);
  assert.throws(()=>proof.verify(sha,specimen,publicKey));
  for(const key of Object.keys(specimen)){
    assert.throws(()=>proof.verify(record,{...specimen,[key]:'b'.repeat(64)},publicKey),key);
  }
  assert.throws(()=>proof.verify({...record,signature:'bad'},specimen,publicKey));
  assert.throws(()=>proof.verify(record,specimen,generateKeyPairSync('ed25519').publicKey));
});

test('skipped, duplicate, mismatched, unmeasured and simulated evidence cannot pass',()=>{
  for(const invalid of [{desktop:14},{browser:72},{collector:0},{kit:1},{coverage:{...coverage,scriptOnly:0}},
    {vm:'Windows 11'},{native:null}]){
    assert.throws(()=>proof.validate(specimen,{...results,...invalid}));
  }
  for(const invalid of [{exe:'b'.repeat(64)},{flags:[]},{errors:['unexpected warning']},
    {launches:1},{screens:[native.screens[0],native.screens[0]]},{screens:native.screens.map(s=>({...s,dpi:0}))},
    {layouts:native.layouts.slice(1)},{layouts:native.layouts.map(()=>native.layouts[0])},
    {cases:native.cases.slice(1)},{cases:native.cases.map(()=>native.cases[0])}]){
    assert.throws(()=>proof.validate(specimen,{...results,native:{...native,...invalid}}));
  }
});

test('report key rejects a leaked instance, an unknown shown as zero and a false running state',()=>{
  const check=(scope,count,instances)=>truth.checkWorkbook(scope,[['EC2 Instances',count]],instances);
  const row=[0,0,0,'EC2','i-12345678',0,0,'stopped'];
  check('111111111111',1,[row]);
  check('222222222222','Unknown',[]);
  check('333333333333',0,[]);
  assert.throws(()=>check('222222222222',0,[]));
  assert.throws(()=>check('333333333333',0,[row]));
  assert.throws(()=>check('all','1 (partial)',[[...row.slice(0,7),'running']]));
});

test('release compares all packaged startup assets including stylesheets and future script references',()=>{
  const html=fs.readFileSync('index.html','utf8')+'<script src="./next.js?version=7"></script>';
  const files=archive.assetsFor(html);
  for(const asset of ['src/styles/main.css','libs/jszip.min.js','dist/edge-tests.js','next.js'])assert.ok(files.has(asset));
});

test('archive rejects extra, duplicate, unencrypted and redirected files',()=>{
  const entries=['AWS Network Mapper 2.8.37.exe','aws-mapper-export-kit.zip'];
  const listing=items=>items.map(name=>'Path = '+name+'\nSize = 42\nAttributes = A -rw-r--r--\nEncrypted = +\n').join('\n');
  archive.checkListing(listing(entries),entries);
  for(const items of [entries.slice(1),entries.concat('other.exe'),entries.concat(entries[0]),['../'+entries[0],entries[1]]]){
    assert.throws(()=>archive.checkListing(listing(items),entries));
  }
  assert.throws(()=>archive.checkListing(listing(entries).replace('Encrypted = +','Encrypted = -'),entries));
  assert.throws(()=>archive.checkListing(listing(entries).replace('-rw','lrw'),entries));
});
