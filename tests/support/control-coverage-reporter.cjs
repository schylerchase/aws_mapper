const fs=require('node:fs');
const path=require('node:path');
const {getDeclaredControls}=require('./declared-controls.cjs');

const {captureSteps,controlOutcomes}=require('./control-outcome-proof.cjs');
const {featureOutcomes,outcomeReport,controlReport}=require('./feature-outcomes.cjs');
const {attachmentName,visualAttachment}=require('./placement-coverage.cjs');

function classify(controls){
  const groups={browserEvents:[],scriptOnly:[],indirectOrUntouched:[]};
  for(const control of controls){
    const kind=control.trustedEvent?'browserEvents':control.interactedIn.length?'scriptOnly':'indirectOrUntouched';
    groups[kind].push(control.id);
  }
  return groups;
}

class ControlCoverageReporter {
  scenarios=[];
  constructor(){this.controls=new Map();this.uninstrumented=new Set();this.passed=new Set();this.placements=new Map();this.visuals=new Map();this.controlEvidence=[];this.liveWorkspace=new Map();}
  onBegin(config){this.outputDir=config.projects[0].outputDir;}
  onTestEnd(test,result){
    const name=path.basename(test.location.file)+' / '+test.title;
    this.scenarios.push({test:test.titlePath().join(' / '),status:result.status,
      environment:'Chromium with synthetic inputs',simulatedElectron:result.attachments.some(a=>a.name==='simulated-desktop')});
    if(result.status==='passed'){
      this.passed.add(name);
      const transition=result.attachments.find(a=>a.name==='mapper-live-workspace');
      if(transition)this.liveWorkspace.set(name,(transition.body||fs.readFileSync(transition.path)).toString());
      const log=result.attachments.find(a=>a.name==='mapper-control-actions');
      if(log)this.controlEvidence.push({test:name,actions:Object.fromEntries(JSON.parse(log.body||fs.readFileSync(log.path))),assertions:captureSteps(result)});
      for(const a of result.attachments.filter(x=>x.name===visualAttachment))this.visuals.set((a.body||fs.readFileSync(a.path)).toString(),name);
      for(const a of result.attachments.filter(x=>x.name===attachmentName)){
        this.placements.set((a.body||fs.readFileSync(a.path)).toString(),name);
      }
    }
    const attachments=result.attachments.filter(a=>a.name==='mapper-control-inventory');
    if(!attachments.length && result.status!=='skipped') this.uninstrumented.add(test.location.file);
    for(const attachment of attachments){
      const entries=JSON.parse(attachment.body || fs.readFileSync(attachment.path));
      for(const [id,flags] of entries){
        const c=this.controls.get(id)||{id,observedIn:new Set(),interactedIn:new Set(),trustedEvent:false};
        c.observedIn.add(name);
        if((flags&6) && result.status==='passed')c.interactedIn.add(name);
        if((flags&2) && result.status==='passed')c.trustedEvent=true;
        this.controls.set(id,c);
      }
    }
  }
  async onEnd(result){
    fs.mkdirSync(this.outputDir,{recursive:true});
    const controls=[...this.controls.values()].sort((a,b)=>a.id.localeCompare(b.id)).map(c=>({
      ...c,observedIn:[...c.observedIn].sort(),interactedIn:[...c.interactedIn].sort()
    }));
    const untouched=controls.filter(c=>!c.interactedIn.length).map(c=>c.id);
    const declarations=getDeclaredControls().map(c=>({...c,discovered:this.controls.has(c.id),
      interacted:Boolean(this.controls.get(c.id)?.interactedIn.size)}));
    const unobserved=declarations.filter(c=>!c.discovered).map(c=>c.id);
    // The hidden hub value is an implementation detail of the visible hub chooser.
    // Require the same passing test to exercise the chooser and assert the backing value.
    const hubTest='map-workspace-controls.spec.js / choose a different hub, collapse detail and save the visible settings';
    const indirect=this.controls.has('#hubVpcName') && this.controls.get('#zoomHubVpc')?.interactedIn.has(hubTest)
      ? {'#hubVpcName':{via:'#zoomHubVpc',test:hubTest}} : {};
    const gaps=[...new Set([...untouched,...unobserved])].filter(id=>!indirect[id]).sort();
    const transitions=process.env.AWS_MAPPER_LIVE_WORKSPACE==='1'?this.liveWorkspace:null;
    const outcomes=featureOutcomes(this.passed,this.placements,controls,this.visuals,process.platform,transitions);
    outcomes.liveWorkspace=[...this.liveWorkspace.entries()].sort(([a],[b])=>a.localeCompare(b));
    const verifiedControls=controlOutcomes([...controls,...unobserved.map(id=>({id}))],this.controlEvidence,indirect);
    const missingResults=verifiedControls.filter(row=>!row.verified).map(row=>row.id);
    const incomplete=gaps.length || this.uninstrumented.size || outcomes.missing.length || missingResults.length;
    const strict=process.env.AWS_MAPPER_REQUIRE_UI_COVERAGE==='1';
    const status=result.status==='passed' && strict && incomplete?'failed':result.status;
    const report={status,testStatus:result.status,strict,outcomes,controlOutcomes:verifiedControls,missingResults,unresolved:gaps,verifiedIndirectly:indirect,
      discovered:controls.length,withInteraction:controls.length-untouched.length,
      declared:declarations.length,unobserved,declarations,
      uninstrumentedSpecs:[...this.uninstrumented].map(p=>path.basename(p)).sort(),untouched,controls,meaning:'Named first-party controls and repeated action families in the synthetic workflows. Interaction and outcome are separate: each required result needs its own successful post-action assertion. Native dialogs and external services have separate test boundaries.'};
    report.interactionEvidence=classify(controls);
    report.scenarios=this.scenarios;
    console.log('Browser-generated events | scripted only | indirect or untouched',
      Object.values(report.interactionEvidence).map(group=>group.length));
    const file=path.join(this.outputDir,'control-coverage.json');
    fs.writeFileSync(file,JSON.stringify(report,null,2));
    fs.writeFileSync(path.join(this.outputDir,'control-assertions.json'),JSON.stringify(this.controlEvidence));
    console.log('Controls with a verified result after interaction: '+(verifiedControls.length-missingResults.length)+'/'+verifiedControls.length);
    fs.writeFileSync(path.join(this.outputDir,'feature-verification.md'),outcomeReport(status,outcomes));
    fs.writeFileSync(path.join(this.outputDir,'control-outcomes.md'),controlReport(status,verifiedControls));
    console.log('UI control inventory: '+report.withInteraction+' / '+report.discovered+' interacted; '+untouched.length+' without a recorded interaction. '+unobserved.length+' declared IDs did not appear. '+file);
    console.log('Behavioral checks: '+outcomes.workflows.filter(x=>x.verified).length+'/'+outcomes.workflows.length+' named workflows; '+
      outcomes.placements.filter(x=>x.verified).length+'/'+outcomes.placements.length+' card family/layout outcomes.');
    if(process.platform==='win32')console.log('Reviewed screenshot states compared: '+outcomes.visuals.filter(x=>x.verified).length+'/'+outcomes.visuals.length);
    if(strict && incomplete){
      if(missingResults.length)console.log('Control result gaps: '+missingResults.join(', '));
      if(outcomes.missing.length)console.log('Missing behavioral checks: '+outcomes.missing.join(', '));
      console.log('Unverified UI controls: '+gaps.join(', '));
      if(this.uninstrumented.size)console.log('Specs missing the app test fixture: '+[...this.uninstrumented].join(', '));
      if(result.status==='passed')return {status:'failed'};
    }
  }
}
module.exports=ControlCoverageReporter;
module.exports.classify=classify;
