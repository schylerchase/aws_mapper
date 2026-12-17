$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class MapperWindows {
 [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
 [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint size, time; }
 [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput info);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint process);
 public static string FocusBlock="no matching window";
 static bool Blocked(string reason) { FocusBlock=reason; return false; }
 public static bool CanRequestFocus(IntPtr window,uint expectedProcess) {
   uint process;
   var info=new LastInput { size=(uint)Marshal.SizeOf(typeof(LastInput)) };
   if(!(GetWindowThreadProcessId(window,out process)!=0 && process==expectedProcess))return Blocked("owner mismatch");
   if(!IsWindowEnabled(window))return Blocked("window disabled");
   if(!IsWindowVisible(window))return Blocked("window hidden");
   if(!GetLastInputInfo(ref info))return Blocked("input status unavailable");
   bool idle=unchecked(Environment.TickCount-(int)info.time)>=2000;
   FocusBlock=idle?"waiting for foreground":"recent input";
   return idle;
 }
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
   if(window!=GetForegroundWindow()||!IsWindowEnabled(button)||ButtonLabel(window,id)!=label)
     throw new Exception("Dialog action no longer valid");
   if(!PostMessage(button,245,IntPtr.Zero,IntPtr.Zero))throw new Exception("Button invocation failed");
 }
 public static void ConfirmTask(IntPtr window,int id) {
   if(window!=GetForegroundWindow() || !PostMessage(window,1126,new IntPtr(id),IntPtr.Zero))
     throw new Exception("Cannot confirm the expected dialog");
 }
 [DllImport("user32.dll")] static extern IntPtr GetMenu(IntPtr window);
 [DllImport("user32.dll")] static extern IntPtr GetSubMenu(IntPtr menu,int index);
 [DllImport("user32.dll")] static extern uint GetMenuItemID(IntPtr menu,int index);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetMenuString(IntPtr menu,uint item,System.Text.StringBuilder text,int size,uint flags);
 [DllImport("user32.dll")] static extern void keybd_event(byte key,byte code,uint flags,UIntPtr info);
 public static bool OpenUpdate(IntPtr window) {
   if(window!=GetForegroundWindow())throw new Exception("Mapper lost focus");
   IntPtr menu=GetMenu(window);
   if(menu==IntPtr.Zero){
     keybd_event(18,56,0,UIntPtr.Zero);
     keybd_event(18,56,2,UIntPtr.Zero);
     return false;
   }
   var sub=GetSubMenu(menu,3);
   var text=new System.Text.StringBuilder(256);
   GetMenuString(sub,2,text,256,1024);
   if(!text.ToString().Replace("&","").StartsWith("Check for Updates"))throw new Exception("Unexpected menu");
   if(!PostMessage(window,273,new IntPtr(GetMenuItemID(sub,2)),IntPtr.Zero))throw new Exception("Cannot choose update");
   return true;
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
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, int msg, IntPtr size, IntPtr extra);
 public static void Fill(IntPtr field,string target) {
   if(!WritableEdit(field))throw new Exception("Filename field is no longer writable");
   SendMessage(GetParent(field),40,field,new IntPtr(1));
   SendMessage(field,12,IntPtr.Zero,"");
   foreach(char value in target) SendMessage(field,258,new IntPtr(value),IntPtr.Zero);
   var text=new System.Text.StringBuilder(4096);
   SendMessage(field,13,new IntPtr(text.Capacity),text);
   if(text.ToString()!=target) throw new Exception("Windows did not populate the selected name");
 }
}
'@
$auto=[System.Windows.Automation.AutomationElement]
$tree=[System.Windows.Automation.TreeScope]
$kind=$env:MAPPER_DIALOG
# Startup can take long enough for the user to return after the stage-level idle check.
if($kind -eq 'update'){ & (Join-Path (Get-Location).Path 'tests\rc\idle.ps1') }
$child=Get-CimInstance Win32_Process -Filter ("ParentProcessId="+[int]$env:MAPPER_LAUNCHER+" AND Name='AWS Network Mapper.exe'") |
  Select-Object -First 1
