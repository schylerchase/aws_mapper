$ErrorActionPreference = 'Stop'
$expected = $env:PORTABLE_SHA256
$hash = (Get-FileHash -LiteralPath $env:EXE -Algorithm SHA256).Hash
if ($hash -ne $expected) { throw 'Unexpected portable EXE' }
if (!$IsWindows -or [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') { throw 'Windows x64 required' }
Write-Host "Verified portable EXE SHA256 $hash on $env:ImageOS $env:RUNNER_ARCH"
$start = @{ FilePath = $env:EXE; PassThru = $true }
if (!$env:GITHUB_ACTIONS) {
    $start.ArgumentList = '--user-data-dir="' + $env:PORTABLE_PROFILE + '"'
}
$launcher = Start-Process @start
$limit = [DateTime]::UtcNow.AddSeconds(75)
do {
    if ($launcher.HasExited) { throw 'Launcher exited before a window opened' }
    Start-Sleep -Milliseconds 500
    $filter = "ParentProcessId = $($launcher.Id) AND Name = 'AWS Network Mapper.exe'"
    $child = Get-CimInstance Win32_Process -Filter $filter | Select-Object -First 1
    if ($child) {
        $window = Get-Process -Id $child.ProcessId
        if ($window.MainWindowHandle -and $window.Responding -and $window.MainWindowTitle -match 'AWS Network (Mapper|Topology Map)') {
            Write-Host "Responsive native window $($window.MainWindowTitle)"
            if (!$window.CloseMainWindow()) { throw 'Window refused close' }
            if (!$launcher.WaitForExit(30000) -or $launcher.ExitCode -ne 0) { throw 'Unclean exit' }
            Write-Host 'First launch and normal shutdown passed'
            exit 0
        }
    }
} while ([DateTime]::UtcNow -lt $limit)
throw 'No responsive AWS Mapper window appeared in 75 seconds'
