const fs=require('node:fs/promises'),path=require('node:path'),{spawnSync}=require('node:child_process');

// The Unix command shim handles Linux/macOS. On Git Bash, the collector can invoke
// a native Windows Python, whose subprocess lookup requires a real aws.exe.
async function installWindowsShim(dir,bin,stub){
  const compiler=path.join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
  const source=path.join(dir,'FakeAws.cs');
  await fs.writeFile(source,`using System;
using System.Diagnostics;
using System.Web.Script.Serialization;
class FakeAws {
  static int Main(string[] args) {
    var p = new ProcessStartInfo();
    p.FileName = Environment.GetEnvironmentVariable("AWS_MAPPER_STUB_NODE");
    p.Arguments = "\\\"" + Environment.GetEnvironmentVariable("AWS_MAPPER_STUB_SCRIPT") + "\\\"";
    p.UseShellExecute = false;
    p.EnvironmentVariables["AWS_MAPPER_SIMULATED_ARGS"] = new JavaScriptSerializer().Serialize(args);
    using (var proc = Process.Start(p)) { proc.WaitForExit(); return proc.ExitCode; }
  }
}`);
  const exe=path.join(bin,'aws.exe');
  const build=spawnSync(compiler,['/nologo','/target:exe','/r:System.Web.Extensions.dll','/out:'+exe,source],
    {encoding:'utf8',windowsHide:true});
  if(build.error||build.status!==0)throw Error('Synthetic native CLI wrapper failed: '+(build.error?.message||build.stdout+build.stderr));
  return {AWS_MAPPER_STUB_NODE:process.execPath,AWS_MAPPER_STUB_SCRIPT:stub,PATHEXT:'.EXE;.CMD;.BAT;.COM'};
}
module.exports={installWindowsShim};

