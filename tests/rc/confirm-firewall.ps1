$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class FirewallDialog {
  delegate bool Visitor(IntPtr h,IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumThreadWindows(uint thread,Visitor visit,IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent,Visitor visit,IntPtr data);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,System.Text.StringBuilder name,int len);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr w,System.Text.StringBuilder text);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
  [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent,IntPtr h);
  static string ClassName(IntPtr h) {
    var name=new System.Text.StringBuilder(128);
    GetClassName(h,name,name.Capacity);
    return name.ToString();
  }
  public static IntPtr[] Find(IntPtr main,uint pid) {
    var found=new System.Collections.Generic.List<IntPtr>();
    using(var process=System.Diagnostics.Process.GetProcessById((int)pid)) {
      foreach(System.Diagnostics.ProcessThread thread in process.Threads) {
        EnumThreadWindows((uint)thread.Id,delegate(IntPtr h,IntPtr ignored) {
          if(Owns(main,h,pid) && ClassName(h)=="#32770")found.Add(h);
          return true;
        },IntPtr.Zero);
      }
    }
    return found.ToArray();
  }
  static string ButtonLabel(IntPtr h) {
    var name=new System.Text.StringBuilder(128);
    SendMessage(h,13,new IntPtr(name.Capacity),name);
    return name.ToString().Replace("&","").Trim();
  }
  public static void Answer(IntPtr main,IntPtr dialog,uint pid,bool accept) {
    if(!Owns(main,dialog,pid))throw new InvalidOperationException("Mapper dialog owner changed");
    var buttons=new System.Collections.Generic.List<IntPtr>();
    EnumChildWindows(dialog,delegate(IntPtr h,IntPtr ignored) {
      if(Matches(h,pid) && IsWindowEnabled(h) && ClassName(h)=="Button") {
        var text=ButtonLabel(h);
        if(accept ? text=="OK" || text=="Yes" : text=="Cancel" || text=="No")buttons.Add(h);
      }
      return true;
    },IntPtr.Zero);
    if(buttons.Count!=1)throw new InvalidOperationException("Matching native button count: "+buttons.Count);
    var button=buttons[0];
    if(!Owns(main,dialog,pid) || !IsChild(dialog,button) || !Matches(button,pid) || !IsWindowEnabled(button))
      throw new InvalidOperationException("Mapper button owner changed");
    if(!PostMessage(button,245,IntPtr.Zero,IntPtr.Zero))throw new InvalidOperationException("Button invocation failed");
  }
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint cmd);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  public static bool Matches(IntPtr h,uint process) {
    uint owner;
    return h!=IntPtr.Zero && GetWindowThreadProcessId(h,out owner)!=0 && owner==process && IsWindowVisible(h);
  }
  public static bool Owns(IntPtr parent,IntPtr dialog,uint process) {
    return Matches(parent,process) && Matches(dialog,process) && GetWindow(dialog,4)==parent &&
      !IsWindowEnabled(parent) && IsWindowEnabled(dialog);
  }
}
'@
$child=Get-CimInstance Win32_Process -Filter ("ProcessId="+[int]$env:MAPPER_CHILD_PID)
if (!$child -or $child.ParentProcessId -ne [int]$env:MAPPER_LAUNCHER -or
    $child.ExecutablePath -ne $env:MAPPER_BINARY) { throw 'Unexpected Mapper process' }
$main=[IntPtr]([int64]$env:MAPPER_WINDOW)
if ($env:MAPPER_ANSWER -notin @('cancel','accept')) { throw 'Invalid response' }
$accept=$env:MAPPER_ANSWER -eq 'accept'
$auto=[System.Windows.Automation.AutomationElement]
$scope=[System.Windows.Automation.TreeScope]
$until=[DateTime]::UtcNow.AddSeconds(5)
do {
  $handles=@([FirewallDialog]::Find($main,$child.ProcessId))
  if ($handles.Count) { break }
  Start-Sleep -Milliseconds 100
} while ([DateTime]::UtcNow -lt $until)
if ($handles.Count -ne 1) { throw 'Expected one owned firewall dialog' }
$dialog=$auto::FromHandle($handles[0])
$items=$dialog.FindAll($scope::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
$labels=@($items | ForEach-Object { $_.Current.Name.Trim() })
if ($labels -notcontains 'Reset all 1 firewall edits?') { throw 'Unexpected firewall prompt' }
[FirewallDialog]::Answer($main,$handles[0],$child.ProcessId,$accept)
$until=[DateTime]::UtcNow.AddSeconds(5)
do {
  if (![FirewallDialog]::Matches($main,$child.ProcessId)) { throw 'Missing original Mapper window' }
  if ([FirewallDialog]::IsWindowEnabled($main)) { Write-Output 'Mapper enabled'; exit 0 }
  Start-Sleep -Milliseconds 100
} while ([DateTime]::UtcNow -lt $until)
throw 'Mapper remained disabled after the firewall confirmation'
