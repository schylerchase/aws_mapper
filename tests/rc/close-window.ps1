$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MapperClose {
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr handle,out uint owner);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr handle);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr handle);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr handle,uint message,IntPtr w,IntPtr l);
  public static long Request(IntPtr handle,uint expected) {
    uint owner;
    if(handle==IntPtr.Zero || expected==0)throw new InvalidOperationException("Missing Mapper identity");
    if(GetWindowThreadProcessId(handle,out owner)==0 || owner!=expected)
      throw new InvalidOperationException("Mapper window owner changed");
    if(!IsWindowVisible(handle) || !IsWindowEnabled(handle))
      throw new InvalidOperationException("Mapper window is hidden or disabled");
    long sent = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    if (!PostMessage(handle,0x0010,IntPtr.Zero,IntPtr.Zero))
      throw new InvalidOperationException("Mapper close request failed");
    return sent;
  }
}
'@
function New-MapperCloseGate([string]$run) {
  if($run -notmatch '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$'){throw 'Missing EXE run identity'}
  $gate = [Threading.Semaphore]::new(3,3,"Local\MapperClose-$run")
  return $gate
}

function Send-MapperClose {
  $child=Get-CimInstance Win32_Process -Filter ("ProcessId="+[int]$env:MAPPER_CHILD_PID)
  if (!$child -or $child.ParentProcessId -ne [int]$env:MAPPER_LAUNCHER -or
      $child.ExecutablePath -ne $env:MAPPER_BINARY) { throw 'Unexpected Mapper process' }
  $expected=[int64]$env:MAPPER_WINDOW
  if ($expected -le 0) { throw 'Missing Mapper window' }
  return [MapperClose]::Request([IntPtr]$expected,$child.ProcessId)
}

# Hold the exact launcher handle. Keep waiting for a cleanup slot outside the measured exit.
$gate=New-MapperCloseGate $env:MAPPER_EXE_UI
$acquired=$false
$launcher=$null
try {
  $timer=[Diagnostics.Stopwatch]::StartNew()
  $acquired = $gate.WaitOne(45000)
  $timer.Stop()
  if(!$acquired){throw 'Portable cleanup queue timed out'}
  $launcher=[Diagnostics.Process]::GetProcessById([int]$env:MAPPER_LAUNCHER)
  $null=$launcher.Handle
  if($launcher.HasExited -or $launcher.MainModule.FileName -ne $env:EXE){throw 'Unexpected portable launcher'}
  $sent=Send-MapperClose
  # Allow a late natural exit to be observed. validateClose still rejects anything over 15000 ms.
  if(!$launcher.WaitForExit(20000)){throw 'Portable exit exceeded 15s and did not drain'}
  $exited=([DateTimeOffset]$launcher.ExitTime).ToUnixTimeMilliseconds()
  @{pid=$launcher.Id;sent=$sent;exited=$exited;code=$launcher.ExitCode;queueMs=$timer.ElapsedMilliseconds} |
    ConvertTo-Json -Compress
} finally {
  if($acquired){$null=$gate.Release()}
  $gate.Dispose()
  if($launcher){$launcher.Dispose()}
}
