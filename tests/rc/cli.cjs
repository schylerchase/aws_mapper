const {execFileSync}=require('node:child_process');
const path=require('node:path');
const assert=require('node:assert/strict');
const {revision}=require('./proof.cjs');

async function main([mode,folder,source,...extra]){
  assert.ok(['create','qualify','verify'].includes(mode)&&folder&&!extra.length,'Expected mode and candidate folder');
  assert.ok(!source||mode==='create','Only create accepts an optional original portable EXE');
  assert.ok(process.platform==='win32'&&process.arch==='x64','Run the candidate command on NASA, Windows x64');
  const workers=process.env.MAPPER_WORKERS||'12';
  assert.ok(['12','24'].includes(workers),'Choose 12 or 24 workers');
  const args=['-NoProfile','-NonInteractive','-File',path.join(__dirname,'nasa.ps1'),
    '-Commit',revision().commit,'-Mode',mode,'-Folder',path.resolve(folder),'-Workers',workers];
  if(source)args.push('-SourceExe',path.resolve(source));
  execFileSync('pwsh.exe',args,{stdio:'inherit'});
}

if(require.main===module)main(process.argv.slice(2)).catch(error=>{
  console.error('RC blocked:',error.message);
  process.exitCode=1;
});
module.exports={main};
