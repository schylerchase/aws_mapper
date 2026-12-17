$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MapperIdle {
  [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint size,time; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput info);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint thread);
  [DllImport("user32.dll")] static extern bool GetUserObjectInformationW(
    IntPtr obj,int index,out int value,uint size,out uint needed);
  public static bool Active() {
    int active;
    uint needed;
    var desktop=GetThreadDesktop(GetCurrentThreadId());
    if(!GetUserObjectInformationW(desktop,6,out active,4,out needed))
      throw new InvalidOperationException("Desktop state unavailable");
    return active!=0;
  }
  public static uint Milliseconds() {
    var info=new LastInput {size=(uint)Marshal.SizeOf(typeof(LastInput))};
    if(!GetLastInputInfo(ref info))throw new InvalidOperationException("Input state unavailable");
    return unchecked((uint)Environment.TickCount-info.time);
  }
}
'@

function Wait-IdleDesktop {
  while (!([MapperIdle]::Active() -and [MapperIdle]::Milliseconds() -ge 10000)) {
    Start-Sleep -Seconds 1
  }
}
Wait-IdleDesktop
