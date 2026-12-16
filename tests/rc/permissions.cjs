const {execFileSync}=require('node:child_process');
const path=require('node:path');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');

function check(folder,protect=false){
  assert.equal(process.platform,'win32','Use the signed-in NASA machine');
  const command=String.raw`
$ErrorActionPreference='Stop'
$d=Get-Item -Force -LiteralPath $env:MAPPER_PRIVATE
if(!$d.PSIsContainer){throw 'Private folder required'}
for($item=$d; $item; $item=$item.Parent){
  if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Redirected private path'}
}
$id=[Security.Principal.WindowsIdentity]::GetCurrent().User
$acl=Get-Acl -LiteralPath $d.FullName
if($acl.GetOwner([Security.Principal.SecurityIdentifier]) -ne $id){throw 'Unexpected private owner'}
if($env:MAPPER_PROTECT -eq 'new'){
  $acl.SetAccessRuleProtection($true,$false)
  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($id,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
  Set-Acl -LiteralPath $d.FullName -AclObject $acl
}
foreach($file in @($d)+@(Get-ChildItem -Force -LiteralPath $d.FullName -File)){
  if($file.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Redirected private file'}
  $acl=Get-Acl -LiteralPath $file.FullName
  if($acl.GetOwner([Security.Principal.SecurityIdentifier]) -ne $id){throw 'Wrong owner'}
  if($file.PSIsContainer -and !$acl.AreAccessRulesProtected){throw 'Private folder inherits permissions'}
  foreach($rule in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){
    if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference -ne $id){throw 'Private access is not exclusive'}
  }
}`;
  execFileSync('pwsh.exe',['-NoProfile','-NonInteractive','-Command',command],
    {env:{...process.env,MAPPER_PRIVATE:folder,MAPPER_PROTECT:protect?'new':'check'},windowsHide:true});
}

function keys(){
  const dir=path.join(process.env.LOCALAPPDATA,'NasaQA','Keys');
  check(dir);
  const machine=fs.readFileSync(path.join(dir,'machine.txt'),'utf8').trim();
  assert.equal(os.hostname().toUpperCase(),machine.toUpperCase(),'NASA host mismatch');
  return dir;
}
module.exports={check,keys};
