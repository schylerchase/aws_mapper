import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import {test} from 'node:test';

const file=fs.readFileSync('tests/rc/filename.cs','utf8');
const dialog=fs.readFileSync('tests/rc/dialog.ps1','utf8');
const fixture=String.raw`
public partial class MapperWindows {
  static string scenario,content;
  static int writes,reads;
  static void RequireDialog(IntPtr dialog){
    if(dialog.ToInt32()!=22 || scenario=="other")throw new Exception("Unowned dialog");
  }
  static bool IsControl(IntPtr dialog,IntPtr field){return scenario!="foreign";}
  static bool WritableEdit(IntPtr h){return scenario!="locked";}
  static IntPtr NameField(IntPtr h){return new IntPtr(scenario=="replaced"?88:33);}
  static uint GetWindowThreadProcessId(IntPtr h,out uint pid){
    pid=scenario=="wrong" && h.ToInt32()==33?5u:4u;return 1;
  }
  static IntPtr SendMessage(IntPtr h,int msg,IntPtr size,string text){
    if(msg!=12||h.ToInt32()!=33||text!="A folder/test 1.htm")throw new Exception("Wrong edit");
    content=text;writes++;
    return scenario=="reject"?IntPtr.Zero:new IntPtr(1);
  }
  static IntPtr SendMessage(IntPtr h,int msg,IntPtr size,System.Text.StringBuilder text){
    if(msg!=13||h.ToInt32()!=33)throw new Exception("Wrong read");
    reads++;
    text.Append(scenario=="late"&&reads==2?"reset":content);
    return new IntPtr(text.Length);
  }
  public static string Probe(string mode){
    scenario=mode;writes=0;reads=0;
    try{Fill(new IntPtr(22),new IntPtr(33),4,"A folder/test 1.htm");}
    catch(Exception){return "blocked "+writes+" "+reads;}
    return "pass "+writes+" "+reads;
  }
}
`;

// Covers: tests/rc/filename.cs tests/rc/dialog.ps1
test('the real picker requires the exact stable path before Save and never retypes a rejected value',()=>{
  assert.match(dialog,/\[MapperWindows\]::Fill\(\[IntPtr\]\$dialog\.Current\.NativeWindowHandle,\$field,\$child\.ProcessId,\$target\)/);
  assert.doesNotMatch(dialog+file,/SendMessage\(field,258|SendMessage\(GetParent\(field\),40/);
  assert.equal((file.match(/SendMessage\(field,12,/g)||[]).length,1);
  assert.match(file,/RequireDialog\(dialog\)[\s\S]*!IsControl\(dialog,field\)[\s\S]*NameField\(dialog\)!=field/);
  if(process.platform!=='win32')return;
  const script=[
    "$ErrorActionPreference='Stop'","Add-Type -TypeDefinition @'",'using System;',file,fixture,"'@",
    "foreach($item in 'normal','wrong','locked','other','foreign','replaced','reject','late'){[MapperWindows]::Probe($item)}"
  ].join('\n');
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {timeout:15000,windowsHide:true,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(result.stdout.trim().split(/\r?\n/),[
    'pass 1 2','blocked 0 0','blocked 0 0','blocked 0 0','blocked 0 0','blocked 0 0','blocked 1 0','blocked 1 2'
  ]);
});
