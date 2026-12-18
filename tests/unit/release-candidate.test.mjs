import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {generateKeyPairSync} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import proof from '../rc/proof.cjs';
import archive from '../rc/archive.cjs';
import portable from '../rc/native.cjs';
import JSZip from '../../libs/jszip.min.js';
import truth from '../rc/truth.cjs';
import checks from '../rc/qualify.cjs';
import browser from '../rc/full-ui.cjs';
import promotion from '../rc/promotion.cjs';
import cli from '../rc/cli.cjs';
import permissions from '../rc/permissions.cjs';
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

// Covers: package.json .github/workflows/release.yml tests/rc/cli.cjs tests/rc/promotion.cjs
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
  assert.match(gate,/win32.*x64/);
  assert.match(gate,/nasa\.ps1/);
  assert.equal(scripts['qa:import'],'node scripts/local-qa.cjs import');
  assert.ok(!Object.hasOwn(scripts,'test:parallels'));
  const full=fs.readFileSync('tests/rc/full-ui.cjs','utf8');
  assert.match(full,/--forbid-only/);
  assert.doesNotMatch(full,/\.spec\.js/);
  const yaml=fs.readFileSync('.github/workflows/release.yml','utf8');
  const lf=yaml.replaceAll('\r\n','\n');
  for(const source of [lf,lf.replaceAll('\n','\r\n')]){
    const promote=source.split(/\r?\n  release:\r?\n/)[1];
    assert.ok(promote,'Missing release job in the workflow');
    assert.match(promote,/workflow_dispatch.*inputs.candidate_run != ''/);
    assert.match(promote,/head_sha == \$sha[\s\S]*actions\/download-artifact[\s\S]*run-id:[\s\S]*vars.MAPPER_NASA_PUBLIC_KEY[\s\S]*node tests\/rc\/promotion.cjs[\s\S]*--verify-release[\s\S]*action-gh-release/);
    assert.doesNotMatch(promote,/npm run build/);
  }
});

// Covers: tests/rc/nasa.ps1 tests/rc/desktop.ps1 tests/rc/permissions.cjs tests/parallels/guest.ps1 tests/parallels/package.cjs tests/rc/tools.cjs
test('only NASA runs the desktop suite and cleanup must finish before approval',()=>{
  const launcher=fs.readFileSync('tests/rc/nasa.ps1','utf8');
  assert.match(launcher,/\[Net\.Dns\]::GetHostName\(\) -ne \$machine -or \$env:COMPUTERNAME -notin @\(\$machine,\$shortName\)/);
  assert.match(launcher,/\$shortName=\$machine\.Substring\(0,\[Math\]::Min\(15,\$machine\.Length\)\)/);
  assert.match(launcher,/Invoke-NasaQa\.ps1[\s\S]*--revision=\$revision[\s\S]*rev-parse HEAD/);
  assert.match(launcher,/NASA cleanup incomplete[\s\S]*NASA\.pending\.json[\s\S]*Private\\NASA\.json/);
  const ps=fs.readFileSync('tests/rc/desktop.ps1','utf8');
  assert.match(ps,/Confirm-FileHash \$env:EXE \$env:PORTABLE_SHA256[\s\S]*Start-Process -FilePath \$env:EXE/);
  assert.match(ps,/Confirm-FileHash .*app\.asar.*\$asarHash/);
  assert.doesNotMatch(launcher+ps,/prlctl|arm64|Windows 11 Dev/i);
  assert.throws(()=>permissions.check(path.join(os.tmpdir(),'missing-'+Date.now())));
});

