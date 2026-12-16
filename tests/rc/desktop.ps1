$ErrorActionPreference='Stop'
$childHash=$env:MAPPER_CHILD
$asarHash=$env:MAPPER_ASAR
function Confirm-FileHash($file,$expected){
  if((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $expected){
    throw ('Unexpected file hash: '+$file)
  }
}

function Save-RunningPayload {
  $limit=[DateTime]::UtcNow.AddSeconds(90)
  do {
    Start-Sleep -Milliseconds 500
    if($launcher.HasExited){throw 'Portable launcher exited early'}
    $child=Get-CimInstance Win32_Process -Filter ('ParentProcessId = '+$launcher.Id) |
      Where-Object Name -eq 'AWS Network Mapper.exe' | Select-Object -First 1
    if(!$child){continue}
    $window=Get-Process -Id $child.ProcessId
    if(!$window.MainWindowHandle -or !$window.Responding){continue}
    if($window.MainWindowTitle -notmatch 'AWS Network (Mapper|Topology Map)'){continue}
    try {
      Confirm-FileHash $child.ExecutablePath $childHash
      $source=Split-Path -LiteralPath $child.ExecutablePath
      Copy-Item -LiteralPath $source -Destination .\payload -Recurse
      Confirm-FileHash '.\payload\AWS Network Mapper.exe' $childHash
      Confirm-FileHash '.\payload\resources\app.asar' $asarHash
    } catch {
      if(!$window.HasExited){$null=$window.CloseMainWindow()}
      throw
    }
    if($launcher.HasExited -or !$window.CloseMainWindow()){throw 'Portable window did not close on request'}
    Write-Output 'Verified responsive window and extracted application'
    return
  } while([DateTime]::UtcNow -lt $limit)
  throw 'No responsive Mapper window within 90 seconds'
}

function Test-Portable {
  Confirm-FileHash $env:EXE $env:PORTABLE_SHA256
  $profileArg='--user-data-dir='+[char]34+$env:PORTABLE_PROFILE+[char]34
  $launcher=Start-Process -FilePath $env:EXE -ArgumentList @($profileArg,'--proxy-server=127.0.0.1:9') -PassThru
  try {
    Save-RunningPayload
    if(!$launcher.WaitForExit(30000) -or $launcher.ExitCode){throw 'Unclean portable exit'}
  } finally {
    if(!$launcher.HasExited){
      taskkill.exe /PID $launcher.Id /T /F
      if(!$launcher.WaitForExit(10000)){throw 'Owned portable process did not stop'}
    }
    $launcher.Dispose()
  }
  node.exe tests/electron/portable-reports.cjs
  if($LASTEXITCODE){throw 'Portable report checks failed'}
}

Test-Portable
