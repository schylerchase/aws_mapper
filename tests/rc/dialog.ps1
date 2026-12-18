$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$windowCode=@'
using System;
using System.Runtime.InteropServices;
public partial class MapperWindows {
 [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
 delegate bool Visitor(IntPtr h, IntPtr arg);
 [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent,Visitor callback,IntPtr arg);
 [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr child);
 [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr child);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr child);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,System.Text.StringBuilder name,int length);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, int msg, IntPtr size, string text);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, int msg, IntPtr size, System.Text.StringBuilder text);
 static string Class(IntPtr h) {
   var name=new System.Text.StringBuilder(256);
   GetClassName(h,name,256);
   return name.ToString();
 }
 [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h, int id);
 [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
 [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,uint msg,IntPtr w,IntPtr l);
 public static string ButtonLabel(IntPtr window,int id) {
   IntPtr button=GetDlgItem(window,id);
   if(button==IntPtr.Zero || Class(button)!="Button" || !IsWindowVisible(button))return "";
   var label=new System.Text.StringBuilder(128);
   SendMessage(button,13,new IntPtr(label.Capacity),label);
   return label.ToString().Replace("&","");
 }
 public static void Click(IntPtr window,int id,string label) {
   IntPtr button=GetDlgItem(window,id);
   RequireDialog(window);
   if(!IsControl(window,button)||ButtonLabel(window,id)!=label)
     throw new Exception("Dialog action no longer valid");
   if(!PostMessage(button,245,IntPtr.Zero,IntPtr.Zero))throw new Exception("Button invocation failed");
 }
 public static void ConfirmTask(IntPtr window,int id) {
   RequireDialog(window);
   if(!PostMessage(window,1126,new IntPtr(id),IntPtr.Zero))
     throw new Exception("Cannot confirm the expected dialog");
 }
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowLong(IntPtr h,int index);
 static bool WritableEdit(IntPtr h) {
   const int GWL_STYLE=-16, ES_READONLY=0x0800;
   return Class(h)=="Edit" && IsWindowVisible(h) && IsWindowEnabled(h) && (GetWindowLong(h,GWL_STYLE)&ES_READONLY)==0;
 }
 public static string Fields;
 public static IntPtr NameField(IntPtr window) {
   Fields="";
   var choices=new System.Collections.Generic.List<IntPtr>();
   EnumChildWindows(window,delegate(IntPtr h,IntPtr ignored) {
     if(!WritableEdit(h))return true;
     string tree="";
     for(IntPtr p=h;p!=IntPtr.Zero && p!=window;p=GetParent(p))tree+=Class(p)+":"+GetDlgCtrlID(p)+"/";
     Fields+=tree+" ";
     if(!tree.Contains("Search") && !tree.Contains("Address") &&
       (tree.Contains("ComboBox") || tree.StartsWith("Edit:1001/") || tree.StartsWith("Edit:1152/")))choices.Add(h);
     return true;
   },IntPtr.Zero);
   return choices.Count==1?choices[0]:IntPtr.Zero;
 }
}
'@
$helpers=foreach($name in 'owned-window.cs','filename.cs'){
  [IO.File]::ReadAllText((Join-Path (Get-Location).Path "tests\rc\$name"))
}
Add-Type -TypeDefinition ((@($windowCode)+$helpers) -join [Environment]::NewLine)
$auto=[System.Windows.Automation.AutomationElement]
$tree=[System.Windows.Automation.TreeScope]
$kind=$env:MAPPER_DIALOG
if($kind -eq 'update-ready'){ & (Join-Path (Get-Location).Path 'tests\rc\idle.ps1') }
$child=Get-CimInstance Win32_Process -Filter ("ParentProcessId="+[int]$env:MAPPER_LAUNCHER+" AND Name='AWS Network Mapper.exe'")
if(!$child -or @($child).Count -ne 1){throw 'Expected one child of tested portable launcher'}
if($child.ProcessId -ne [int]$env:MAPPER_CHILD_PID -or $child.ExecutablePath -ne $env:MAPPER_BINARY){
  throw 'Wrong Mapper child'
}
if($kind -eq 'measure'){
  if((Get-FileHash -LiteralPath $child.ExecutablePath -Algorithm SHA256).Hash -ne $env:MAPPER_CHILD){throw 'Wrong application'}
  $asar=Join-Path (Split-Path -LiteralPath $child.ExecutablePath) 'resources\app.asar'
  if((Get-FileHash -LiteralPath $asar -Algorithm SHA256).Hash -ne $env:MAPPER_ASAR){throw 'Wrong app.asar'}
}
$main=[IntPtr]([int64]$env:MAPPER_WINDOW)
[MapperWindows]::Bind($main,$child.ProcessId)
function Wait-Ready {
  $watch=[Diagnostics.Stopwatch]::StartNew()
  do{
    if([MapperWindows]::Ready()){return}
    Start-Sleep -Milliseconds 100
  }while($watch.ElapsedMilliseconds -lt 2500)
  throw 'Mapper still blocked by a dialog'
}
if($kind -in @('ready','update-ready','measure','clear')){
  Wait-Ready
  if($kind -in @('measure','clear')){[MapperWindows]::GetDpiForWindow($main)}
  exit 0
}
$expected=@{
  update='Updating AWS Mapper'
  folder='Select AWS Export Folder'
  open='Open Project'
  cancel='Open Project'
  overwrite='Save Project'
  save='Export'
}
if(!$expected.ContainsKey($kind)){throw 'Unknown dialog action'}
function FindDialog([string]$title,[IntPtr]$previous=[IntPtr]::Zero){
  $watch=[Diagnostics.Stopwatch]::StartNew()
  do {
    $handle=[MapperWindows]::SelectDialog($title,$previous)
    if($handle -ne [IntPtr]::Zero){
      $item=$auto::FromHandle($handle)
      ConfirmOwner $item
      if($item.Current.Name -cne $title){throw 'Dialog title differs from its window'}
      return $item
    }
    Start-Sleep -Milliseconds 100
  }while($watch.ElapsedMilliseconds -lt 14000)
  throw "No owned Mapper dialog for $kind ($title)"
}
function ConfirmOwner($win){
  if($win.Current.ProcessId -ne $child.ProcessId -or $win.Current.ClassName -ne '#32770'){throw 'Wrong dialog owner'}
  [MapperWindows]::RequireDialog([IntPtr]$win.Current.NativeWindowHandle)
}
function DialogText($win){
  $items=$win.FindAll($tree::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
  ($items | ForEach-Object {$_.Current.Name}) -join ' '
}
function Get-DialogAction($win,$label){
  $cond=New-Object System.Windows.Automation.PropertyCondition($auto::ControlTypeProperty,[System.Windows.Automation.ControlType]::Button)
  $buttons=@($win.FindAll($tree::Descendants,$cond) | Where-Object {
    $_.Current.IsEnabled -and !$_.Current.IsOffscreen -and $_.Current.Name -match $label
  })
  if($buttons.Count -gt 1){throw 'Ambiguous dialog button'}
  if(!$buttons.Count){return}
  $button=$buttons[0]
  if($button.Current.ProcessId -ne $child.ProcessId -or !$button.Current.IsEnabled){throw 'Invalid dialog button'}
  $action=$null
  if($button.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$action)){
    return $action
  }
}
function InvokeButton($win,$id){
  $label=if($id -eq 2){'^Cancel$'}elseif($id -eq 6){'^Yes$'}elseif($kind -eq 'folder'){'^(Select Folder|Open)$'}
    elseif($kind -eq 'update'){'^OK$'}elseif($kind -eq 'open'){'^Open$'}else{'^Save$'}
  $window=[IntPtr]$win.Current.NativeWindowHandle
  $action=Get-DialogAction $win $label
  if($action){
    ConfirmOwner $win
    $action.Invoke()
    return
  }
  $title=[MapperWindows]::ButtonLabel($window,$id)
  if(!$title){
    Start-Sleep -Milliseconds 450
    ConfirmOwner $win
    $title=[MapperWindows]::ButtonLabel($window,$id)
  }
  if($title -match $label){
    ConfirmOwner $win
    [MapperWindows]::Click($window,$id,$title)
    return
  }
  $task=($id -eq 6 -and $kind -eq 'overwrite') -or ($id -eq 1 -and $kind -eq 'update')
  if($task -and !$title){
    ConfirmOwner $win
    [MapperWindows]::ConfirmTask($window,$id)
    return
  }
  throw "Expected action $label for $kind. Standard label: $title"
}
$dialog=FindDialog ($expected[$kind])
if($kind -eq 'cancel'){InvokeButton $dialog 2;Wait-Ready;exit 0}
if($kind -eq 'update'){
  if((DialogText $dialog) -notmatch 'portable copy.*replace the EXE'){throw 'Wrong portable update message'}
  InvokeButton $dialog 1
  Wait-Ready
  exit 0
}
$target=[IO.Path]::GetFullPath($env:MAPPER_TARGET)
$prefix=[IO.Path]::GetFullPath((Get-Location).Path)+'\'
if(!$target.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)){throw 'Outside fixture directory'}
function Select-NamePattern($items){
  $usable=@(foreach($item in $items){
    $info=$item.Current
    if(!$info.IsEnabled -or $info.IsOffscreen -or $info.ControlType -ne [System.Windows.Automation.ControlType]::Edit){continue}
    if($info.Name -notmatch '^(Folder|File name):?$' -and $info.AutomationId -notin @('1001','1148','1152','FileNameControlHost')){continue}
    $value=$null
    if($item.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$value) -and
       $value.Current.IsReadOnly -eq $false){$value}
  })
  if($usable.Count -eq 1){return $usable[0]}
}
function SetNameField {
  $deadline=[DateTime]::UtcNow.AddSeconds(6)
  do {
    ConfirmOwner $dialog
    $field=[MapperWindows]::NameField([IntPtr]$dialog.Current.NativeWindowHandle)
    if($field -ne [IntPtr]::Zero){
      ConfirmOwner $dialog
      [MapperWindows]::Fill([IntPtr]$dialog.Current.NativeWindowHandle,$field,$child.ProcessId,$target)
      return
    }
    $edits=$dialog.FindAll($tree::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
    $value=Select-NamePattern @($edits | Where-Object {$_.Current.ProcessId -eq $child.ProcessId})
    if($value){
      ConfirmOwner $dialog
      $value.SetValue($target)
      if($value.Current.Value -ne $target){throw 'Picker value differs'}
      return
    }
    Start-Sleep -Milliseconds 150
  }while([DateTime]::UtcNow -lt $deadline)
  $classes=$edits | ForEach-Object {$_.Current.ClassName} | Sort-Object -Unique
  throw "Missing name field in $kind dialog: $([MapperWindows]::Fields) $classes"
}
SetNameField
$dialogHandle=[IntPtr]$dialog.Current.NativeWindowHandle
InvokeButton $dialog 1
if($kind -eq 'overwrite'){
  Start-Sleep -Milliseconds 500
  $confirm=FindDialog 'Confirm Save As' ([IntPtr]$dialogHandle)
  if((DialogText $confirm) -notmatch 'reopened\.awsmap'){throw 'Wrong overwrite prompt'}
  if([IO.Path]::GetFileName($target) -ne 'reopened.awsmap'){throw 'Unexpected overwrite target'}
  if((Get-Content -LiteralPath $target -Raw) -cne 'x'){throw 'Unexpected overwrite contents'}
  InvokeButton $confirm 6
}
Wait-Ready