// Covers: tests/rc/qualify.cjs
test('a skipped, missing, duplicate or failed TAP result blocks signing',()=>{
  const tap='# pass 15\n# fail 0\n# skipped 0\n# cancelled 0\n# todo 0\n';
  assert.equal(checks.passed(tap),15);
  const title='portable Tools menu explains replacement without checking for updates';
  assert.equal(checks.desktopPassed('    ok 2 - '+title+'\r\n'+tap),15);
  assert.throws(()=>checks.desktopPassed('    not ok 2 - '+title+'\n'+tap));
  assert.throws(()=>checks.desktopPassed(tap));
  for(const bad of [tap+tap,'',tap.replace('skipped 0','skipped 1'),tap.replace('fail 0','fail 1')]){
    assert.throws(()=>checks.passed(bad));
  }
  const runner=fs.readFileSync('tests/rc/qualify.cjs','utf8');
  assert.match(runner,/runChecks\(before\)[\s\S]*inspect\(base,'after'\)[\s\S]*deepEqual\(after.files,before.files[\s\S]*proof.sign/);
  assert.match(runner,/portable Tools menu explains replacement/);
  assert.match(runner,/MAPPER_RC_SCAN:'1'[\s\S]*Verified collector launcher/);
});

// Covers: tests/rc/full-ui.cjs
test('the browser suite must contain exactly the discovered tests at the requested concurrency',()=>{
  const report=()=>({suites:[{specs:Array.from({length:605},(_,id)=>({id,tests:[{projectId:'chromium'}]}))}],
    config:{metadata:{actualWorkers:24}},stats:{expected:605}});
  const changed=report();
  assert.equal(browser.reconcile(report(),changed,24),605);
  assert.throws(()=>browser.reconcile(report(),changed,12));
  changed.suites[0].specs[0].id=606;
  assert.throws(()=>browser.reconcile(report(),changed,24));
  assert.throws(()=>browser.reconcile({suites:[]},changed,24));
});

// Covers: tests/rc/progress.cjs
test('progress contains every browser outcome and refuses stale evidence',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qa-progress-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'progress');
  const progress=new Progress({file});
  const suite={allTests:()=>[1,2,3]};
  progress.onBegin({},suite);
  const errors=[{message:'Portable exit exceeded 15s | cleanup: taskkill.exe private-detail'}];
  progress.onTestEnd({title:'a'},{status:'failed',duration:15500,errors});
  progress.onTestEnd({title:'b'},{status:'passed',duration:456});
  progress.onTestEnd({title:'c'},{status:'failed',errors:[{message:'another private-detail'}]});
  assert.deepEqual(fs.readFileSync(file,'utf8').trim().split('\n').map(line=>JSON.parse(line)),[
    {completed:1,total:3,status:'failed',test:'a',durationMs:15500,failures:['portable-exit','process-cleanup']},
    {completed:2,total:3,status:'passed',test:'b',durationMs:456},
    {completed:3,total:3,status:'failed',test:'c',failures:['unclassified']}
  ]);
  assert.throws(()=>progress.onBegin({},suite),error=>error.code==='EEXIST');
});

