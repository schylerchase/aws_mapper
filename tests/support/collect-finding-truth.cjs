// Use an ordinary Node process for the real collector fixture; Playwright's source
// transformer otherwise tries to require the ECMAScript demo-data module as CommonJS.
const fs=require('node:fs/promises'),path=require('node:path');
const {fixture}=require('./bash-collector-fixture.cjs');
async function main(){
  const cleanups=[];
  try{
    const cli=await fixture({after:callback=>cleanups.push(callback)});
    for(const mode of ['complete','partial']){
      const result=cli.run(['-p','synthetic.readonly','-r','us-east-1','-o',mode],mode);
      if(result.status!==0)throw Error(mode+' collector failed: '+result.stderr);
      await fs.cp(path.join(cli.dir,mode),path.join(process.argv[2],mode),{recursive:true});
    }
  }finally{for(const cleanup of cleanups.reverse())await cleanup()}
}
main().catch(error=>{console.error(error.message);process.exitCode=1});

