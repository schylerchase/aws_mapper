const fs=require('node:fs');
module.exports=class Progress {
  completed=0;
  constructor({file=process.env.MAPPER_EXE_UI?'exe-progress.log':'browser-progress.log'}={}){this.file=file;}
  onBegin(_config,suite){
    this.total=suite.allTests().length;
    fs.writeFileSync(this.file,'',{flag:'wx'});
  }
  onTestEnd(test,result){
    const entry={completed:++this.completed,total:this.total,status:result.status,test:test.title};
    fs.appendFileSync(this.file,JSON.stringify(entry)+'\n');
  }
};
