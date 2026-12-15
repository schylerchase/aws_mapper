// Collector-shaped regional examples. These are metadata only; no API calls or secret values.
const stamp = '2026-11-15T12:00:00.000Z';

function monitoring(scope, inventory, ids) {
  const {id, region, index, slug} = scope;
  const group = '/aws/cloudtrail/demo-' + slug;
  const groupArn = 'arn:aws:logs:' + region + ':' + id + ':log-group:' + group;
  const alarms = ['OK','ALARM'].map((StateValue,i) => ({
    AlarmName:slug+'-cpu-'+i, AlarmArn:'arn:aws:cloudwatch:'+region+':'+id+':alarm:'+slug+'-cpu-'+i,
    StateValue, MetricName:'CPUUtilization', Namespace:'AWS/EC2', Statistic:'Average', Period:300,
    EvaluationPeriods:2, Threshold:80, ComparisonOperator:'GreaterThanThreshold', AlarmActions:[ids.topic],
    Dimensions:[{Name:'InstanceId',Value:inventory.ec2.Reservations[0].Instances[i].InstanceId}]
  }));
  const flows = inventory.vpcs.Vpcs.map((v,i)=>({
    FlowLogId:'fl-demo-'+slug+'-'+i, AccountId:id, ResourceId:v.VpcId, TrafficType:'ALL',
    FlowLogStatus:'ACTIVE', DeliverLogsStatus:index && i===0?'FAILED':'SUCCESS',
    LogDestinationType:'cloud-watch-logs', LogGroupName:group, LogDestination:groupArn,
    CreationTime:stamp, MaxAggregationInterval:600
  }));
  return {
    cloudtrail:{trailList:[{Name:slug+'-audit',TrailARN:'arn:aws:cloudtrail:'+region+':'+id+':trail/'+slug+'-audit',
      HomeRegion:region,IsLogging:true,IsMultiRegionTrail:!index,LogFileValidationEnabled:true,
      S3BucketName:inventory.s3.Buckets[0].Name,KmsKeyId:ids.key,CloudWatchLogsLogGroupArn:groupArn+':*'}]},
    cwalarms:{MetricAlarms:alarms},
    loggroups:{logGroups:[{logGroupName:group,arn:groupArn+':*',logGroupArn:groupArn,retentionInDays:90,storedBytes:1024,kmsKeyId:ids.key}]},
    flowlogs:{FlowLogs:flows},
    guardduty:{Detectors:[{DetectorId:index?'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb':'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      Status:'ENABLED',FindingPublishingFrequency:'FIFTEEN_MINUTES',Features:[
        {Name:'S3_DATA_EVENTS',Status:'ENABLED'},{Name:'EKS_AUDIT_LOGS',Status:index?'DISABLED':'ENABLED'}]}]}
  };
}

function configuration({id,region,slug,index},ids) {
  const configArn='arn:aws:config:'+region+':'+id+':';
  const recordingGroup=index?{allSupported:false,includeGlobalResourceTypes:false,resourceTypes:['AWS::EC2::VPC']}:
    {allSupported:true,includeGlobalResourceTypes:true,resourceTypes:[]};
  return {
    configrecorders:{ConfigurationRecorders:[{name:slug+'-recorder',roleARN:ids.configRole,recordingGroup}]},
    configrules:{ConfigRules:[{ConfigRuleName:slug+'-volume-encryption',ConfigRuleArn:configArn+'config-rule/config-rule-demo',
      ConfigRuleState:'ACTIVE',Source:{Owner:'AWS',SourceIdentifier:'ENCRYPTED_VOLUMES'},Scope:{ComplianceResourceTypes:['AWS::EC2::Volume']}}]},
    configconformance:{ConformancePackDetails:[{ConformancePackName:slug+'-baseline',ConformancePackId:'conformance-pack-'+slug,
      ConformancePackArn:configArn+'conformance-pack/'+slug+'-baseline/conformance-pack-'+slug,LastUpdateRequestedTime:stamp}]},
    securityhub:{StandardsSubscriptions:[{StandardsArn:'arn:aws:securityhub:'+region+'::standards/aws-foundational-security-best-practices/v/1.0.0',
      StandardsSubscriptionArn:'arn:aws:securityhub:'+region+':'+id+':subscription/aws-foundational-security-best-practices/v/1.0.0',StandardsStatus:'READY'}]},
    accessanalyzer:{analyzers:[{analyzerName:slug+'-access',arn:'arn:aws:access-analyzer:'+region+':'+id+':analyzer/'+slug+'-access',
      type:'ACCOUNT',status:'ACTIVE',createdAt:stamp}]}
  };
}

