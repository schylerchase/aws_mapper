import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {getState,checkResult,testBundle} from '../parallels/run.cjs';
import {validate} from '../parallels/evidence.cjs';
import {guestFiles} from '../parallels/package.cjs';

const gaming='{11111111-1111-1111-1111-111111111111}';
const dev='{22222222-2222-2222-2222-222222222222}';
const list=gaming+'  Windows 11  stopped\n'+dev+'   Windows 11 Dev   running\n';

test('guest bundle includes the collection rule matrix input without copying the entire checkout',()=>{
  assert.ok(guestFiles.includes('scripts/collector-catalog.json'));
  for(const file of ['.','.git','.env','scripts','node_modules'])assert.ok(!guestFiles.includes(file));
});

test('the pinned UUID and exact Dev name must agree before any VM command',()=>{
  assert.equal(getState(dev,list),'running');
  assert.equal(getState(dev,list.replace('running','stopped')),'stopped');
  assert.throws(()=>getState(gaming,list),/pinned/);
  assert.throws(()=>getState(dev,list.replace(' Dev',' Dev Copy')),/pinned/);
  assert.throws(()=>getState(dev,list+list),/pinned/);
  assert.throws(()=>getState(dev,list.replace('running','suspended')),/power state/);
  assert.throws(()=>getState('Windows 11',list),/UUID/);
});

test('Windows must exit successfully and return the exact completion marker',()=>{
  assert.throws(()=>checkResult({status:0,stdout:'started'},'finished'),/did not complete/);
  assert.throws(()=>checkResult({status:0,stdout:'unfinished'},'finished'),/did not complete/);
  assert.throws(()=>checkResult({status:1,stdout:'finished'},'finished'),/did not complete/);
  assert.throws(()=>checkResult({error:Error('timeout')},'finished'),/timeout/);
  assert.equal(checkResult({status:0,stdout:'finished\r\n'},'finished'),'finished\r\n');
});

for(const failAt of [1,2])test('guest cleanup after failure at step '+failAt,()=>{
  const calls=[];
  const bundle={file:fileURLToPath(import.meta.url),size:100};
  function execute(vm,cmd){
    assert.equal(vm,dev);
    calls.push(cmd);
    if(calls.length===failAt)throw Error('simulated failure');
  }
  assert.throws(()=>testBundle(dev,bundle,execute),/simulated failure/);
  assert.equal(calls.length,failAt+1);
  assert.match(calls.at(-1),/Remove-Item -LiteralPath \$d/);
  assert.match(calls.at(-1),/Unrecognized QA folder/);
  assert.equal(new Set(calls.map(cmd=>cmd.split('\n')[0])).size,1);
});

// Covers: tests/parallels/package.cjs tests/parallels/run.cjs tests/parallels/evidence.cjs tests/parallels/guest.ps1
test('every required stage fits into a short Parallels command',()=>{
  const hash='a'.repeat(64);
  const bundle={file:fileURLToPath(import.meta.url),hash,exe:hash,asar:hash,child:hash,size:150000000,version:'2.8.35'};
  const calls=[];
  testBundle(dev,bundle,(_,cmd)=>{calls.push(cmd);return String(cmd.length);});
  assert.equal(calls.length,6);
  assert.ok(calls.every(cmd=>cmd.length<3600));
  assert.match(calls[2],/Test-Portable/);
  assert.match(calls[3],/Test-Desktop/);
  assert.match(calls[4],/Test-Reports/);
});

test('a failed cleanup preserves the original test error',()=>{
  const bundle={file:fileURLToPath(import.meta.url),size:100};
  const execute=(_,cmd)=>{throw Error(cmd.includes('Remove-Item')?'locked':'transfer failed');};
  assert.throws(()=>testBundle(dev,bundle,execute),/transfer failed.*locked/s);
});

function sampleReport(){
  const spec={tests:[{expectedStatus:'passed',results:[{status:'passed'}]}]};
  const suite=(file,count)=>({file:file+'.spec.js',specs:Array(count).fill(spec)});
  const layouts=['1366x768 at 100%','1920x1080 at 100%','1920x1080 at 125%','1920x1080 at 150%',
    '2560x1440 at 125%','2560x1440 at 150%','3840x2160 at 150%','3840x2160 at 200%','900x600 at 100%'];
  const displays=layouts.flatMap(size=>['light','dark'].map(theme=>({title:size+' '+theme,specs:[spec]})));
  const themes=['light','dark'].map(theme=>({title:'App contrast '+theme,
    specs:[...['Executive','Grid','Hub-Spoke'].map(layout=>layout+' map, preview and saved report have readable labels'),'workspace','reports','notification contrast']
      .map(title=>({...spec,title}))}));
  return {stats:{skipped:0,unexpected:0,flaky:0},suites:[
    {...suite('report-display',0),suites:displays},suite('report-artifacts',10),suite('report-scope',5),
    {file:'native-file-feedback.spec.js',specs:[...Array(5).fill(spec),
      ...['light','dark'].map(theme=>({...spec,title:'update warnings are readable and safe in '+theme}))]},
    suite('editable-map-truth',19),
    {file:'app-contrast.spec.js',specs:[{...spec,title:'contrast detector distinguishes colors'}],suites:themes}
  ]};
}

