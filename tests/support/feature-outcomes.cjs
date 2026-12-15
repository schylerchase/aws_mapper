const fs=require('node:fs');
const path=require('node:path');
const {requiredPlacements}=require('./placement-coverage.cjs');

const {declaredPlacements}=require('./declared-placements.cjs');

// Each entry refers to a test with a concrete state or artifact assertion.
// A missing, renamed, skipped or failing test leaves the outcome unverified.
const dashboardChecks={
  classification:['dashboard-governance-workflows','classification pagination, overrides and filtered exports agree with the selected resource','retained'],
  appsummary:['dashboard-governance-workflows','application registry edit, single delete, select-all and bulk delete retain exact scoped exports','retained'],
  iam:['dashboard-governance-workflows','IAM filters, paging, sorting, identity expansion and exported principals agree','retained'],
  compliance:['finding-truth','collector evidence drives the hand-labelled posture and confirmed finding IDs in the UI and findings exports'],
  firewall:['dashboard-operations-workflows','firewall pending edits export and reset only after confirmation','retained'],
  budr:['dashboard-operations-workflows','recovery tier, search, section, strategy, RTO and RPO controls survive export and reset','retained'],
  inventory:['dashboard-operations-workflows','inventory filters select the same resources in the table, tree, CSV and JSON','retained'],
  posture:['dashboard-reporting-polish','Security Posture uses the selected account scope for its status and evidence'],
  reports:['finding-report-truth','account-scoped report downloads carry the hand-labelled verdicts and confirmed findings']
};
const workspaceChecks={
  'Scoped topology and diagram files':['live-map-transitions','account transitions preserve connections, destinations and editable diagrams in one open project'],
  'Rapid account switches':['live-map-transitions','two queued account redraws keep the latest VPC identities even with older sidebar data'],
  'Layout changes during rendering':['live-map-transitions','changing layout during an account redraw updates the map and sidebar for the same scope'],
  'Open count lists after an account switch':['map-count-truth','live account switches cannot leave an open count list showing a hidden owner'],
  'Inventory and per-VPC drilldowns across scopes':['map-count-truth','live account and layout switches keep inventory totals and every Executive VPC list in scope'],
  'Finding totals and scope controls':['map-health-counts','live account and map switches reconcile assessment and scope chips with their visible records'],
  'Overlapping VPC IDs across owners':['executive-vpc-counts','the same VPC ID in two scopes withholds ambiguous Executive cards and restores exact scoped totals'],
  'Dashboards and reports across scopes':['live-analysis-transitions','one open project keeps all nine analysis tabs, CSV and reports scoped through account and layout transitions'],
  'Initially hidden applications':['live-analysis-transitions','an account hidden in the saved project gains its tagged applications when first revealed'],
  'Design during an account switch':['project-switch-race','Design starts and exits with exactly the visible account while sidebar updates are deferred'],
  'History when storage is full':['project-switch-race','History identifies a session-only snapshot when storage rejects the write'],
  'Browser recovery after a scope change':['live-workspace-extras','Restore recovers the selected account, map layout and failed collection evidence from a real browser session'],
  'Settings after a scope change':['live-workspace-extras','theme, text size and sidebar input controls keep the selected Executive inventory'],
  'Collector refresh after a scope change':['live-workspace-extras','refreshing a visible account with a failed collector after switching layouts removes its former pass'],
  'History during an account switch':['project-switch-race','History captures the visible account during a switch and returns to both live accounts'],
  'IaC downloads after switching accounts':['live-infrastructure-exports','Terraform and CloudFormation downloads match the visible project after account and layout changes'],
  'Terraform with overlapping VPC IDs':['live-infrastructure-exports','tf selecting a VPC shared by two owners exports only its selected owner'],
  'CloudFormation with overlapping VPC IDs':['live-infrastructure-exports','cf selecting a VPC shared by two owners exports only its selected owner'],
  'Offline report scope after account switches':['live-infrastructure-exports','saved offline reports keep their own scoped resource links while the open map changes accounts'],
  'Imports and saved projects':['demo-fields','every sidebar collection accepts its generated JSON and survives save and reload','retained'],
  'Collector folder import':['collector-folder-roundtrip','collector directories round-trip all 46 datasets under both original accounts and regions','retained'],
  'Map counts and drilldowns':['map-count-truth','hand-counted inventory and drilldowns agree in Grid, Hub-Spoke and Executive with repeated input'],
  'Account selection':['map-project-workflows','accounts panel captures, imports, merges, hides and removes synthetic accounts','retained'],
  'Resource search and dependencies':['map-workspace-controls','spotlight dependency rows reflect the fixture and highlight its actual resource','retained'],
  'Dependencies with no separate map symbol':['dependency-dialog','highlight shows the security group beside the exact selected database placement','retained'],
  'Dependencies with drawable resources':['dependency-dialog','a drawable dependency has a visible contrasting stroke on its actual resource card','retained'],
  'Subnet detail navigation':['detail-action-paths','related resources separates inbound and outbound paths, preserves step order and opens the right details','retained'],
  'Network trace':['map-network-tools','trace steps and protocol controls retrace the selected synthetic connection','retained'],
  'Flow analysis':['map-network-tools','analysis mode switches map overlays and its dashboard filters, sorts and paginates','retained'],
  'Route editor':['map-network-tools','route editor validates a draft, saves an allowed route, displays CLI and deletes it','retained'],
  'Design and undo':['map-design-controls','designs a VPC with validation, preserves the region and undoes the new map node','retained'],
  'Notes':['map-project-workflows','annotations add, edit, filter, navigate and delete a single persisted note','retained'],
  'History restore':['map-project-workflows','history compares a saved map and returns or restores the actual subnet data','retained'],
  'Project comparison':['map-comparison-identities','comparison matches duplicate database names to their own account and region regardless of file order','retained'],
  'Standalone reports':['standalone-report-links','standalone report links reveal the exact inventory row across pages, duplicate IDs and accounts'],
  'Editable diagrams':['editable-map-truth','downloaded diagrams retain an attachment without routes and distinguish loaded from reported inventory'],
  'Terraform':['terraform-export-files','design-only Terraform exports the new VPC and excludes pre-existing VPCs'],
  'CloudFormation':['terraform-export-files','CloudFormation preserves duplicate display names and references in JSON and YAML'],
  'Hub-Spoke gateway caption clearance':['hub-gateway-labels','Hub-Spoke demo gateway captions clear adjacent symbols at normal and enlarged text sizes','retained'],
  'Executive label and count clearance':['executive-label-spacing','Executive keeps dense card labels and totals separate throughout text resizing','retained'],
  'Grid selection, zoom and resized drawer':['map-placement-visual','the selected lower placement stays visible through zoom and drawer resize: grid','retained'],
  'Hub-Spoke selection, zoom and resized drawer':['map-placement-visual','the selected lower placement stays visible through zoom and drawer resize: landingzone','retained'],
  'Load balancer details and copy controls':['load-balancer-card','load balancer drawer keeps complete copyable addresses and pairs each zone with its subnet','retained'],
  'Display and theme':['display-controls','shared secondary text and map layout labels stay legible in both themes','retained'],
  'Help':['map-tool-navigation','Help opens by button and shortcut, and returns to the map','retained']
};

