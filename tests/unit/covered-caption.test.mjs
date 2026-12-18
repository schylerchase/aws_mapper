import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

const source=readFileSync('tests/rc/caption-focus.cs','utf8').replaceAll('\r\n','\n');
const logic=source.slice(source.indexOf(' const uint KeepBoundsAndFocus'),source.indexOf(' public static void ClickCaption'));
const fixture=String.raw`
using System;
public class CaptionProbe {
  struct Point {}
  static string mode,actions;
  static bool raised;
  static Point? FindCaption(IntPtr w){
    if(mode=="visible" || (raised && mode!="blocked"))return new Point();
    return null;
  }
  static int GetWindowLong(IntPtr w,int index){return mode=="already"?8:0;}
  static uint GetWindowThreadProcessId(IntPtr w,out uint pid){pid=mode=="changed"?8u:7u;return 1;}
  static IntPtr GetForegroundWindow(){return new IntPtr(22);}
  static void VerifyIdle(IntPtr w,uint pid,IntPtr other){
    if(mode=="busy")throw new Exception("busy");
  }
  static void ActivateCaption(IntPtr w,uint pid,IntPtr other,Point point){
    if(mode=="changed" || mode=="lost")throw new Exception("lost");
    actions+="click ";
  }
  static bool SetWindowPos(IntPtr w,IntPtr after,int x,int y,int width,int height,uint flags){
    if(w.ToInt32()!=22 || flags!=0x213 || x!=0 || y!=0 || width!=0 || height!=0)throw new Exception("wrong target");
    raised=after.ToInt32()==-1;
    actions+=raised?"raise ":"restore ";
    return mode!="denied";
  }
  public static string Run(string sample){
    mode=sample;actions="";raised=false;
    try{ExposeCaption(new IntPtr(22),7,new IntPtr(33));}
    catch(Exception){actions+="failed";}
    return actions.Trim();
  }
`;

// Covers: tests/rc/caption-focus.cs tests/rc/dialog.ps1
test('only an obscured, idle Mapper can be raised and its original window order is restored',()=>{
  assert.match(source,/VerifyIdle\(window,pid,foreground\);\s+if\(!SetWindowPos/);
  assert.match(source,/finally[\s\S]*owner==pid[\s\S]*new IntPtr\(-2\)/);
  assert.match(source,/VerifyIdle\(window,pid,foreground\);\s+if\(!SetCursorPos/);
  assert.match(readFileSync('tests/rc/dialog.ps1','utf8'),/raised=\$\(\[MapperWindows\]::RaisedCaption\)/);
  if(process.platform!=='win32')return;
  const script=[
    "$ErrorActionPreference='Stop'","Add-Type -TypeDefinition @'",fixture,logic,'}',"'@",
    "foreach($item in 'visible','covered','blocked','busy','already','lost','denied','changed'){[CaptionProbe]::Run($item)}"
  ].join('\n');
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {timeout:15000,windowsHide:true,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(result.stdout.trim().split(/\r?\n/),[
    'click','raise click restore','raise restore failed','failed','failed',
    'raise restore failed','raise failed','raise failed'
  ]);
});
