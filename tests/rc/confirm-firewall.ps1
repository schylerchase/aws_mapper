$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class FirewallDialog {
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
$allowed=if ($env:MAPPER_ANSWER -eq 'accept') { @('OK','Yes') } else { @('Cancel','No') }
$auto=[System.Windows.Automation.AutomationElement]
$scope=[System.Windows.Automation.TreeScope]
$owner=New-Object System.Windows.Automation.PropertyCondition($auto::ProcessIdProperty,[int]$child.ProcessId)

function Get-FirewallDialog {
  $auto::RootElement.FindAll($scope::Children,$owner) | Where-Object {
    $_.Current.ClassName -eq '#32770' -and !$_.Current.IsOffscreen -and
    [FirewallDialog]::Owns($main,[IntPtr]$_.Current.NativeWindowHandle,$child.ProcessId)
  }
}

$until=[DateTime]::UtcNow.AddSeconds(5)
do {
  $dialogs=@(Get-FirewallDialog)
  if ($dialogs.Count) { break }
  Start-Sleep -Milliseconds 100
} while ([DateTime]::UtcNow -lt $until)
if ($dialogs.Count -ne 1) { throw 'Expected one owned firewall dialog' }
$dialog=$dialogs[0]
$items=$dialog.FindAll($scope::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
$labels=@($items | ForEach-Object { $_.Current.Name.Trim() })
if ($labels -notcontains 'Reset all 1 firewall edits?') { throw 'Unexpected firewall prompt' }
$buttons=@($items | Where-Object {
  $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and
  $_.Current.IsEnabled -and !$_.Current.IsOffscreen -and $_.Current.Name.Replace('&','') -in $allowed
})
if ($buttons.Count -ne 1) { throw 'Expected one matching firewall response' }
if (![FirewallDialog]::Owns($main,[IntPtr]$dialog.Current.NativeWindowHandle,$child.ProcessId)) {
  throw 'Mapper dialog owner changed'
}
$buttons[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
$until=[DateTime]::UtcNow.AddSeconds(5)
do {
  if (![FirewallDialog]::Matches($main,$child.ProcessId)) { throw 'Missing original Mapper window' }
  if ([FirewallDialog]::IsWindowEnabled($main)) { Write-Output 'Mapper enabled'; exit 0 }
  Start-Sleep -Milliseconds 100
} while ([DateTime]::UtcNow -lt $until)
throw 'Mapper remained disabled after the firewall confirmation'
