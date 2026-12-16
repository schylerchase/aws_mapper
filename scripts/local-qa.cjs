const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {validateStaged,validateRange}=require('./required-tests.cjs');
const proof=require('../tests/rc/proof.cjs');

const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const transfer=/^refs\/heads\/qa\/nasa-[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const receipts=()=>path.join(git('rev-parse','--absolute-git-dir'),'mapper-nasa-qa');

function authenticate(record,id){
  const key=proof.publicKey(git('config','--local','--get','mapper.nasaPublicKey'));
  const files={...record.data.files,...proof.revision(id)};
  return proof.verify(record,files,key);
}

function importReceipt(input){
  const record=JSON.parse(input);
  const id=record.data.files.commit;
  assert.match(id,/^[a-f0-9]{40}$/);
  authenticate(record,id);
  fs.mkdirSync(receipts(),{mode:0o700,recursive:true});
  fs.writeFileSync(path.join(receipts(),id+'.json'),JSON.stringify(record),{mode:0o600});
  console.log('Verified NASA receipt for',id);
}

function requireReceipt(commit){
  const file=path.join(receipts(),commit+'.json');
  if(!fs.existsSync(file))throw Error('Push blocked. Run the full NASA check on '+commit+
    ' via a qa/nasa-* transfer branch and import its signed NASA.json with npm run qa:import.');
  return authenticate(JSON.parse(fs.readFileSync(file,'utf8')),commit);
}

function checkPush(input,range=validateRange,resolve=id=>git('rev-parse','--verify',id+'^{}'),verify=requireReceipt){
  const verified=new Map();
  for(const line of input.split(/\r?\n/).filter(Boolean)){
    const parts=line.split(' ');
    const [,oid,target,base]=parts;
    if(parts.length!==4||![oid,base].every(id=>/^[a-f0-9]{40}$/.test(id))||!target.startsWith('refs/')){
      throw Error('Invalid Git push input');
    }
    if(/^0+$/.test(oid))continue;
    const commit=resolve(oid);
    range(base,commit);
    if(transfer.test(target)){
      console.log('[NASA] Transfer only. QA pending for',commit);
      continue;
    }
    if(!verified.has(commit))verified.set(commit,verify(commit));
    if(target.startsWith('refs/tags/v')){
      assert.equal(target,'refs/tags/v'+verified.get(commit).version,'Tag differs from the NASA candidate');
    }
  }
}

function main(stage){
  if(stage==='commit'){
    execFileSync('git',['diff','--cached','--check'],{stdio:'inherit'});
    validateStaged();
  }else if(stage==='push')checkPush(fs.readFileSync(0,'utf8'));
  else if(stage==='import')importReceipt(fs.readFileSync(process.argv[3]||0,'utf8'));
  else throw Error('Expected commit, push or import');
}

if(require.main===module){
  try{main(process.argv[2]);}catch(error){console.error(error.message);process.exitCode=1;}
}
module.exports={checkPush,importReceipt,requireReceipt};
