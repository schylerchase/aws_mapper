const fs=require('node:fs/promises');
const path=require('node:path');
const assert=require('node:assert/strict');
const catalog=require('../../scripts/collector-catalog.json');
const {cases}=require('./rule-report-checks.cjs');
const accounts={known:'111111111111',empty:'222222222222',failed:'333333333333'};
const region='us-east-1';
const controls=[...new Set(cases.flatMap(item=>item.expected.map(e=>e.control)))].sort();
const failWhenEmpty=new Set(['GOV-GD1','GOV-CFG1','GOV-SH1','GOV-AA1']);

function emptyResponse(paths) {
  const root={};
  for(const p of paths){
    const keys=p.split('.'), last=keys.pop();
    const parent=keys.reduce((at,key)=>at[key]??= {},root);
    parent[last]=[];
  }
  return root;
}

function populated(ok,account){
  const cidr=ok?'10.120.0.0/16':'10.121.0.0/16', id='vpc-collection-fixture';
  return {
    'vpcs.json':{Vpcs:[{VpcId:id,OwnerId:account,CidrBlock:cidr,IsDefault:false}]},
    'flow-logs.json':{FlowLogs:[{ResourceId:id,AccountId:account,FlowLogStatus:ok?'ACTIVE':'FAILED',DeliverLogsStatus:ok?'SUCCESS':'FAILED'}]},
    'guardduty-detectors.json':{Detectors:[{DetectorId:'shared-detector',Status:ok?'ENABLED':'DISABLED',Features:[]}]},
    'security-groups.json':{SecurityGroups:[{GroupId:'sg-shared',GroupName:'application',VpcId:id,
      IpPermissions:ok?[]:[{IpProtocol:'tcp',FromPort:22,ToPort:22,IpRanges:[{CidrIp:'0.0.0.0/0'}]}],IpPermissionsEgress:[]}]},
    'volumes.json':{Volumes:[{VolumeId:'vol-shared',State:'in-use',Encrypted:ok}]},
    'cloudtrail-trails.json':{trailList:[{Name:'shared-trail',IsMultiRegionTrail:ok,LogFileValidationEnabled:ok,
      KmsKeyId:ok?'synthetic-key':'',CloudWatchLogsLogGroupArn:ok?'arn:aws:logs:'+region+':'+account+':log-group:fixture':''}]},
    'iam.json':{RoleDetailList:[],GroupDetailList:[],Policies:[],UserDetailList:[{UserName:'shared-user',MFADevices:ok?[{SerialNumber:'synthetic-device'}]:[]}]}
  };
}

async function writeScope(root,mode){
  const account=accounts[mode], dir=path.join(root,account,region);
  await fs.mkdir(dir,{recursive:true});
  const overrides=mode==='empty'?{}:populated(mode==='known',account);
  const entries=[];
  for(const spec of catalog){
    const data=overrides[spec.file] || emptyResponse(spec.paths);
    const count=spec.paths.reduce((n,p)=>n+p.split('.').reduce((v,k)=>v[k],data).length,0);
    const status=mode==='failed'?'ERROR':count?'OK':'EMPTY';
    entries.push({file:spec.file,label:spec.label,status,count,...(status==='ERROR'?{detail:'Simulated collection denied'}:{})});
    await fs.writeFile(path.join(dir,spec.file),JSON.stringify(data));
  }
  await fs.writeFile(path.join(dir,'_export-log.json'),JSON.stringify(entries));
}

function expectedRows(){
  const missing=controls.map(control=>({control,status:'UNKNOWN',account:accounts.failed,region}));
  const empty=controls.map(control=>({control,account:accounts.empty,region,
    status:failWhenEmpty.has(control)?'FAIL':control==='IAM-13'?'UNKNOWN':'N/A'}));
  const known=[
    ['GOV-GD1','shared-detector'],['CIS-2.1','shared-trail'],['CIS-2.7','vpc-collection-fixture'],
    ['CIS 5.2','sg-shared'],['IAM-3','shared-user']
  ].map(([control,resource])=>({control,resource,status:'PASS',account:accounts.known,region}));
  return [...missing,...empty,...known];
}

const collectorCase={name:'collector-rule-matrix',expected:expectedRows()};

function writeCollectorMatrix(root) {
  return Promise.all(Object.keys(accounts).map(mode=>writeScope(root,mode)));
}

function checkCollectionScopes(rows) {
  for(const account of [accounts.failed,accounts.empty]){
    const byControl=new Map(collectorCase.expected.filter(r=>r.account===account).map(r=>[r.control,r.status]));
    for(const [,id,status,owner] of rows.filter(r=>r[3]===account))
      assert.equal(status,byControl.get(id),owner+' '+id);
  }
}

module.exports={writeCollectorMatrix,collectorCase,checkCollectionScopes};
