const fs = require('node:fs/promises');
const path = require('node:path');
const {expect} = require('./browser-test');
const {BASE} = require('../helpers');

const cases = [
  {
    account:'111111111111', region:'us-east-1', vpcId:'vpc-truth-pass',
    expected:{
      'CloudTrail':'PASS', 'GuardDuty':'PASS', 'VPC Flow Logs':'PASS', 'CloudWatch Alarms':'PASS',
      'AWS Config':'PASS', 'Security Hub':'PASS', 'IAM Access Analyzer':'PASS', 'Config Rules':'PASS',
      'KMS Keys':'PASS', 'Secrets Manager':'PASS', 'SSM Parameters':'PASS', 'ECR Repositories':'PASS', 'Log Groups':'PASS'
    }, findings:[]
  },
  {
    account:'222222222222', region:'us-west-2', vpcId:'vpc-truth-fail',
    expected:{
      'CloudTrail':'FAIL', 'GuardDuty':'FAIL', 'VPC Flow Logs':'FAIL', 'CloudWatch Alarms':'N/A',
      'AWS Config':'PARTIAL', 'Security Hub':'FAIL', 'IAM Access Analyzer':'FAIL', 'Config Rules':'FAIL',
      'KMS Keys':'FAIL', 'Secrets Manager':'FAIL', 'SSM Parameters':'N/A', 'ECR Repositories':'FAIL', 'Log Groups':'N/A'
    },
    findings:[
      {control:'CIS-2.7',resource:'vpc-truth-fail'}, {control:'GOV-KMS1',resource:'key-fail'},
      {control:'GOV-CFG1',resource:'recorder-fail'}, {control:'GOV-GD1',resource:'detector-fail'},
      {control:'GOV-SH1',resource:''}, {control:'GOV-ECR1',resource:'repo-fail'},
      {control:'GOV-ECR2',resource:'repo-fail'}, {control:'GOV-SEC1',resource:'secret-fail'},
      {control:'CIS 5.2',resource:'sg-fail'},
      // The same missing flow log is reported by four different controls.
      {control:'CKV_AWS_126',resource:'vpc-truth-fail'}, {control:'SOC2-CC7.2',resource:'vpc-truth-fail'},
      {control:'PCI-10.2.1',resource:'vpc-truth-fail'}, {control:'SOC2-CC6.1',resource:'sg-fail'},
      {control:'SOC2-CC6.6',resource:'vpc-truth-fail'}, {control:'GOV-CFG2',resource:''}, {control:'GOV-AA1',resource:''}
    ]
  },
  {
    account:'333333333333', region:'us-east-2', vpcId:'vpc-truth-denied',
    expected:{
      'CloudTrail':'UNKNOWN', 'GuardDuty':'UNKNOWN', 'VPC Flow Logs':'UNKNOWN', 'CloudWatch Alarms':'UNKNOWN',
      'AWS Config':'UNKNOWN', 'Security Hub':'UNKNOWN', 'IAM Access Analyzer':'UNKNOWN', 'Config Rules':'UNKNOWN',
      'KMS Keys':'UNKNOWN', 'Secrets Manager':'UNKNOWN', 'SSM Parameters':'UNKNOWN',
      'ECR Repositories':'UNKNOWN', 'Log Groups':'UNKNOWN'
    }, findings:[]
  }
];
const controls=cases[1].findings.map(f=>f.control);

