const assert=require('node:assert/strict');
const {StringDecoder}=require('node:string_decoder');
function observe(){
  const alerts=new Set();
  const detect=el=>{
    if(el.nodeType!==1)return;
    const selector='[role="alert"],[data-outcome="error"],[data-outcome="warning"],#updateWarning,#updateBanner';
    const style=el.getAttribute('style')||'';
    const notice=el.matches(selector)||/position:\s*fixed/.test(style);
    const message=el.textContent?.trim()||'';
    if(!message||!notice||message.length>1200||!el.getClientRects().length)return;
    if(el.matches(selector)||/\b(?:warning|error|failed|failure|ENOENT|exception|unavailable)\b/i.test(message)){
      alerts.add(message.slice(0,160));
    }
  };
  for(const el of document.querySelectorAll('[role="alert"],[data-outcome],#updateBanner,[style*="fixed"]'))detect(el);
  new MutationObserver(changes=>{
    for(const change of changes){
      detect(change.target.nodeType===1?change.target:change.target.parentElement||change.target);
      for(const node of change.addedNodes)detect(node);
    }
  }).observe(document,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['data-outcome','style','role']});
  window.__mapperRcWarnings=()=>[...alerts];
}

function diagnostic(line){
  return /\b(?:ERROR|FATAL|WARNING|UnhandledPromiseRejection|uncaught exception|ENOENT)\b/i.test(line);
}

function monitor(launcher){
  const failures=[];
  const fail=s=>failures.push(String(s).slice(0,230));
  for(const stream of [launcher.stdout,launcher.stderr]){
    const decoder=new StringDecoder();
    let pending='';
    stream.on('data',bytes=>{
      const parts=(pending+decoder.write(bytes)).split(/\r?\n/);
      pending=parts.pop();
      for(const line of parts)if(diagnostic(line))fail(line);
    });
    stream.on('end',()=>{if(diagnostic(pending))fail(pending);});
  }
  function check(){assert.deepEqual(failures,[],'Unexpected app diagnostics: '+failures.slice(0,3).join(', '));}
  async function attach(page){
    page.on('pageerror',e=>fail(e.message));
    page.on('crash',()=>fail('Page crashed'));
    page.on('console',msg=>{if(['warning','error'].includes(msg.type()))fail(msg.text());});
    page.on('dialog',d=>{fail('Unexpected '+d.type());void d.dismiss().catch(fail);});
    await page.waitForLoadState('domcontentloaded');
    await page.evaluate(observe);
  }
  async function review(page){
    const alerts=await page.evaluate(()=>window.__mapperRcWarnings());
    for(const text of alerts)fail(text);
    check();
  }
  return {check,attach,review};
}
module.exports={monitor,diagnostic,observe};