function encryption({id,region,slug,index},ids){
  return {
    kmskeys:{Keys:[{AWSAccountId:id,Arn:ids.key,KeyId:ids.key.split('/').pop(),Description:slug+' inventory key',
      KeyManager:'CUSTOMER',KeyState:'Enabled',KeyUsage:'ENCRYPT_DECRYPT',KeySpec:'SYMMETRIC_DEFAULT',Enabled:true,KeyRotationEnabled:!index}]},
    secrets:{SecretList:[{Name:'demo/'+slug+'/database',ARN:'arn:aws:secretsmanager:'+region+':'+id+':secret:demo/'+slug+'/database-ABC123',
      Description:'Fictional database credential metadata',KmsKeyId:ids.key,RotationEnabled:!index,LastChangedDate:stamp,
      ...(!index?{RotationRules:{AutomaticallyAfterDays:30},LastRotatedDate:stamp}:{})}]},
    ssmparams:{Parameters:[{Name:'/demo/'+slug+'/database',Type:'SecureString',KeyId:ids.key,Version:2,LastModifiedDate:stamp},
      {Name:'/demo/'+slug+'/stage',Type:'String',Version:1,LastModifiedDate:stamp}]}
  };
}

function integrations(scope,inventory,ids) {
  const {id,region,slug,index}=scope;
  const vpc=inventory.vpcs.Vpcs[0].VpcId;
  const subnets=inventory.subnets.Subnets.filter(s=>s.VpcId===vpc);
  const instances=inventory.ec2.Reservations[0].Instances.filter(i=>i.VpcId===vpc&&i.State.Name==='running').slice(0,2);
  const group=slug+'-web-asg';
  instances.forEach(i=>i.Tags.push({Key:'aws:autoscaling:groupName',Value:group}));
  const endpoint=inventory.vpces.VpcEndpoints.find(e=>e.VpcId===vpc&&e.ServiceName.endsWith('.execute-api'));
  const repo='demo/'+slug+'/web';
  return {
    ecr:{repositories:[{repositoryArn:'arn:aws:ecr:'+region+':'+id+':repository/'+repo,registryId:id,repositoryName:repo,
      repositoryUri:id+'.dkr.ecr.'+region+'.amazonaws.com/'+repo,imageTagMutability:index?'MUTABLE':'IMMUTABLE',
      imageScanningConfiguration:{scanOnPush:!index},encryptionConfiguration:{encryptionType:'KMS',kmsKey:ids.key}}]},
    asg:{AutoScalingGroups:[{AutoScalingGroupName:group,MinSize:1,MaxSize:4,DesiredCapacity:instances.length,
      AvailabilityZones:[...new Set(subnets.map(s=>s.AvailabilityZone))],VPCZoneIdentifier:subnets.map(s=>s.SubnetId).join(','),
      Instances:instances.map(i=>({InstanceId:i.InstanceId,AvailabilityZone:i.Placement.AvailabilityZone,HealthStatus:'Healthy',LifecycleState:'InService'}))}]},
    apigw:{items:[{id:'exampleapi'+index,name:slug+'-service',createdDate:stamp,disableExecuteApiEndpoint:false,
      endpointConfiguration:endpoint?{types:['PRIVATE'],vpcEndpointIds:[endpoint.VpcEndpointId]}:{types:['REGIONAL']}}]},
    sns:{Topics:[{TopicArn:ids.topic}]},
    sqs:{QueueUrls:['https://sqs.'+region+'.amazonaws.com/'+id+'/demo-'+slug]}
  };
}

export function demoGovernance(scope,inventory){
  const {id,region,slug,index}=scope;
  const keyId='00000000-0000-4000-8000-00000000000'+(index+1);
  const ids={key:'arn:aws:kms:'+region+':'+id+':key/'+keyId,topic:'arn:aws:sns:'+region+':'+id+':demo-'+slug,
    configRole:'arn:aws:iam::'+id+':role/ConfigRecorderRole'};
  return {...monitoring(scope,inventory,ids),...configuration(scope,ids),...encryption(scope,ids),...integrations(scope,inventory,ids)};
}