function dashboardIds(){
  const source=fs.readFileSync(path.resolve(__dirname,'../../src/app-core.js'),'utf8');
  const registry=source.match(/const _UDASH_TABS\s*=\s*\[([\s\S]+?)\r?\n\];/);
  if(!registry)throw Error('Could not read the dashboard registry');
  return [...registry[1].matchAll(/\{\s*id:\s*'([^']+)'\s*,\s*label:/g)].map(m=>m[1]);
}

function featureOutcomes(passed,receipts,controls,compared=new Map(),platform=process.platform,transitions=null){
  const catalogue={...workspaceChecks};
  for(const id of dashboardIds())catalogue['Dashboard: '+id]=dashboardChecks[id];
  const workflows=Object.entries(catalogue).map(([feature,check])=>{
    const evidence=check?check[0]+'.spec.js / '+check[1]:null;
    const requiresTransition=transitions!==null && check?.[2]==='retained';
    const verified=!!evidence && passed.has(evidence) && (!requiresTransition || transitions.has(evidence));
    return {feature,evidence,verified,requiresTransition};
  });
  const placements=[...new Set([...requiredPlacements(controls),...declaredPlacements()])].sort().map(placement=>({placement,evidence:receipts.get(placement)||null,verified:receipts.has(placement)}));
  const views=[...dashboardIds().map(id=>'dashboard/'+id),'landing','map/overview','map/selected-copy','drawer/subnet','drawer/RDS','drawer/load-balancer','dialog/dependencies','map/dependency-highlight'];
  const visuals=views.map(view=>({view,required:platform==='win32',evidence:compared.get(view)||null,verified:compared.has(view)}));
  const missing=[...workflows.filter(x=>!x.verified).map(x=>x.feature),...placements.filter(x=>!x.verified).map(x=>x.placement),
    ...visuals.filter(x=>x.required&&!x.verified).map(x=>'Visual: '+x.view)];
  return {workflows,placements,visuals,missing};
}
function outcomeReport(status,outcomes){
  const section=(title,rows)=>['## '+title,'','| Check | Result | Evidence |','| --- | --- | --- |',
    ...rows.map(([key,r])=>'| '+key+' | '+(r.verified?'Passed':r.required===false?'Outside this platform':'Missing')+' | '+
      (r.evidence?r.evidence.replaceAll('|','\\|'):'')+' |'),''].join('\n');
  return ['# AWS Mapper feature checks','', 'Run status: '+status, '',
    section('User workflows',outcomes.workflows.map(r=>[r.feature,r])),
    section('Map selections',outcomes.placements.map(r=>[r.placement,r])),
    section('Visual comparisons',outcomes.visuals.map(r=>[r.view,r])),
    ...(outcomes.liveWorkspace?.length?[section('Feature tests after workspace transitions',
      outcomes.liveWorkspace.map(([name,condition])=>[name,{verified:true,evidence:condition}]))]:[])].join('\n');
}

function controlReport(status,rows){
  const clean=value=>String(value).replaceAll('|','\\|').replaceAll('\n',' ');
  const lines=['# Control outcomes','','Run status: '+status,'',
    rows.filter(x=>x.verified).length+' of '+rows.length+' control identities have all their required results verified.','',
    '| Control or repeated action | Result | Expected outcome | Passing test and assertion |','| --- | --- | --- | --- |'];
  for(const row of rows){
    for(const r of row.results||[])lines.push('| '+clean(row.id)+' | Passed | '+clean(r.result)+' | '+clean(r.test)+' ('+r.assertions.map(clean).join(', ')+') |');
    if(!row.verified)lines.push('| '+clean(row.id)+' | Missing | '+clean(row.missing?.join(', ')||row.reason)+' | |');
  }
  return lines.join('\n')+'\n';
}
module.exports={featureOutcomes,outcomeReport,controlReport};