// Covers: playwright.config.js
test('only the NASA release run gets the longer assertion deadline',()=>{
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

// Covers: tests/rc/watch.cjs
test('non-updater diagnostics fail the native test',()=>{
  for(const line of ['ERROR: could not write','WARNING: render failed','Uncaught Exception','ENOENT','FATAL'])assert.ok(watch.diagnostic(line));
  assert.ok(!watch.diagnostic('Started application'));
});

const sha='a'.repeat(64);
const specimen={version:'2.8.37',commit:'a'.repeat(40),archive:sha,exe:sha,kit:sha,child:sha,asar:sha,policy:sha};
const native={exe:sha,launches:2,errors:[],cases:truth.expectedCases(),
  layouts:['light-grid','light-executive','light-landingzone','dark-grid','dark-executive','dark-landingzone'],
  screens:['light','dark'].map(theme=>({theme,width:1500,height:900,dpi:192,scale:2})),
  flags:['update-menu','dialogs','cancel','overwrite','folder','keyboard','persisted','gpu-default','clean-exit']};
const coverage={total:605,controls:815,browserEvents:743,scriptOnly:71,indirect:1,simulated:23};
const exeUI={total:605,workers:12,fileSelections:111,manifest:sha,evidence:sha,exe:sha,child:sha,asar:sha,injected:15,artifacts:4};
import {candidateMutation} from '../support/mutation-fixture.cjs';
const results={native,manifest:sha,exeUI,desktop:15,browser:605,coverage,kit:2,collector:1,host:'NASA',platform:'win32-x64',unit:564,bash:5,mutation:candidateMutation(),terraform:true,workers:12,discovered:605,run:'b'.repeat(32)};

// Covers: tests/rc/proof.cjs tests/rc/archive.cjs
test('an exact archive cannot be represented by a typed digest or an earlier result',()=>{
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const record=proof.sign(specimen,results,privateKey);
  assert.equal(record.data.schema,4);
  assert.throws(()=>proof.verify({...record,data:{...record.data,schema:3}},specimen,publicKey));
  assert.throws(()=>proof.sign(specimen,{...results,mutation:{killed:92,total:98,survived:6}},privateKey),/mutation policy/);
  assert.throws(()=>proof.sign(specimen,{...results,workers:24},privateKey),/EXE workers differ/);
  assert.throws(()=>proof.validate(specimen,{...results,exeUI:{...exeUI,workers:undefined}}),/EXE workers differ/);
  assert.throws(()=>proof.verify({...record,data:{...record.data,schema:2}},specimen,publicKey));
  for(const patch of [{total:604},{fileSelections:0},{manifest:'b'.repeat(64)},{exe:'c'.repeat(64)},{evidence:''}]){
    assert.throws(()=>proof.sign(specimen,{...results,exeUI:{...exeUI,...patch}},privateKey));
  }
  assert.throws(()=>proof.sign(specimen,{...results,exeUI:null},privateKey));
  assert.throws(()=>proof.verify({...record,data:{...record.data,schema:1}},specimen,publicKey));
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
    {host:'Windows 11 Dev'},{discovered:606},{mutation:false},{terraform:false},{unit:0},{workers:2},{platform:'win32-arm64'},{native:null}]){
    assert.throws(()=>proof.validate(specimen,{...results,...invalid}));
  }
  for(const invalid of [{exe:'b'.repeat(64)},{flags:[]},{errors:['unexpected warning']},
    {launches:1},{screens:[native.screens[0],native.screens[0]]},{screens:native.screens.map(s=>({...s,dpi:0}))},
    {layouts:native.layouts.slice(1)},{layouts:native.layouts.map(()=>native.layouts[0])},
    {cases:native.cases.slice(1)},{cases:native.cases.map(()=>native.cases[0])}]){
    assert.throws(()=>proof.validate(specimen,{...results,native:{...native,...invalid}}));
  }
});

