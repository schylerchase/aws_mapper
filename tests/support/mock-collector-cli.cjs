// Independent read-command contract. The fake executable has no network client and
// refuses every operation other than the inventory/identity commands named here.
const fs=require('node:fs'),path=require('node:path');
const definitions=[
  ['ec2 describe-vpcs','vpcs.json','vpcs','Vpcs'],['ec2 describe-subnets','subnets.json','subnets','Subnets'],
  ['ec2 describe-route-tables','route-tables.json','rts','RouteTables'],['ec2 describe-security-groups','security-groups.json','sgs','SecurityGroups'],
  ['ec2 describe-network-acls','network-acls.json','nacls','NetworkAcls'],['ec2 describe-network-interfaces','network-interfaces.json','enis','NetworkInterfaces'],
  ['ec2 describe-internet-gateways','internet-gateways.json','igws','InternetGateways'],['ec2 describe-nat-gateways','nat-gateways.json','nats','NatGateways'],
  ['ec2 describe-vpc-endpoints','vpc-endpoints.json','vpces','VpcEndpoints'],['ec2 describe-instances','ec2-instances.json','ec2','Reservations'],
  ['rds describe-db-instances','rds-instances.json','rds','DBInstances'],['lambda list-functions','lambda-functions.json','lambda','Functions'],
  ['elasticache describe-cache-clusters','elasticache-clusters.json','elasticache','CacheClusters'],['redshift describe-clusters','redshift-clusters.json','redshift','Clusters'],
  ['elbv2 describe-load-balancers','load-balancers.json','albs','LoadBalancers'],['elbv2 describe-target-groups','target-groups.json','tgs','TargetGroups'],
  ['ec2 describe-vpc-peering-connections','vpc-peering.json','peer','VpcPeeringConnections'],['ec2 describe-vpn-connections','vpn-connections.json','vpn','VpnConnections'],
  ['ec2 describe-transit-gateway-attachments','tgw-attachments.json','tgwatt','TransitGatewayAttachments'],['ec2 describe-volumes','volumes.json','vols','Volumes'],
  ['ec2 describe-snapshots','snapshots.json','snaps','Snapshots'],['s3api list-buckets','s3-buckets.json','s3','Buckets'],
  ['route53 list-hosted-zones','hosted-zones.json','r53','HostedZones'],['wafv2 list-web-acls','waf-web-acls.json','waf','WebACLs'],
  ['cloudfront list-distributions','cloudfront.json','cf','DistributionList.Items'],['iam get-account-authorization-details','iam.json','iam','RoleDetailList'],
  ['cloudtrail describe-trails','cloudtrail-trails.json','cloudtrail','trailList'],['cloudwatch describe-alarms','cloudwatch-alarms.json','cwalarms','MetricAlarms'],
  ['logs describe-log-groups','log-groups.json','loggroups','logGroups'],['ec2 describe-flow-logs','flow-logs.json','flowlogs','FlowLogs'],
  ['configservice describe-configuration-recorders','config-recorders.json','configrecorders','ConfigurationRecorders'],
  ['configservice describe-config-rules','config-rules.json','configrules','ConfigRules'],['configservice describe-conformance-packs','config-conformance-packs.json','configconformance','ConformancePackDetails'],
  ['securityhub get-enabled-standards','securityhub-standards.json','securityhub','StandardsSubscriptions'],['accessanalyzer list-analyzers','access-analyzers.json','accessanalyzer','analyzers'],
  ['secretsmanager list-secrets','secrets.json','secrets','SecretList'],['ssm describe-parameters','ssm-parameters.json','ssmparams','Parameters'],
  ['ecr describe-repositories','ecr-repositories.json','ecr','repositories'],['autoscaling describe-auto-scaling-groups','auto-scaling-groups.json','asg','AutoScalingGroups'],
  ['apigateway get-rest-apis','api-gateways.json','apigw','items'],['sns list-topics','sns-topics.json','sns','Topics'],['sqs list-queues','sqs-queues.json','sqs','QueueUrls']
];
const multistep=[
  ['r53-records.json','r53records','ResourceRecordSets'],['ecs-services.json','ecs','services'],
  ['kms-keys.json','kmskeys','Keys'],['guardduty-detectors.json','guardduty','Detectors']
];
const operations=new Set([...definitions.map(d=>d[0]),'sts get-caller-identity','configure get','ec2 describe-regions','ecs list-clusters','ecs list-services','ecs describe-services',
  'route53 list-resource-record-sets','kms list-keys','kms describe-key','kms get-key-rotation-status','guardduty list-detectors','guardduty get-detector']);
