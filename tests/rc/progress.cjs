const fs=require('node:fs');
const markers=[
  ['connect',/No private automation port|Launcher exited early|connectOverCDP/],
  ['inspector',/private inspector|Inspector did not detach|Loopback inspector|waiting for Electron main process/],
  ['window-close',/close-window\.ps1|close request|Windows close timestamp|Mapper window owner changed/],
  ['app-exit',/Electron quit exceeded|did not record quit|unsuccessful quit/],
  ['portable-exit',/Portable exit exceeded|Portable launcher still running|Portable launcher did not exit/],
  ['process-cleanup',/taskkill\.exe/i],
  ['locked-file',/\b(?:EBUSY|EPERM|ENOTEMPTY)\b/],
  ['assertion',/AssertionError|expect\(/],
  ['timeout',/timed out|timeout.*exceeded/i]
];

function failureKinds(errors=[]){
  const kinds=markers.filter(([,pattern])=>errors.some(error=>pattern.test(error.message||'')));
  return kinds.length?kinds.map(([name])=>name):['unclassified'];
}

module.exports=class Progress {
  completed=0;
  constructor({file=process.env.MAPPER_EXE_UI?'exe-progress.log':'browser-progress.log'}={}){
    this.file=process.env.MAPPER_REPLAY==='yes'?require('node:path').join(process.env.MAPPER_EVIDENCE,file):file;
  }
  onBegin(_config,suite){
    this.total=suite.allTests().length;
    fs.writeFileSync(this.file,'',{flag:'wx'});
  }
  onTestEnd(test,result){
    const entry={completed:++this.completed,total:this.total,status:result.status,test:test.title};
    entry.durationMs = result.duration;
    if (result.status !== 'passed') entry.failures = failureKinds(result.errors);
    fs.appendFileSync(this.file,JSON.stringify(entry)+'\n');
  }
};
