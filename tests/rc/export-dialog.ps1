# Look beyond the foreground without interacting with a different application's dialog.
function Select-ExportWindows($windows){
  $windows | Where-Object {
    $_.Current.ProcessId -eq $child.ProcessId -and $_.Current.ClassName -eq '#32770'
  }
}

function Get-ExportDialog([IntPtr]$front){
  $windows=@(OwnedWindows)
  $dialogs=@(Select-ExportWindows $windows)
  if(!$dialogs.Count){
    $dialogs=@(foreach($main in $windows){
      if($main.Current.ProcessId -ne $child.ProcessId -or $main.Current.ClassName -notlike 'Chrome_WidgetWin*'){continue}
      $nested=$main.FindAll($tree::Children,$filter)
      Select-ExportWindows $nested
    })
  }
  if($dialogs.Count -gt 1){throw 'Multiple native Mapper dialogs during export'}
  if($dialogs.Count -eq 0 -and $front -ne [IntPtr]::Zero){
    # An owned modal can be nested below the main window in the UI Automation tree.
    $item=$auto::FromHandle($front)
    if($item.Current.ProcessId -eq $child.ProcessId -and $item.Current.ClassName -eq '#32770'){
      $dialogs=@($item)
    }
  }
  if($dialogs.Count -eq 1){
    $state=$dialogs[0].Current
    if($state.IsOffscreen -or !$state.IsEnabled -or !$state.Name){return}
    if($state.Name -cne 'Export'){throw 'Unexpected Mapper dialog during export'}
    if(!$state.NativeWindowHandle){throw 'Missing Mapper export handle'}
    return $dialogs[0]
  }
}

function Find-ExportDialog([int]$timeoutMs=14000){
  $timer=[Diagnostics.Stopwatch]::StartNew()
  $handle=[IntPtr]::Zero
  $requested=$accepted=$false
  do {
    if($owner.HasExited){throw 'Mapper exited during export'}
    $front=[MapperWindows]::GetForegroundWindow()
    $dialog=Get-ExportDialog $front
    if($dialog){
      $current=[IntPtr]$dialog.Current.NativeWindowHandle
      if($handle -ne [IntPtr]::Zero -and $handle -ne $current){throw 'Mapper export dialog changed'}
      $handle=$current
      if($front -eq $handle){return $dialog}
      if(!$requested -and [MapperWindows]::CanRequestFocus($handle,$child.ProcessId)){
        $requested=$true
        $accepted=[MapperWindows]::SetForegroundWindow($handle)
      }
    }
    Start-Sleep -Milliseconds 100
  }while($timer.ElapsedMilliseconds -lt $timeoutMs)
  if($handle -eq [IntPtr]::Zero){throw 'No visible Mapper Export dialog appeared'}
  throw "Mapper Export dialog never gained focus. Requested=$requested accepted=$accepted block=$([MapperWindows]::FocusBlock)"
}
