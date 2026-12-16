import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import vm from 'node:vm';

const require=createRequire(import.meta.url);
const source=file=>readFileSync('tests/rc/'+file,'utf8').replaceAll('\r\n','\n');

function dialogWithRecorder(events){
  function execFile(program,args,options,done){
    events.push(options.env.MAPPER_DIALOG);
    done(null,{stdout:''});
  }
  const sandbox={module:{},__dirname:resolve('tests/rc'),process:{env:{}},
    require:id=>id==='node:child_process'?{execFile}:require(id)};
  vm.runInNewContext(source('windows.cjs'),sandbox);
  return sandbox.module.exports.dialog;
}

// Covers: tests/rc/windows.cjs
test('update menu waits for the app to come forward and never acts after a rejected focus request',async()=>{
  const events=[];
  const dialog=dialogWithRecorder(events);
  const session={launcher:{pid:44},page:{waitForFunction:async()=>{}},check:()=>events.push('checked')};
  let release;
  const pending=dialog(session,()=>new Promise(resolve=>{release=resolve}),'update');
  await Promise.resolve();
  assert.deepEqual(events,[]);
  release();
  await pending;
  assert.deepEqual(events,['update','checked']);
  await assert.rejects(dialog(session,async()=>{throw Error('focus lost')},'update'),/focus lost/);
  assert.deepEqual(events,['update','checked']);
});

// Covers: tests/rc/dialog.ps1
test('the visible window must match the tested app and exact Windows handle',()=>{
  const ps=source('dialog.ps1');
  const select=ps.slice(ps.indexOf('function Select-MapperWindow'),ps.indexOf('function Wait-MapperWindow'));
  assert.match(ps,/GetForegroundWindow\(\)\}\n    \$main=Select-MapperWindow \(OwnedWindows\) \$handle \$child\.ProcessId/);
  assert.match(ps,/\$main=Wait-MapperWindow\s+ConfirmFocus \$main[\s\S]*::OpenUpdate/);
  assert.match(ps,/\$handle=\$owner\.MainWindowHandle/);
  assert.match(select,/!\$_\.Current\.IsOffscreen/);
  if(process.platform!=='win32')return;
  const script=[
    "$ErrorActionPreference='Stop'",select,
    'function Window($id,$proc,$hidden,$class){',
    '  [pscustomobject]@{Current=[pscustomobject]@{ProcessId=$proc;ClassName=$class;IsOffscreen=$hidden;NativeWindowHandle=$id}}',
    '}',
    "$hidden=Window 11 44 $true 'Chrome_WidgetWin_1'",
    "$active=Window 22 44 $false 'Chrome_WidgetWin_1'",
    "$foreign=Window 33 55 $false 'Chrome_WidgetWin_1'",
    "$dialog=Window 45 44 $false '#32770'",
    '$list=@($hidden,$foreign,$dialog,$active)',
    'if((Select-MapperWindow $list 22 44) -ne $active){throw "Wrong visible window"}',
    'foreach($id in 0,11,33,45,99){if(Select-MapperWindow $list $id 44){throw "Unsafe handle"}}',
    'if(Select-MapperWindow ($list+@($active)) 22 44){throw "Ambiguous window"}'
  ].join('\n');
  const run=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {timeout:15000,windowsHide:true,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
});