const sentinel='SYNTHETIC_METADATA_EXCLUSION_SENTINEL';

async function prepareResponses(dir){
  const {generateDemoContexts}=await import('../../src/modules/demo-data.js');
  const fixture={};
  for(const c of generateDemoContexts()){
    const groups={};
    for(const [key,payload] of Object.entries(c.textareas)){
      groups[key.slice(3)]=JSON.parse(JSON.stringify(payload,(_,v)=>Array.isArray(v)?v.slice(0,2):v));
    }
    fixture[c.folderRegion]=groups;
    if(c.folderRegion==='us-west-2')groups.vpcs.Vpcs=[];
    for(const fn of groups.lambda.Functions)fn.Environment={Variables:{FAKE_PASSWORD:sentinel}};
    for(const vpn of groups.vpn.VpnConnections){
      vpn.CustomerGatewayConfiguration=sentinel;
      vpn.Options.TunnelOptions=[{OutsideIpAddress:'192.0.2.9',PreSharedKey:sentinel}];
    }
    for(const rule of groups.configrules.ConfigRules)rule.InputParameters=sentinel;
    for(const pack of groups.configconformance.ConformancePackDetails)pack.ConformancePackInputParameters=[{ParameterName:'Test',ParameterValue:sentinel}];
    for(const svc of groups.ecs.services)svc.events=[{message:sentinel}];
    for(const secret of groups.secrets.SecretList)Object.assign(secret,{SecretString:sentinel,SecretBinary:sentinel});
    for(const param of groups.ssmparams.Parameters)param.Value=sentinel;
    for(const cf of groups.cf.DistributionList.Items){
      for(const origin of cf.Origins.Items)origin.CustomHeaders={Quantity:1,Items:[{HeaderName:'x-example',HeaderValue:sentinel}]};
    }
    groups.cloudtrail.trailList[0].IsLogging=undefined; // describe-trails omits status
    for(const bucket of groups.s3.Buckets)delete bucket.Versioning;
  }
  const file=path.join(dir,'fake-aws-responses.json');
  await fs.promises.writeFile(file,JSON.stringify(fixture));
  return file;
}

const option=(args,name)=>args.includes(name)?args[args.indexOf(name)+1]:undefined;
function deny(command){throw Error('AccessDeniedException: fixture denies '+command);}
function emptyLike(obj){
  if(Array.isArray(obj))return [];
  if(!obj||typeof obj!=='object')return obj;
  return Object.fromEntries(Object.entries(obj).map(([k,v])=>[k,emptyLike(v)]));
}

function fanout(command,args,data,mode){
  const zone=(option(args,'--hosted-zone-id')||'').replace('/hostedzone/','');
  const cluster=option(args,'--cluster'),service=option(args,'--services');
  const key=option(args,'--key-id'),detector=option(args,'--detector-id');
  const keyIds=['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002'];
  const detectors=['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'];
  const zones=data.r53.HostedZones,services=data.ecs.services;
  if(mode==='partial'&&((zone&&zones[1]?.Id.endsWith(zone))||(service&&services[1]&&args.includes(services[1].serviceArn))||
    (key&&command==='kms describe-key'&&key===keyIds[1])||(detector===detectors[1])))deny(command);
  if(command==='route53 list-resource-record-sets'){
    return {ResourceRecordSets:[{Name:'example.invalid.',Type:'A',TTL:60,ResourceRecords:[{Value:'192.0.2.1'}]},
      {Name:'validation.example.invalid.',Type:'TXT',TTL:30,ResourceRecords:[{Value:sentinel}]},
      {Name:'example.invalid.',Type:'SPF',TTL:60,ResourceRecords:[{Value:sentinel}]}]};
  }
  if(command==='ecs list-clusters')return {clusterArns:[...new Set(services.map(s=>s.clusterArn))]};
  if(command==='ecs list-services')return {serviceArns:services.filter(s=>s.clusterArn===cluster).map(s=>s.serviceArn)};
  if(command==='ecs describe-services')return {services:services.filter(s=>args.includes(s.serviceArn))};
  if(command==='kms list-keys')return {Keys:keyIds.map(KeyId=>({KeyId}))};
  if(command==='kms describe-key')return {KeyMetadata:{...data.kmskeys.Keys[0],KeyId:key,KeyManager:'CUSTOMER'}};
  if(command==='kms get-key-rotation-status')return {KeyRotationEnabled:key===keyIds[0]};
  if(command==='guardduty list-detectors')return {DetectorIds:detectors};
  if(command==='guardduty get-detector')return {Status:'ENABLED',Features:[{Name:'S3_DATA_EVENTS',Status:'ENABLED'}]};
  throw Error('Unsupported fixture operation '+command);
}