// Covers: tests/rc/truth.cjs
test('report key rejects a leaked instance, an unknown shown as zero and a false running state',()=>{
  const check=(scope,count,instances)=>truth.checkWorkbook(scope,[['EC2 Instances',count]],instances);
  const row=[0,0,0,'EC2','i-12345678',0,0,'stopped'];
  check('111111111111',1,[row]);
  check('222222222222','Unknown',[]);
  check('333333333333',0,[]);
  assert.throws(()=>check('222222222222',0,[]));
  assert.throws(()=>check('111111111111',0,[row]));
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

// Covers: tests/rc/qualify.cjs tests/rc/proof.cjs
test('a successful mutation command alone cannot qualify a candidate',()=>{
  const report=statuses=>({files:{'src\\modules\\recovery-estimates.js':{mutants:statuses.map(status=>({status}))}}});
  assert.throws(()=>checks.mutationResults(report(['Killed','Survived'])),/Missing or extra mutation file/);
  assert.throws(()=>checks.mutationResults(report(['Survived'])));
  assert.throws(()=>checks.mutationResults(report([])));
  assert.throws(()=>checks.mutationResults(report(['Killed','RuntimeError'])));
  assert.throws(()=>checks.mutationResults({files:{}}));
});

// Covers: tests/rc/archive.cjs
test('same version collector kit must contain current files regardless of ZIP metadata',async()=>{
  const kit=(text,date,name='export-aws-data.sh')=>new JSZip().file(name,text,{date:new Date(date)})
    .generateAsync({type:'nodebuffer'});
  const current=await kit('new','2025-01-01'),stale=await kit('old','2025-01-01');
  await archive.compareKit(await kit('new','2024-01-01'),current);
  await assert.rejects(archive.compareKit(stale,current),/Stale engineer kit/);
  await assert.rejects(archive.compareKit(await kit('new','2025-01-01','other.sh'),current));
});

// Covers: tests/rc/native.cjs tests/rc/desktop.ps1 tests/rc/windows.cjs tests/rc/dialog.ps1
test('failed connection still closes the test launcher and dialogs stay scoped to its PID',async()=>{
  let stopped=0;
  const start=async()=>{throw Error('No private automation port')};
  const stop=async()=>{stopped++};
  await assert.rejects(portable.runSession(start,stop),/No private automation port/);
  assert.equal(stopped,1);
  const source=file=>fs.readFileSync('tests/rc/'+file,'utf8');
  assert.match(source('desktop.ps1'),/finally\s*\{[\s\S]*taskkill.exe \/PID \$launcher.Id \/T/);
  assert.match(source('windows.cjs'),/MAPPER_LAUNCHER:String\(launcher\.pid\)/);
  assert.match(source('dialog.ps1'),/MAPPER_LAUNCHER/);
});

// Covers: tests/rc/nasa.ps1
test('NASA requires the exact full hostname even when Windows truncates the short name',()=>{
  const source=fs.readFileSync('tests/rc/nasa.ps1','utf8').replaceAll('\r\n','\n');
  const guard=source.slice(source.indexOf('$shortName='),source.indexOf('if ([Runtime.InteropServices'));
  assert.match(guard,/throw 'This checkout requires NASA'/);
  if(process.platform!=='win32')return;
  const script="$ErrorActionPreference='Stop'\n$machine='ABCDEFGHIJKLMNOP'\n"+
    guard.replace('[Net.Dns]::GetHostName()','$env:QA_TEST_HOST');
  const run=(full,short)=>spawnSync('pwsh.exe',['-NoProfile','-NonInteractive','-Command',script],
    {env:{...process.env,QA_TEST_HOST:full,COMPUTERNAME:short},timeout:15000}).status;
  assert.equal(run('ABCDEFGHIJKLMNOP','ABCDEFGHIJKLMNO'),0);
  assert.equal(run('ABCDEFGHIJKLMNOP','ABCDEFGHIJKLMNOP'),0);
  assert.equal(run('ABCDEFGHIJKLMNOX','ABCDEFGHIJKLMNO'),1);
  assert.equal(run('ABCDEFGHIJKLMNOP','WRONG'),1);
});

// Covers: tests/rc/nasa.ps1
test('the cleanup wrapper cannot redirect the candidate into its results directory',()=>{
  const source=fs.readFileSync('tests/rc/nasa.ps1','utf8').replaceAll('\r\n','\n');
  const invocation=source.slice(source.indexOf('$runCandidate='),source.indexOf('if (!$candidateState.evidence'));
  assert.match(invocation,/\.GetNewClosure\(\)\s+& \$runner -Run \$runCandidate/);
  if(process.platform!=='win32')return;
  const script=[
    "$ErrorActionPreference='Stop'",
    "$Commit='trusted'; $Mode='create'; $Folder='new candidate'; $Workers=24; $SourceExe='portable'",
    '$candidateState=@{}',
    "$runner={param($Run) $folder='Results'; & $Run 'scratch' 'logs'}",
    '$candidateTask={param($temp,$logs,$revision,$action,$folder,$number,$source)',
    "if((@($temp,$logs,$revision,$action,$folder,$number,$source) -join '|') -cne 'scratch|logs|trusted|create|new candidate|24|portable'){exit 1}}",
    invocation,
    "if($candidateState.scratch -ne 'scratch' -or $candidateState.evidence -ne 'logs'){exit 1}"
  ].join('\n');
  const run=spawnSync('pwsh.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',timeout:20000});
  assert.equal(run.status,0,run.stderr);
});

// Covers: tests/rc/proof.cjs
test('signing requires measured desktop file selection coverage',()=>{
  const {fileSelections,...missing}=exeUI
  assert.ok(fileSelections>0)
  assert.throws(()=>proof.validate(specimen,{...results,exeUI:missing}))
})
