# Each stage runs in a fresh Parallels command. Keep common setup short.
Set-Location -LiteralPath $d
$env:Path=(Join-Path $d 'node-v22.24.0-win-arm64')+';'+$env:Path
$env:TEMP=$d
$env:TMP=$d
$env:AWS_EC2_METADATA_DISABLED='true'
$env:AWS_ENDPOINT_URL='http://127.0.0.1:9'
$env:EXE=Join-Path $d 'Mapper.exe'
$env:PORTABLE_PROFILE=Join-Path $d 'profile'
function Confirm-FileHash($file,$expected){
  if((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $expected){
    throw ('Unexpected file hash: '+$file)
  }
}

# Stage: Setup
Confirm-FileHash '.\qa.tar' $transferHash
tar.exe -xf qa.tar
if($LASTEXITCODE){throw 'Package extraction failed'}
tar.exe -xf node.zip
if($LASTEXITCODE){throw 'Runtime extraction failed'}
npm.cmd ci --cache .\npm-cache --ignore-scripts --no-audit --no-fund --loglevel=error
if($LASTEXITCODE){throw 'Guest dependency setup failed'}

# Stage: Portable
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
  Save-RunningPayload
  if(!$launcher.WaitForExit(30000) -or $launcher.ExitCode){throw 'Unclean portable exit'}
  node.exe tests/electron/portable-reports.cjs
  if($LASTEXITCODE){throw 'Portable report checks failed'}
}

Test-Portable

# Stage: Desktop
function Test-Desktop {
  $env:AWS_MAPPER_ELECTRON_EXE=Join-Path $d 'payload\AWS Network Mapper.exe'
  node.exe --test --test-reporter=tap tests/electron/packaged.test.cjs |
    Tee-Object -FilePath desktop.tap
  if($LASTEXITCODE){throw 'Desktop checks failed'}
  $tap=Get-Content -LiteralPath desktop.tap -Raw
  if($tap -notmatch '(?m)^# pass (\d+)\s*$' -or [int]$Matches[1] -lt 14 -or $tap -notmatch '(?m)^# skipped 0\s*$'){
    throw 'Missing or skipped desktop checks'
  }
}

Test-Desktop

# Stage: Reports
function Test-Reports {
  $env:PLAYWRIGHT_BROWSERS_PATH=Join-Path $d 'browsers'
  node.exe node_modules/playwright/cli.js install chromium --only-shell
  if($LASTEXITCODE){throw 'Chromium setup failed'}
  $env:AWS_MAPPER_REQUIRE_UI_COVERAGE='1'
  $env:AWS_MAPPER_LIVE_WORKSPACE='1'
  $env:PLAYWRIGHT_JSON_OUTPUT_FILE=Join-Path $d 'browser.json'
  node.exe node_modules/playwright/cli.js test tests/native-file-feedback.spec.js tests/editable-map-truth.spec.js tests/report-artifacts.spec.js tests/report-scope.spec.js tests/report-display.spec.js tests/app-contrast.spec.js --workers=1 --forbid-only --retries=0 --update-snapshots=none --reporter=list,json
  if($LASTEXITCODE){throw 'Windows UI checks failed'}
  node.exe evidence.cjs
  if($LASTEXITCODE){throw 'Windows UI evidence incomplete'}
}

Test-Reports
Confirm-FileHash $env:EXE $env:PORTABLE_SHA256
