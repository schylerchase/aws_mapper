[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{40}$')][string]$Commit,
  [ValidateSet('create','qualify','verify','compare-shutdown')][string]$Mode='create',
  [Parameter(Mandatory)][string]$Folder,
  [string]$SourceExe,
  [ValidateSet(12,24)][int]$Workers=12
)
$ErrorActionPreference='Stop'
$homeQA=Join-Path $env:LOCALAPPDATA 'NasaQA'
$machine=(Get-Content -Raw -LiteralPath (Join-Path $homeQA 'Keys\machine.txt')).Trim()
$shortName=$machine.Substring(0,[Math]::Min(15,$machine.Length))
if ([Net.Dns]::GetHostName() -ne $machine -or $env:COMPUTERNAME -notin @($machine,$shortName)) {
  throw 'This checkout requires NASA'
}
if ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') { throw 'Windows x64 required' }
if ($Mode -ne 'create' -and $SourceExe) { throw 'Only create accepts a source EXE' }
$Folder=[IO.Path]::GetFullPath($Folder)
if ($SourceExe) { $SourceExe=(Get-Item -LiteralPath $SourceExe).FullName }
if ($Mode -in @('create','compare-shutdown') -and (Test-Path -LiteralPath $Folder)) { throw 'New folder required' }
$runner=Join-Path $homeQA 'Invoke-NasaQa.ps1'
$candidateTask={
  param($scratch,$evidence,$revision,$mode,$folder,$count,$source)
  $ErrorActionPreference='Stop'
  Set-Location -LiteralPath $scratch
  $env:TEMP=$env:TMP=$scratch
  $env:Path=(Join-Path $env:ProgramFiles 'Git\bin')+';'+$env:Path
  $env:PSModulePath=(Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\Modules')+';'+$env:PSModulePath
  $env:PLAYWRIGHT_BROWSERS_PATH=Join-Path $scratch 'browsers'
  $env:npm_config_cache=Join-Path $scratch 'npm-cache'
  $env:ELECTRON_BUILDER_CACHE=Join-Path $scratch 'builder-cache'
  $env:ELECTRON_CACHE=Join-Path $scratch 'electron-cache'
  $env:ELECTRON_SKIP_BINARY_DOWNLOAD='1'
  $env:GIT_TERMINAL_PROMPT='0'
  $env:GCM_INTERACTIVE='never'
  $env:MAPPER_EVIDENCE=$evidence
  $env:MAPPER_RELEASE='yes'
  $env:MAPPER_WORKERS=$count
  $env:MAPPER_COMMIT=$revision
  Get-ChildItem Env: | Where-Object Name -like 'AWS_*' | ForEach-Object { [Environment]::SetEnvironmentVariable($_.Name,$null,'Process') }
  $env:AWS_EC2_METADATA_DISABLED='true'
  $env:AWS_CONFIG_FILE=Join-Path $scratch 'no-config'
  $env:AWS_SHARED_CREDENTIALS_FILE=Join-Path $scratch 'no-credentials'
  $env:AWS_ENDPOINT_URL='http://127.0.0.1:9'
  $remote='https://github.com/schylerchase/aws_mapper.git'
  git.exe clone --quiet --no-tags "--revision=$revision" $remote src
  if ($LASTEXITCODE) { throw 'Pinned clone failed' }
  Set-Location -LiteralPath (Join-Path $scratch 'src')
  if ((git.exe rev-parse HEAD) -cne $revision -or (git.exe remote get-url origin) -cne $remote) { throw 'Source mismatch' }
  npm.cmd ci --no-audit --no-fund
  if ($LASTEXITCODE) { throw 'Dependency preparation failed' }
  npm.cmd run build:web
  if ($LASTEXITCODE) { throw 'Web build failed' }
  if ($source) { node.exe tests/rc/qualify.cjs $mode $folder $source }
  else { node.exe tests/rc/qualify.cjs $mode $folder }
  if ($LASTEXITCODE) { throw 'NASA candidate check failed' }
}
$candidateState=@{}
$lock=[IO.File]::Open((Join-Path $homeQA 'candidate.lock'),'OpenOrCreate','ReadWrite','None')
try {
  # Capture launcher inputs before the cleanup wrapper defines its own $folder.
  $runCandidate={
    param($scratch,$evidence)
    $candidateState.evidence=$evidence
    $candidateState.scratch=$scratch
    & pwsh.exe -NoProfile -NonInteractive -Command $candidateTask -Args $scratch,$evidence,$Commit,$Mode,$Folder,$Workers,$SourceExe
    if ($LASTEXITCODE) { throw 'NASA release checks failed' }
  }.GetNewClosure()
  & $runner -Run $runCandidate
  if (!$candidateState.evidence -or (Test-Path -LiteralPath $candidateState.scratch)) { throw 'NASA cleanup incomplete' }
  if ($Mode -in @('create','qualify')) {
    $result=Join-Path $candidateState.evidence 'NASA.pending.json'
    $target=Join-Path $Folder 'Private\NASA.json'
    [IO.File]::Move($result,$target)
    Write-Output ('Signed NASA evidence: '+$target)
  }
} finally { $lock.Dispose() }