// An independent, hand-labelled fixture. No production checker supplies these verdicts.
function responses(c,i){
  const good=i===0, denied=i===2, suffix=['pass','fail','denied'][i];
  return [
    ['vpcs','Vpcs',[{VpcId:c.vpcId,OwnerId:c.account,CidrBlock:'10.'+(31+i)+'.0.0/16',IsDefault:false}]],
    ['subnets','Subnets',[{SubnetId:'subnet-'+suffix,VpcId:c.vpcId,OwnerId:c.account,AvailabilityZone:c.region+'a',CidrBlock:'10.'+(31+i)+'.1.0/24'}]],
    ['network-acls','NetworkAcls',(good?[true,false]:[true]).map(IsDefault=>({NetworkAclId:'acl-'+suffix+(IsDefault?'-default':'-custom'),
      VpcId:c.vpcId,IsDefault,Associations:[],Entries:[{RuleNumber:32767,Protocol:'-1',Egress:false,RuleAction:'deny',CidrBlock:'0.0.0.0/0'}]}))],
    ['security-groups','SecurityGroups',[{GroupId:'sg-'+suffix,GroupName:'example-'+suffix,VpcId:c.vpcId,IpPermissionsEgress:[],
      IpPermissions:[{IpProtocol:'tcp',FromPort:22,ToPort:22,IpRanges:[{CidrIp:good?'10.0.0.0/8':'0.0.0.0/0'}]}]}]],
    ['cloudtrail-trails','trailList', [{Name:'trail-'+suffix,IsMultiRegionTrail:true,LogFileValidationEnabled:true,KmsKeyId:'key-'+suffix,CloudWatchLogsLogGroupArn:'arn:aws:logs:'+c.region+':'+c.account+':log-group:fixture',IsLogging:good}]],
    ['guardduty-detectors','Detectors',[{DetectorId:'detector-'+suffix,Status:good?'ENABLED':'DISABLED',Features:[]}]],
    ['flow-logs','FlowLogs',good||denied?[{AccountId:c.account,ResourceId:c.vpcId,FlowLogStatus:'ACTIVE',DeliverLogsStatus:'SUCCESS'}]:[]],
    ['cloudwatch-alarms','MetricAlarms',good?[{AlarmName:'alarm-pass',StateValue:'OK'}]:[]],
    ['config-recorders','ConfigurationRecorders',[{name:'recorder-'+suffix,recordingGroup:{allSupported:good,resourceTypes:good?[]:['AWS::EC2::VPC']}}]],
    ['securityhub-standards','StandardsSubscriptions',good?[{StandardsArn:'arn:example:standard',StandardsStatus:'READY'}]:[]],
    ['access-analyzers','analyzers',good?[{analyzerName:'analyzer-pass',status:'ACTIVE'}]:[]],
    ['config-rules','ConfigRules',good?[{ConfigRuleName:'rule-pass',Source:{Owner:'AWS'}}]:[]],
    ['kms-keys','Keys',[{KeyId:'key-'+suffix,KeyManager:'CUSTOMER',KeyState:'Enabled',KeyRotationEnabled:good}]],
    ['secrets','SecretList',[{Name:'secret-'+suffix,RotationEnabled:good}]],
    ['ssm-parameters','Parameters',good?[{Name:'/fixture/setting',Type:'SecureString'}]:[]],
    ['ecr-repositories','repositories',[{repositoryName:'repo-'+suffix,imageTagMutability:good?'IMMUTABLE':'MUTABLE',imageScanningConfiguration:{scanOnPush:good}}]],
    ['log-groups','logGroups',good?[{logGroupName:'/fixture/app',retentionInDays:30}]:[]]
  ];
}

async function writeScope(dir,c,i){
  await fs.mkdir(dir,{recursive:true});
  const log=[];
  for(const [name,key,items] of responses(c,i)){
    const file=name+'.json', failed=i===2 && !['vpcs','subnets'].includes(name);
    log.push(failed?{label:name,file,status:'ERROR',detail:'Synthetic access denied'}:
      {label:name,file,status:items.length?'OK':'EMPTY',count:items.length});
    // Old payloads conflict with ERROR for three services. Other failures have no file.
    if(failed && !['flow-logs','kms-keys','ecr-repositories','security-groups'].includes(name))continue;
    const payload={[key]:items};
    if(name==='cloudwatch-alarms'){
      payload.CompositeAlarms=payload.MetricAlarms;
      payload.MetricAlarms=[];
    }
    await fs.writeFile(path.join(dir,file),JSON.stringify(payload));
  }
  await fs.writeFile(path.join(dir,'_export-log.json'),JSON.stringify(log));
}

async function writeTruthFolder(root){
  for(const [i,c] of cases.entries())await writeScope(path.join(root,c.account,c.region),c,i);
}

async function importTruthFolder(page,testInfo){
  const root=testInfo.outputPath('finding-truth');
  await writeTruthFolder(root);
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator((page.archived?'#kitChooseFolder':'#ctaImportFolder')).click()]);
  await picker.setFiles(root);
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(cases.length);
  await expect(page.locator('#mergeBanner')).toBeVisible();
}
module.exports={cases,controls,importTruthFolder,writeTruthFolder};