if(!$child){throw 'Missing child of tested portable launcher'}
if($kind -eq 'measure'){
  if((Get-FileHash -LiteralPath $child.ExecutablePath -Algorithm SHA256).Hash -ne $env:MAPPER_CHILD){throw 'Wrong application'}
  $asar=Join-Path (Split-Path -LiteralPath $child.ExecutablePath) 'resources\app.asar'
  if((Get-FileHash -LiteralPath $asar -Algorithm SHA256).Hash -ne $env:MAPPER_ASAR){throw 'Wrong app.asar'}
}
$owner=Get-Process -Id $child.ProcessId
$filter=New-Object System.Windows.Automation.PropertyCondition($auto::ProcessIdProperty,[int]$child.ProcessId)
function OwnedWindows {
  $auto::RootElement.FindAll($tree::Children,$filter)
}
function Select-MapperWindow($windows,[IntPtr]$handle,[int]$expectedProcess){
  if($handle -eq [IntPtr]::Zero){return}
  $matchesByHandle=@($windows | Where-Object {
    $_.Current.ProcessId -eq $expectedProcess -and
    $_.Current.ClassName -like 'Chrome_WidgetWin*' -and
    !$_.Current.IsOffscreen -and
    [IntPtr]$_.Current.NativeWindowHandle -eq $handle
  })
  if($matchesByHandle.Count -eq 1){return $matchesByHandle[0]}
}
function Wait-MapperWindow([int]$timeoutMs=4000){
  $until=[DateTime]::UtcNow.AddMilliseconds($timeoutMs)
  $requested=[IntPtr]::Zero
  $accepted=$false
  do {
    $verifyRequest=$false
    $owner.Refresh()
    if($owner.HasExited){throw "Mapper exited during $kind"}
    $handle=$owner.MainWindowHandle
    if($requested -ne [IntPtr]::Zero -and $handle -ne $requested){throw 'Mapper window changed during focus request'}
    $windows=@(OwnedWindows)
    if($windows | Where-Object {$_.Current.ClassName -eq '#32770'}){throw 'Unexpected native dialog'}
    $main=Select-MapperWindow $windows $handle $child.ProcessId
    if($main){
      if($kind -in @('measure','clear')){return $main}
      if([MapperWindows]::GetForegroundWindow() -eq $handle){return $main}
      if($requested -eq [IntPtr]::Zero -and [MapperWindows]::CanRequestFocus($handle,$child.ProcessId)){
        $requested=$handle
        $accepted=[MapperWindows]::SetForegroundWindow($handle)
        $verifyRequest=$true
        continue
      }
    }
    Start-Sleep -Milliseconds 100
  }while($verifyRequest -or [DateTime]::UtcNow -lt $until)
  $sent=$requested -ne [IntPtr]::Zero
  throw "Mapper window unavailable during $kind. Main visible: $([bool]$main), focus requested: $sent, accepted: $accepted. Block: $([MapperWindows]::FocusBlock). No input sent."
}
function FindDialog {
  $until=[DateTime]::UtcNow.AddSeconds(14)
  do {
    $handle=[MapperWindows]::GetForegroundWindow()
    if($handle -ne [IntPtr]::Zero){
      $item=$auto::FromHandle($handle)
      if($item.Current.ProcessId -eq $child.ProcessId -and $item.Current.ClassName -eq '#32770'){return $item}
    }
    Start-Sleep -Milliseconds 100
  }while([DateTime]::UtcNow -lt $until)
  $classes=OwnedWindows | ForEach-Object {$_.Current.ClassName}
  throw "No owned $kind dialog. App windows: $classes; foreground belongs to app: $($item.Current.ProcessId -eq $child.ProcessId)"
}
function ConfirmFocus($win){
  if([MapperWindows]::GetForegroundWindow() -ne [IntPtr]$win.Current.NativeWindowHandle){
    throw "Mapper lost focus during $kind on $($win.Current.ClassName). Input stopped."
  }
  if($win.Current.ProcessId -ne $child.ProcessId){throw 'Different process owns the dialog'}
}
function InvokeButton($win,$id){
  $cond=New-Object System.Windows.Automation.PropertyCondition($auto::ControlTypeProperty,[System.Windows.Automation.ControlType]::Button)
  $label=if($id -eq 2){'^Cancel$'}elseif($id -eq 6){'^Yes$'}elseif($kind -eq 'folder'){'^(Select Folder|Open)$'}
    elseif($kind -eq 'update'){'^OK$'}elseif($kind -eq 'open'){'^Open$'}else{'^Save$'}
  $window=[IntPtr]$win.Current.NativeWindowHandle
  $title=[MapperWindows]::ButtonLabel($window,$id)
  if(!$title){
    Start-Sleep -Milliseconds 450
    ConfirmFocus $win
    $title=[MapperWindows]::ButtonLabel($window,$id)
  }
  if($title -match $label){
    ConfirmFocus $win
    [MapperWindows]::Click($window,$id,$title)
    return
  }
  $buttons=@($win.FindAll($tree::Descendants,$cond) | Where-Object {
    $_.Current.IsEnabled -and $_.Current.Name -match $label
  })
  if($buttons.Count -ne 1){
    $names=$win.FindAll($tree::Descendants,$cond) | Where-Object {$_.Current.AutomationId -in @('1','2','6')} | ForEach-Object {$_.Current.Name}
    $task=($id -eq 6 -and $kind -eq 'overwrite') -or ($id -eq 1 -and $kind -eq 'update')
    if($task -and !$buttons.Count){
      ConfirmFocus $win
      [MapperWindows]::ConfirmTask($window,$id)
      return
    }
    throw "Expected action $label for $kind, found $($buttons.Count). Standard labels: $title $names"
  }
  $button=$buttons[0]
  ConfirmFocus $win
  $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
}
if($kind -eq 'focus'){
  ConfirmFocus (Wait-MapperWindow)
  exit 0
}
if($kind -eq 'measure' -or $kind -eq 'clear'){
  $main=Wait-MapperWindow
  [MapperWindows]::GetDpiForWindow([IntPtr]$main.Current.NativeWindowHandle)
  exit 0
}
if($kind -eq 'update'){
  $main=Wait-MapperWindow
  ConfirmFocus $main
  Add-Type -AssemblyName System.Windows.Forms
  if(![MapperWindows]::OpenUpdate([IntPtr]$main.Current.NativeWindowHandle)){
    foreach($key in @('{RIGHT}','{RIGHT}','{RIGHT}','{DOWN}','{END}','{ENTER}')){
      Start-Sleep -Milliseconds 300
      $focused=$auto::FromHandle([MapperWindows]::GetForegroundWindow())
      if($focused.Current.ProcessId -ne $child.ProcessId){throw 'Mapper lost menu focus'}
      [System.Windows.Forms.SendKeys]::SendWait($key)
    }
  }
}
$dialog=FindDialog
ConfirmFocus $dialog
if($kind -eq 'cancel'){InvokeButton $dialog 2;exit 0}
if($kind -eq 'update'){
  if($dialog.Current.Name -ne 'Updating AWS Mapper'){throw 'Wrong update dialog'}
  $label=$dialog.FindAll($tree::Descendants,[System.Windows.Automation.Condition]::TrueCondition) |
    ForEach-Object {$_.Current.Name}
  if(($label -join ' ') -notmatch 'portable copy.*replace the EXE'){throw 'Wrong portable update message'}
  InvokeButton $dialog 1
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
    ConfirmFocus $dialog
    $field=[MapperWindows]::NameField([IntPtr]$dialog.Current.NativeWindowHandle)
    if($field -ne [IntPtr]::Zero){
      ConfirmFocus $dialog
      [MapperWindows]::Fill($field,$target)
      return
    }
    $edits=$dialog.FindAll($tree::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
    $value=Select-NamePattern $edits
    if($value){
      ConfirmFocus $dialog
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
InvokeButton $dialog 1
if($kind -eq 'overwrite'){
  Start-Sleep -Milliseconds 500
  $confirm=FindDialog
  if($confirm.Current.Name -notmatch 'Confirm Save As'){throw 'Missing overwrite prompt'}
  if([IO.Path]::GetFileName($target) -ne 'reopened.awsmap'){throw 'Unexpected overwrite target'}
  if((Get-Content -LiteralPath $target -Raw) -cne 'x'){throw 'Unexpected overwrite contents'}
  InvokeButton $confirm 6
}
