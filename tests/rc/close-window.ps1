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
$child=Get-CimInstance Win32_Process -Filter ("ProcessId="+[int]$env:MAPPER_CHILD_PID)
if (!$child -or $child.ParentProcessId -ne [int]$env:MAPPER_LAUNCHER -or
    $child.ExecutablePath -ne $env:MAPPER_BINARY) { throw 'Unexpected Mapper process' }
$expected=[int64]$env:MAPPER_WINDOW
if ($expected -le 0) { throw 'Missing Mapper window' }
[MapperClose]::Request([IntPtr]$expected,$child.ProcessId)
