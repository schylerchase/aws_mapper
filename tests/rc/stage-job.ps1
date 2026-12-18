param([Parameter(Mandatory)][string]$StageJson)
$ErrorActionPreference = 'Stop'
# One non-inheritable handle, owned by this short-lived supervisor only.
# Closing it explicitly would also terminate this process. Windows closes it at exit.
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class StageJob {
    [StructLayout(LayoutKind.Sequential)]
    struct Limits {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinWorkingSet, MaxWorkingSet;
        public uint ProcessLimit;
        public UIntPtr Affinity;
        public uint Priority, Scheduling;
        public ulong Reads, Writes, Other, BytesRead, BytesWritten, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Accounting {
        public long UserTime, KernelTime, PeriodUserTime, PeriodKernelTime;
        public uint Faults, Total, Active, Terminated;
    }
    const uint KillOnJobClose = 0x2000;
    const int ExtendedLimitInformation = 9, BasicAccountingInformation = 1;
    static IntPtr job;
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern IntPtr CreateJobObjectW(IntPtr attributes, IntPtr name);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool SetInformationJobObject(IntPtr handle, int kind, ref Limits limits, int size);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool AssignProcessToJobObject(IntPtr handle, IntPtr process);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool QueryInformationJobObject(IntPtr handle, int kind, out Accounting info, int size, IntPtr used);

    public static void Enter() {
        job = CreateJobObjectW(IntPtr.Zero, IntPtr.Zero);
        if (job == IntPtr.Zero) throw new Win32Exception();
        var limits = new Limits { Flags = KillOnJobClose };
        if (!SetInformationJobObject(job, ExtendedLimitInformation, ref limits, Marshal.SizeOf<Limits>()))
            throw new Win32Exception();
        if (!AssignProcessToJobObject(job, new IntPtr(-1))) throw new Win32Exception();
    }
    public static int Descendants() {
        Accounting counts;
        if (!QueryInformationJobObject(job, BasicAccountingInformation, out counts, Marshal.SizeOf<Accounting>(), IntPtr.Zero))
            throw new Win32Exception();
        return checked((int)counts.Active - 1);
    }
}
'@
$argv = ConvertFrom-Json -InputObject $StageJson -NoEnumerate
if ($argv -isnot [array] -or !$argv.Count -or !$argv[0]) { throw 'Missing stage program' }
$start = [Diagnostics.ProcessStartInfo]::new($argv[0])
$start.UseShellExecute = $false
for ($i=1; $i -lt $argv.Count; $i++) { $start.ArgumentList.Add($argv[$i]) }
[StageJob]::Enter()
$stage = [Diagnostics.Process]::Start($start)
$stage.WaitForExit()
$code = $stage.ExitCode
$stage.Dispose()
$timer = [Diagnostics.Stopwatch]::StartNew()
while ([StageJob]::Descendants() -gt 0 -and $timer.ElapsedMilliseconds -lt 3000) {
  Start-Sleep -Milliseconds 100
}
$remaining = [StageJob]::Descendants()
if ($remaining -ne 0) {
  [Console]::Error.WriteLine("[NASA] Stage exited with $remaining remaining processes. Closing isolated job.")
  if ($code -eq 0) { $code = 1 }
}
exit $code
