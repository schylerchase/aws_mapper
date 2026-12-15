const account='111111111111', region='us-east-1', vpc='vpc-identity-truth';
const baseVpc={Vpcs:[{VpcId:vpc,OwnerId:account,CidrBlock:'10.108.0.0/16',IsDefault:false}]};
const role='metadata-reader', user='fixture-user', limited='service-reader';
const arn=(type,name)=>'arn:aws:iam::'+account+':'+type+'/'+name;
const daysAgo=n=>new Date(Date.now()-n*86400000).toISOString();

function managedPolicy(name,action,resource) {
  return {Arn:arn('policy',name),PolicyName:name,PolicyVersionList:[{IsDefaultVersion:true,
    Document:{Statement:[{Effect:'Allow',Action:action,Resource:resource}]}}]};
}

function getIam(good) {
  const policies=[managedPolicy('scoped-read','s3:GetObject','arn:aws:s3:::fixture/record'),
    managedPolicy('broad-read','s3:GetObject','*'),managedPolicy('unrestricted','*','*'),
    ...Array.from({length:10},(_,i)=>managedPolicy('scoped-'+i,'s3:GetObject','arn:aws:s3:::fixture/record'))];
  const ref=p=>({PolicyName:p.PolicyName,PolicyArn:p.Arn});
  const trust={Effect:'Allow',Action:'sts:AssumeRole',Principal:{AWS:'arn:aws:iam::999999999999:root'}};
  if (good) trust.Condition={Bool:{'aws:MultiFactorAuthPresent':'true'},StringEquals:{'sts:ExternalId':'fixture-customer'}};
  const primary={RoleName:role,Arn:arn('role',role),AssumeRolePolicyDocument:{Statement:[trust]},
    RoleLastUsed:{LastUsedDate:daysAgo(good?1:120)},AttachedManagedPolicies:[ref(policies[good?0:2])],
    RolePolicyList:good?[]:[{PolicyName:'service-wide',PolicyDocument:{Statement:[{Effect:'Allow',Action:'s3:*',Resource:'arn:aws:s3:::fixture/*'}]}}]};
  const secondary={...primary,RoleName:limited,Arn:arn('role',limited),RolePolicyList:[],
    AttachedManagedPolicies:[ref(policies[1])],PermissionsBoundary:good?{PermissionsBoundaryArn:arn('policy','boundary')}:undefined};
  const person={UserName:user,Arn:arn('user',user),LoginProfile:{CreateDate:daysAgo(10)},UserPolicyList:[],
    AttachedManagedPolicies:good?[ref(policies[0])]:[ref(policies[0]),...policies.slice(3).map(ref)],
    MFADevices:good?[{SerialNumber:arn('mfa',user)}]:[],
    AccessKeys:(good?[1]:[120,2]).map((n,i)=>({Status:'Active',AccessKeyId:'fixture-metadata-'+i,CreateDate:daysAgo(n)}))};
  const password={MinimumPasswordLength:good?16:8,MaxPasswordAge:good?90:120,RequireSymbols:good,
    RequireUppercaseCharacters:true,RequireLowercaseCharacters:true,RequireNumbers:true};
  return {RoleDetailList:[primary,secondary],UserDetailList:[person],GroupDetailList:[],Policies:policies,PasswordPolicy:password};
}

function getGovernance(good) {
  return {
    in_vpcs:baseVpc,
    in_cloudtrail:{trailList:[{Name:'audit',IsMultiRegionTrail:good,LogFileValidationEnabled:good,
      ...(good?{KmsKeyId:'key-fixture',CloudWatchLogsLogGroupArn:'arn:aws:logs:'+region+':'+account+':log-group:fixture'}:{})}]},
    in_flowlogs:{FlowLogs:good?[{ResourceId:vpc,FlowLogStatus:'ACTIVE',DeliverLogsStatus:'SUCCESS'}]:[]},
    in_guardduty:{Detectors:[{DetectorId:'detector',Status:good?'ENABLED':'DISABLED',
      Features:[{Name:'S3_DATA_EVENTS',Status:good?'ENABLED':'DISABLED'}]}]},
    in_configrecorders:{ConfigurationRecorders:[{name:'inventory',recordingGroup:{allSupported:good}}]},
    in_configrules:{ConfigRules:good?[{ConfigRuleName:'fixture-rule'}]:[]},
    in_securityhub:{StandardsSubscriptions:good?[{StandardsArn:'arn:fixture:standard',StandardsStatus:'READY'}]:[]},
    in_accessanalyzer:{analyzers:[{analyzerName:'external',status:good?'ACTIVE':'DISABLED'}]},
    in_kmskeys:{Keys:[{KeyId:'key-fixture',KeyManager:'CUSTOMER',KeyState:'Enabled',KeyRotationEnabled:good}]},
    in_loggroups:{logGroups:[{logGroupName:'/fixture/logs',...(good?{retentionInDays:30}:{})}]},
    in_ecr:{repositories:[{repositoryName:'fixture-repo',imageTagMutability:good?'IMMUTABLE':'MUTABLE',
      imageScanningConfiguration:{scanOnPush:good}}]},
    in_secrets:{SecretList:[{Name:'fixture-rotation',RotationEnabled:good}]},
    in_apigw:{items:[{id:'api-fixture',name:'api-fixture',endpointConfiguration:{types:['REGIONAL']},
      securityPolicy:good?'TLS_1_2':'TLS_1_0'}]}
  };
}

// Independent verdicts. IAM-2 and IAM-8 target different principals because the boundary
// check applies only to principals with wildcard permissions.
const resources={
  'CIS-2.1':'audit','CIS-2.2':'audit','CIS-2.3':'audit','CIS-2.4':'audit','CIS-2.7':vpc,
  'GOV-GD1':'detector','GOV-GD2':'detector','GOV-CFG1':'inventory','GOV-CFG2':'','GOV-SH1':'',
  'GOV-AA1':'','GOV-KMS1':'key-fixture','GOV-LOG1':'/fixture/logs','GOV-ECR1':'fixture-repo',
  'GOV-ECR2':'fixture-repo','GOV-SEC1':'fixture-rotation','GOV-APIGW1':'api-fixture',
  'IAM-1':role,'IAM-2':role,'IAM-3':role,'IAM-4':role,'IAM-5':role,'IAM-6':role,'IAM-7':role,
  'IAM-8':limited,'IAM-9':user,'IAM-10':user,'IAM-11':user,'IAM-12':user,'IAM-13':'AccountPasswordPolicy'
};

function expectations(status) {
  return Object.entries(resources).map(([control,id])=>{
    let resource=id;
    if (status==='FAIL' && control==='IAM-2') resource=limited;
    if (status==='UNKNOWN' && !['CIS-2.7','IAM-13'].includes(control)) resource='';
    return {control,status,resource};
  });
}

module.exports=[
  {name:'iam-governance-secure',textareas:{...getGovernance(true),in_iam:getIam(true)},
    expected:[...expectations('PASS'),{control:'IAM-3',status:'PASS',resource:user}]},
  {name:'iam-governance-insecure',textareas:{...getGovernance(false),in_iam:getIam(false)},
    expected:[...expectations('FAIL'),{control:'IAM-3',status:'FAIL',resource:user}]},
  {name:'iam-governance-uncollected',textareas:{in_vpcs:baseVpc},expected:expectations('UNKNOWN')}
];
