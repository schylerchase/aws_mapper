const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');

const tools=[
 ['git.zip','https://github.com/git-for-windows/git/releases/download/v2.54.0.windows.1/MinGit-2.54.0-arm64.zip','68f6bdda5b58f4e40f431c0da48b05ba5596445314d5e491e7b4aebb1ec2e985'],
 ['python.zip','https://www.python.org/ftp/python/3.13.12/python-3.13.12-embed-arm64.zip','b034042d46e20de57dab22de1813d56bde286899d9d9991255a7c0e1f7efbfa0']
];

function unpack([file,,expected]){
  const bytes=fs.readFileSync(file);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),expected,'Unexpected runtime: '+file);
  const dir=path.resolve(path.basename(file,'.zip'));
  fs.mkdirSync(dir);
  execFileSync('tar.exe',['-xf',file,'-C',dir]);
  return dir;
}

function install(){
  assert.equal(process.platform,'win32');
  const [git,python]=tools.map(unpack);
  const bin=path.join(git,'usr','bin');
  const bash=path.join(bin,'bash.exe');
  // MinGit ships GNU Bash under the POSIX sh name. Use Bash mode for the collector.
  fs.copyFileSync(path.join(bin,'sh.exe'),bash,fs.constants.COPYFILE_EXCL);
  const options={windowsHide:true,encoding:'utf8'};
  assert.match(execFileSync(bash,['--version'],options),/^GNU bash/);
  execFileSync(path.join(python,'python.exe'),['-c','import json,subprocess'],options);
  fs.accessSync(path.join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe'));
  process.env.AWS_MAPPER_TEST_BASH=bash;
  process.env.Path=[python,path.resolve('pwsh'),process.env.Path].join(';');
  console.log('Verified temporary GNU Bash and Python for offline collection');
}
module.exports={tools,install};
