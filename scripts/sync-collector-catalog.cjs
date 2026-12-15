const fs=require('node:fs');
const path=require('node:path');

function syncCollectorCatalog(root) {
  const dir=path.join(root,'scripts');
  const catalog=fs.readFileSync(path.join(dir,'collector-catalog.json'),'utf8').trim().replace(/\r\n/g,'\n');
  const definitions=JSON.parse(catalog);
  if(definitions.length!==46 || new Set(definitions.map(s=>s.file)).size!==46) throw Error('Expected 46 distinct collector outputs');
  const files=[
    ['export-aws-data.sh',"CATALOG = json.loads(r'''","''')"],
    ['export-aws-data.ps1',"$catalog = @'\n","\n'@ | ConvertFrom-Json -AsHashtable"]
  ];
  for(const [name,begin,end] of files){
    const file=path.join(dir,name), prev=fs.readFileSync(file,'utf8'), lf=prev.replace(/\r\n/g,'\n');
    const start=lf.indexOf(begin), finish=lf.indexOf(end,start+begin.length);
    if(start<0 || finish<0) throw Error('Collector catalog markers missing from '+name);
    const source=lf.slice(0,start+begin.length)+catalog+lf.slice(finish);
    const next=name.endsWith('.ps1')&&prev.includes('\r\n')?source.replace(/\n/g,'\r\n'):source;
    if(prev!==next) fs.writeFileSync(file,next,'utf8');
  }
}
module.exports={syncCollectorCatalog};
if(require.main===module)syncCollectorCatalog(path.resolve(__dirname,'..'));
