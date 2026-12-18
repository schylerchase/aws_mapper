import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

const source=readFileSync('tests/rc/owned-window.cs','utf8').replaceAll('\r\n','\n');

// Replace only Windows queries. Exercise the same selection and pre-input checks as dialog.ps1.
const fixture=String.raw`
using System;
public partial class MapperWindows {
  delegate bool Visitor(IntPtr h,IntPtr arg);
  static IntPtr root=new IntPtr(11),save=new IntPtr(22),confirm=new IntPtr(33);
  static string mode;
  static bool enumerated;
  static uint GetWindowThreadProcessId(IntPtr h,out uint pid) {
    pid=processId;
    if(mode=="foreign" && h==save)pid++;
    if(mode=="lost" && h==root)pid++;
    return 1;
  }
  static bool IsWindowVisible(IntPtr h) { return mode!="hidden"||h!=save; }
  static bool IsWindowEnabled(IntPtr h) {
    if(h==root)return mode=="none";
    return h!=save || (mode!="disabled" && mode!="nested");
  }
  static string Class(IntPtr h) {return h==root?"Chrome_WidgetWin_1":"#32770";}
  static bool IsChild(IntPtr parent,IntPtr h) {return false;}
  static IntPtr GetWindow(IntPtr h,int command) {
    if(command!=4 || mode=="unowned")return IntPtr.Zero;
    if(mode=="nested" && h==confirm)return save;
    return root;
  }
  static int GetWindowText(IntPtr h,System.Text.StringBuilder text,int len) {
    text.Append(mode=="renamed"?"Other":h==confirm?"Confirm Save As":"Save Project");
    return text.Length;
  }
  static bool EnumThreadWindows(uint thread,Visitor visit,IntPtr arg) {
    if(enumerated || mode=="none")return true;
    enumerated=true;
    if(mode!="replaced")visit(save,arg);
    if(mode=="duplicate"||mode=="nested"||mode=="replaced")visit(confirm,arg);
    return true;
  }
  static void Change(string state) { mode=state; enumerated=false; }
  public static string Probe(string before,string after) {
    main=selected=IntPtr.Zero;
    Change(before);
    try {
      Bind(root,(uint)System.Diagnostics.Process.GetCurrentProcess().Id);
      if(before=="none")return Ready()?"ready":"blocked";
      string title=before=="nested"?"Confirm Save As":"Save Project";
      var h=SelectDialog(title,before=="previous"?save:IntPtr.Zero);
      if(h==IntPtr.Zero)return "wait";
      Change(after);
      RequireDialog(h);
      return "selected "+h;
    } catch(Exception e) {return e.Message;}
  }
`;

const cases=[
  ['none','none','ready'],['save','save','selected 22'],['nested','nested','selected 33'],
  ...['hidden','disabled','foreign','previous'].map(state=>[state,state,'wait']),
  ...['duplicate','unowned'].map(state=>[state,state,'Ambiguous or unrelated Mapper dialog']),
  ['renamed','renamed','Unexpected Mapper dialog, expected Save Project'],
  ['save','lost','Verified Mapper window disappeared'],
  ['save','unowned','Ambiguous or unrelated Mapper dialog'],
  ...['renamed','replaced','foreign','hidden','disabled'].map(state=>['save',state,'Mapper dialog changed before input'])
];

// Covers: tests/rc/owned-window.cs tests/rc/window-focus.cs tests/rc/dialog.ps1
test('only an enabled dialog still owned by the verified Mapper window can receive input',()=>{
  const logic=source.slice(source.indexOf(' static IntPtr main,selected;'));
  assert.match(logic,/GetWindow\(h,GW_OWNER\)/);
  assert.match(logic,/h!=selected\|\|SingleDialog\(\)!=h\|\|Title\(h\)!=expected/);
  assert.doesNotMatch(logic,/DllImport|ForegroundWindow|SendMessage/);
  if(process.platform!=='win32')return;
  const probes=cases.map(([before,after])=>"[MapperWindows]::Probe('"+before+"','"+after+"')");
  const script=["$ErrorActionPreference='Stop'","Add-Type -TypeDefinition @'",fixture,logic,"'@",...probes].join('\n');
  const run=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {windowsHide:true,timeout:15000,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr||run.error?.message);
  assert.deepEqual(run.stdout.trim().split(/\r?\n/),cases.map(item=>item[2]));
});