// Covers: tests/parallels/evidence.cjs
test('a duplicate light update warning cannot replace the dark result',()=>{
  const report=sampleReport();
  const specs=report.suites.find(s=>s.file==='native-file-feedback.spec.js').specs;
  specs[6]=specs[5];
  assert.throws(()=>validate(report),/Missing dark update warning/);
});

// Covers: tests/parallels/guest.ps1
test('Windows desktop evidence requires the portable update menu case',()=>{
  const calls=[];
  testBundle(dev,{file:fileURLToPath(import.meta.url),size:100},(_,cmd)=>{calls.push(cmd);return 'completed';});
  const desktop=calls.find(cmd=>cmd.includes('function Test-Desktop'));
  assert.match(desktop,/-lt 15/);
  assert.match(desktop,/portable Tools menu explains replacement without checking for updates/);
});

test('Windows evidence rejects omissions, skipped checks and duplicated display cases',()=>{
  const report=sampleReport();
  validate(report);
  assert.throws(()=>validate({...report,stats:{...report.stats,skipped:1}}));
  assert.throws(()=>validate({...report,suites:report.suites.slice(1)}),/report-display/);
  const displays=report.suites[0].suites;
  displays[0]=displays[1];
  assert.throws(()=>validate(report),/1366x768 at 100% light/);
});

test('a duplicated workspace result cannot replace dark report contrast',()=>{
  const report=sampleReport();
  const specs=report.suites.at(-1).suites[1].specs;
  specs[4]=specs[3];
  assert.throws(()=>validate(report),/dark contrast check for reports/);
});
// Covers: tests/parallels/run.cjs
test('only a Parallels transport failure can retry cleanup, using the same ownership guard',()=>{
  const bundle={file:fileURLToPath(import.meta.url),size:100};
  for(const reason of ['PrlJob_GetResult: Invalid argument','PrlJob_GetRetCode: Invalid argument']){
    const attempts=[];
    const execute=(_,cmd)=>{
      if(!cmd.includes('Remove-Item -LiteralPath $d'))return 'completed';
      attempts.push(cmd);
      if(attempts.length===1)throw Error(reason);
    };
    testBundle(dev,bundle,execute);
    assert.equal(attempts.length,2);
    assert.equal(attempts[0],attempts[1]);
    assert.match(attempts[1],/Unrecognized QA folder/);
  }
});

test('an ownership mismatch or repeated cleanup error still fails Windows QA',()=>{
  const bundle={file:fileURLToPath(import.meta.url),size:100};
  for(const [reason,limit] of [['Unrecognized QA folder',1],['PrlJob_GetResult: Invalid argument',2]]){
    let attempts=0;
    const execute=(_,cmd)=>{
      if(!cmd.includes('Remove-Item -LiteralPath $d'))return 'completed';
      attempts++;
      throw Error(reason);
    };
    assert.throws(()=>testBundle(dev,bundle,execute),/Guest cleanup failed/);
    assert.equal(attempts,limit);
  }
});

// Covers: tests/parallels/run.cjs
// Covers: tests/parallels/run.cjs
test('a lost reply requires the exact stage marker from the same owned folder without rerunning it',()=>{
  const bundle={file:fileURLToPath(import.meta.url),size:100};
  for(const receipt of ['correct','missing','stale']){
    let marker,log,attempts=0;
    function execute(_,cmd){
      if(cmd.includes('tests/electron/packaged.test.cjs')){
        attempts++;
        marker=cmd.match(/STAGE_OK_[a-f0-9-]+/)[0];
        log=cmd.match(/stage-[a-f0-9-]+\.log/)[0];
        throw Error('PrlJob_GetRetCode: Invalid argument');
      }
      if(cmd.includes('Get-Content -LiteralPath $log')){
        assert.match(cmd,/Unrecognized QA folder/);
        assert.ok(cmd.includes(log));
        return 'output\n'+(receipt==='correct'?marker:receipt);
      }
      return 'complete';
    }
    const run=()=>testBundle(dev,bundle,execute);
    if(receipt==='correct')assert.equal(run().Desktop,'output');
    else assert.throws(run,/Missing Windows stage completion/);
    assert.equal(attempts,1);
  }
});

test('browser cleanup waits within the ownership guard before removing the run marker',()=>{
  const calls=[];
  const bundle={file:fileURLToPath(import.meta.url),size:100};
  testBundle(dev,bundle,(_,cmd)=>{calls.push(cmd);return 'completed';});
  const cleanup=calls.at(-1);
  const guard=cleanup.indexOf('Unrecognized QA folder');
  const browser=cleanup.indexOf("Join-Path $d 'browsers'");
  const remove=cleanup.indexOf('Remove-Item -LiteralPath $d');
  assert.ok(guard>=0&&guard<browser&&browser<remove);
  assert.match(cleanup.slice(browser,remove),/if\(\$n -eq 9\)\{throw\}\s+Start-Sleep -Seconds 2/);
});
