const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {extractFile}=require('@electron/asar');

function getStartupAssets() {
  const html = fs.readFileSync('index.html', 'utf8');
  const assets = new Set(['index.html', 'main.js', 'preload.js']);
  const assetTag = /<(?:script|link)\b[^>]*?\s(?:src|href)=["']([^"']+)["']/gi;
  for (const [, reference] of html.matchAll(assetTag)) {
    const url = new URL(reference, 'https://mapper.local/');
    if (url.origin === 'https://mapper.local') assets.add(decodeURIComponent(url.pathname.slice(1)));
  }
  return [...assets];
}

function verifyPackage(exe){
  if(process.platform!=='win32')throw Error('The packaged Windows check requires Windows.');
  if(!fs.existsSync(exe))throw Error('Build the Windows preview or set AWS_MAPPER_ELECTRON_EXE to the unpacked executable.');
  const archive=path.join(path.dirname(exe),'resources','app.asar');
  const expected=JSON.parse(fs.readFileSync('package.json','utf8')).version;
  if(JSON.parse(extractFile(archive,'package.json').toString()).version!==expected)throw Error('Rebuild the Windows package for version '+expected+'.');
  const assets=getStartupAssets();
  for(const asset of assets)if(!extractFile(archive,path.normalize(asset)).equals(fs.readFileSync(asset)))throw Error('Rebuild the Windows package. The packaged '+asset+' differs from the checkout.');
  console.log('Verified packaged Windows v'+expected+' and '+assets.length+' application files.');
}

const exe=path.resolve(process.argv[2] || process.env.AWS_MAPPER_ELECTRON_EXE || 'out/ui-preview/windows/win-unpacked/AWS Network Mapper.exe');
verifyPackage(exe);
const run=spawnSync(process.execPath,['--test','--test-concurrency=1','tests/electron/packaged.test.cjs','tests/electron/collector.test.cjs'],{
  stdio:'inherit',env:{...process.env,AWS_MAPPER_ELECTRON_EXE:exe}
});
if(run.error)throw run.error;
process.exitCode=run.status??1;