function runCli(args){
  if(args.includes('--version'))return console.log('aws-cli/2.0.0 synthetic');
  const i=args.findIndex((arg,i)=>operations.has(arg+' '+args[i+1]));
  const command=i===-1?'UNSUPPORTED':args[i]+' '+args[i+1];
  const region=option(args,'--region')||process.env.AWS_DEFAULT_REGION||'us-east-1';
  const mode=process.env.AWS_MAPPER_STUB_MODE||'complete';
  fs.appendFileSync(process.env.AWS_MAPPER_STUB_LOG,JSON.stringify({command,args,region})+'\n');
  if(i===-1)throw Error('Unexpected AWS invocation: '+args.join(' '));
  if(command==='configure get'){
    if(args[i+2]!=='region')throw Error('Unexpected local configuration key');
    return process.stdout.write(region+'\n');
  }
  if(mode==='all-error')deny(command);
  if(mode==='partial'&&command==='ec2 describe-subnets')deny(command);
  if(mode==='malformed'&&command==='ec2 describe-subnets')return process.stdout.write('{invalid}');
  const all=JSON.parse(fs.readFileSync(process.env.AWS_MAPPER_STUB_FIXTURES,'utf8')),data=all[region]||all['us-east-1'];
  const definition=definitions.find(d=>d[0]===command);
  let output;
  if(command==='ec2 describe-regions')output={Regions:Object.keys(all).map(RegionName=>({RegionName}))};
  else if(command==='sts get-caller-identity')output={Account:'111122223333',Arn:'arn:aws:iam::111122223333:role/Fixture'};
  else output=definition?data[definition[2]]:fanout(command,args,data,mode);
  if(mode==='empty'&&command!=='sts get-caller-identity'&&command!=='ec2 describe-regions')output=emptyLike(output);
  const query=option(args,'--query'),format=option(args,'--output');
  if(query==='Regions[].RegionName')output=output.Regions.map(r=>r.RegionName);
  else if(query?.startsWith('Vpcs[?IsDefault'))output=output.Vpcs.filter(v=>!v.IsDefault).map(v=>v.VpcId);
  else if(query==='Keys[].KeyId')output=output.Keys.map(k=>k.KeyId);
  else if(query && /^\w+(?:\[\])?$/.test(query))output=output[query.replace('[]','')];
  // Deliberately ignore projection for sensitive services: the collector must also
  // sanitize raw JSON locally, even if the CLI hands back unprojected fields.
  else if(query && !['lambda list-functions','cloudfront list-distributions','ec2 describe-vpn-connections','ssm describe-parameters','secretsmanager list-secrets','ecs describe-services','configservice describe-config-rules','configservice describe-conformance-packs'].includes(command))
    throw Error('Unimplemented fixture query for '+command+': '+query);
  if(output===undefined)throw Error('Invalid fixture field for '+command);
  process.stdout.write((format==='text'?(Array.isArray(output)?output.join('\t'):String(output)):JSON.stringify(output))+'\n');
}

if(require.main===module){
  try{runCli(process.env.AWS_MAPPER_SIMULATED_ARGS?JSON.parse(process.env.AWS_MAPPER_SIMULATED_ARGS):process.argv.slice(2))}catch(error){console.error(error.message);process.exitCode=1;}
}
module.exports={definitions,multistep,operations,prepareResponses,sentinel};

