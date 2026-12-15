#!/usr/bin/env bash
# AWS Network Mapper inventory. The profile and region follow AWS CLI configuration.
# Examples: ./export-aws-data.sh -p staging -r us-west-2 -o ./new-export
#           ./export-aws-data.sh -P dev,staging -a
# Requires AWS CLI and Python 3. Collection errors are recorded in _export-log.json.
set -eu
python_bin=""
for candidate in python3 python; do
  if command -v "$candidate" >/dev/null 2>&1 && "$candidate" -c 'import sys;sys.exit(sys.version_info < (3,7))' >/dev/null 2>&1; then
    python_bin="$candidate"; break
  fi
done
if [ -z "$python_bin" ]; then echo 'Python 3.7+ is required to process inventory JSON.' >&2; exit 1; fi
exec "$python_bin" - "$@" <<'MAPPER_PYTHON'
import argparse
import concurrent.futures
import datetime
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import sys

# Synchronized from scripts/collector-catalog.json.
CATALOG = json.loads(r'''[
  {"label":"VPCs","file":"vpcs.json","cmd":["ec2","describe-vpcs"],"paths":["Vpcs"]},
  {"label":"Subnets","file":"subnets.json","cmd":["ec2","describe-subnets"],"paths":["Subnets"]},
  {"label":"Route Tables","file":"route-tables.json","cmd":["ec2","describe-route-tables"],"paths":["RouteTables"]},
  {"label":"Security Groups","file":"security-groups.json","cmd":["ec2","describe-security-groups"],"paths":["SecurityGroups"]},
  {"label":"Network ACLs","file":"network-acls.json","cmd":["ec2","describe-network-acls"],"paths":["NetworkAcls"]},
  {"label":"ENIs","file":"network-interfaces.json","cmd":["ec2","describe-network-interfaces"],"paths":["NetworkInterfaces"]},
  {"label":"Internet Gateways","file":"internet-gateways.json","cmd":["ec2","describe-internet-gateways"],"paths":["InternetGateways"]},
  {"label":"NAT Gateways","file":"nat-gateways.json","cmd":["ec2","describe-nat-gateways"],"paths":["NatGateways"]},
  {"label":"VPC Endpoints","file":"vpc-endpoints.json","cmd":["ec2","describe-vpc-endpoints"],"paths":["VpcEndpoints"]},
  {"label":"EC2 Instances","file":"ec2-instances.json","cmd":["ec2","describe-instances"],"paths":["Reservations"]},
  {"label":"RDS Instances","file":"rds-instances.json","cmd":["rds","describe-db-instances"],"paths":["DBInstances"]},
  {"label":"Lambda Functions","file":"lambda-functions.json","cmd":["lambda","list-functions"],"paths":["Functions"],"fields":["FunctionName","FunctionArn","Runtime","Role","Handler","CodeSize","Timeout","MemorySize","LastModified","Version","CodeSha256","KMSKeyArn","VpcConfig","Architectures","PackageType","TracingConfig","DeadLetterConfig","Layers","Environment"],"query":"{Functions:Functions[].{FunctionName:FunctionName,FunctionArn:FunctionArn,Runtime:Runtime,Role:Role,Handler:Handler,CodeSize:CodeSize,Timeout:Timeout,MemorySize:MemorySize,LastModified:LastModified,Version:Version,CodeSha256:CodeSha256,KMSKeyArn:KMSKeyArn,VpcConfig:VpcConfig,Architectures:Architectures,PackageType:PackageType,TracingConfig:TracingConfig,DeadLetterConfig:DeadLetterConfig,Layers:Layers,Environment:{VariableNames:keys(not_null(Environment.Variables, `{}`))}}}"},
  {"label":"ElastiCache","file":"elasticache-clusters.json","cmd":["elasticache","describe-cache-clusters","--show-cache-node-info"],"paths":["CacheClusters"]},
  {"label":"Redshift","file":"redshift-clusters.json","cmd":["redshift","describe-clusters"],"paths":["Clusters"]},
  {"label":"ALBs / NLBs","file":"load-balancers.json","cmd":["elbv2","describe-load-balancers"],"paths":["LoadBalancers"]},
  {"label":"Target Groups","file":"target-groups.json","cmd":["elbv2","describe-target-groups"],"paths":["TargetGroups"]},
  {"label":"VPC Peering","file":"vpc-peering.json","cmd":["ec2","describe-vpc-peering-connections"],"paths":["VpcPeeringConnections"]},
  {"label":"VPN Connections","file":"vpn-connections.json","cmd":["ec2","describe-vpn-connections"],"paths":["VpnConnections"],"fields":["VpnConnectionId","State","Type","CustomerGatewayId","VpnGatewayId","TransitGatewayId","Category","Routes","Tags","Options","VgwTelemetry"],"query":"{VpnConnections:VpnConnections[].{VpnConnectionId:VpnConnectionId,State:State,Type:Type,CustomerGatewayId:CustomerGatewayId,VpnGatewayId:VpnGatewayId,TransitGatewayId:TransitGatewayId,Category:Category,Routes:Routes,Tags:Tags,Options:{StaticRoutesOnly:Options.StaticRoutesOnly,TunnelInsideIpVersion:Options.TunnelInsideIpVersion},VgwTelemetry:VgwTelemetry[].{OutsideIpAddress:OutsideIpAddress,Status:Status,LastStatusChange:LastStatusChange,AcceptedRouteCount:AcceptedRouteCount}}}"},
  {"label":"TGW Attachments","file":"tgw-attachments.json","cmd":["ec2","describe-transit-gateway-attachments"],"paths":["TransitGatewayAttachments"]},
  {"label":"EBS Volumes","file":"volumes.json","cmd":["ec2","describe-volumes"],"paths":["Volumes"]},
  {"label":"EBS Snapshots","file":"snapshots.json","cmd":["ec2","describe-snapshots","--owner-ids","self"],"paths":["Snapshots"]},
  {"label":"S3 Buckets","file":"s3-buckets.json","cmd":["s3api","list-buckets"],"paths":["Buckets"],"global":true},
  {"label":"Route 53 Zones","file":"hosted-zones.json","cmd":["route53","list-hosted-zones"],"paths":["HostedZones"],"global":true},
  {"label":"WAF WebACLs","file":"waf-web-acls.json","cmd":["wafv2","list-web-acls","--scope","REGIONAL"],"paths":["WebACLs"]},
  {"label":"CloudFront","file":"cloudfront.json","cmd":["cloudfront","list-distributions"],"paths":["DistributionList.Items"],"global":true,"fields":["Id","ARN","DomainName","Status","Enabled","Aliases","PriceClass","WebACLId","HttpVersion","IsIPV6Enabled","ViewerCertificate","Logging","DefaultCacheBehavior","CacheBehaviors","Restrictions","Origins"],"query":"{DistributionList:{Items:DistributionList.Items[].{Id:Id,ARN:ARN,DomainName:DomainName,Status:Status,Enabled:Enabled,Aliases:Aliases,PriceClass:PriceClass,WebACLId:WebACLId,HttpVersion:HttpVersion,IsIPV6Enabled:IsIPV6Enabled,ViewerCertificate:ViewerCertificate,Logging:Logging,DefaultCacheBehavior:DefaultCacheBehavior,CacheBehaviors:CacheBehaviors,Restrictions:Restrictions,Origins:{Items:Origins.Items[].{Id:Id,DomainName:DomainName,OriginPath:OriginPath,S3OriginConfig:S3OriginConfig,CustomOriginConfig:CustomOriginConfig,OriginAccessControlId:OriginAccessControlId}}}}}"},
  {"label":"IAM Authorization","file":"iam.json","cmd":["iam","get-account-authorization-details"],"paths":["RoleDetailList","UserDetailList","GroupDetailList","Policies"],"global":true},
  {"label":"CloudTrail Trails","file":"cloudtrail-trails.json","cmd":["cloudtrail","describe-trails"],"paths":["trailList"]},
  {"label":"CloudWatch Alarms","file":"cloudwatch-alarms.json","cmd":["cloudwatch","describe-alarms"],"paths":["MetricAlarms","CompositeAlarms"]},
  {"label":"CloudWatch Log Groups","file":"log-groups.json","cmd":["logs","describe-log-groups"],"paths":["logGroups"]},
  {"label":"VPC Flow Logs","file":"flow-logs.json","cmd":["ec2","describe-flow-logs"],"paths":["FlowLogs"]},
  {"label":"Config Recorders","file":"config-recorders.json","cmd":["configservice","describe-configuration-recorders"],"paths":["ConfigurationRecorders"]},
  {"label":"Config Rules","file":"config-rules.json","cmd":["configservice","describe-config-rules"],"paths":["ConfigRules"],"fields":["ConfigRuleArn","ConfigRuleId","ConfigRuleName","ConfigRuleState","Scope","Source","EvaluationModes","MaximumExecutionFrequency","CreatedBy"],"query":"{ConfigRules:ConfigRules[].{ConfigRuleArn:ConfigRuleArn,ConfigRuleId:ConfigRuleId,ConfigRuleName:ConfigRuleName,ConfigRuleState:ConfigRuleState,Scope:Scope,Source:Source,EvaluationModes:EvaluationModes,MaximumExecutionFrequency:MaximumExecutionFrequency,CreatedBy:CreatedBy}}"},
  {"label":"Config Conformance","file":"config-conformance-packs.json","cmd":["configservice","describe-conformance-packs"],"paths":["ConformancePackDetails"],"fields":["ConformancePackName","ConformancePackArn","ConformancePackId","LastUpdateRequestedTime","CreatedBy"],"query":"{ConformancePackDetails:ConformancePackDetails[].{ConformancePackName:ConformancePackName,ConformancePackArn:ConformancePackArn,ConformancePackId:ConformancePackId,LastUpdateRequestedTime:LastUpdateRequestedTime,CreatedBy:CreatedBy}}"},
  {"label":"Security Hub Standards","file":"securityhub-standards.json","cmd":["securityhub","get-enabled-standards"],"paths":["StandardsSubscriptions"]},
  {"label":"IAM Access Analyzer","file":"access-analyzers.json","cmd":["accessanalyzer","list-analyzers"],"paths":["analyzers"]},
  {"label":"Secrets Manager","file":"secrets.json","cmd":["secretsmanager","list-secrets"],"paths":["SecretList"],"fields":["ARN","Name","KmsKeyId","RotationEnabled","RotationLambdaARN","RotationRules","LastRotatedDate","LastChangedDate","LastAccessedDate","DeletedDate","CreatedDate","OwningService","PrimaryRegion"],"query":"{SecretList:SecretList[].{ARN:ARN,Name:Name,KmsKeyId:KmsKeyId,RotationEnabled:RotationEnabled,RotationLambdaARN:RotationLambdaARN,RotationRules:RotationRules,LastRotatedDate:LastRotatedDate,LastChangedDate:LastChangedDate,LastAccessedDate:LastAccessedDate,DeletedDate:DeletedDate,CreatedDate:CreatedDate,OwningService:OwningService,PrimaryRegion:PrimaryRegion}}"},
  {"label":"SSM Parameters","file":"ssm-parameters.json","cmd":["ssm","describe-parameters"],"paths":["Parameters"],"fields":["Name","Type","KeyId","LastModifiedDate","Version","Tier","DataType"],"query":"{Parameters:Parameters[].{Name:Name,Type:Type,KeyId:KeyId,LastModifiedDate:LastModifiedDate,Version:Version,Tier:Tier,DataType:DataType}}"},
  {"label":"ECR Repositories","file":"ecr-repositories.json","cmd":["ecr","describe-repositories"],"paths":["repositories"]},
  {"label":"Auto Scaling Groups","file":"auto-scaling-groups.json","cmd":["autoscaling","describe-auto-scaling-groups"],"paths":["AutoScalingGroups"]},
  {"label":"API Gateway REST APIs","file":"api-gateways.json","cmd":["apigateway","get-rest-apis"],"paths":["items"]},
  {"label":"SNS Topics","file":"sns-topics.json","cmd":["sns","list-topics"],"paths":["Topics"]},
  {"label":"SQS Queues","file":"sqs-queues.json","cmd":["sqs","list-queues"],"paths":["QueueUrls"]},
  {"label":"Route 53 record sets","file":"r53-records.json","cmd":["route53","list-resource-record-sets"],"paths":["ResourceRecordSets"],"kind":"records","global":true},
  {"label":"ECS services","file":"ecs-services.json","cmd":["ecs","list-clusters"],"paths":["services"],"kind":"ecs","fields":["serviceArn","serviceName","clusterArn","status","desiredCount","runningCount","pendingCount","launchType","taskDefinition","platformVersion","networkConfiguration","loadBalancers","roleArn","schedulingStrategy","deploymentController","enableExecuteCommand","propagateTags","tags"],"query":"{services:services[].{serviceArn:serviceArn,serviceName:serviceName,clusterArn:clusterArn,status:status,desiredCount:desiredCount,runningCount:runningCount,pendingCount:pendingCount,launchType:launchType,taskDefinition:taskDefinition,platformVersion:platformVersion,networkConfiguration:networkConfiguration,loadBalancers:loadBalancers,roleArn:roleArn,schedulingStrategy:schedulingStrategy,deploymentController:deploymentController,enableExecuteCommand:enableExecuteCommand,propagateTags:propagateTags,tags:tags},failures:failures[].{reason:reason}}"},
  {"label":"KMS customer keys","file":"kms-keys.json","cmd":["kms","list-keys"],"paths":["Keys"],"kind":"kms"},
  {"label":"GuardDuty detectors","file":"guardduty-detectors.json","cmd":["guardduty","list-detectors"],"paths":["Detectors"],"kind":"guardduty"}
]''')
os.environ.update(AWS_PAGER='', AWS_CLI_AUTO_PROMPT='off', AWS_DEFAULT_OUTPUT='json')

class CollectionError(Exception):
    pass

def aws(flags, args):
    command = ' '.join(args[:2])
    result = subprocess.run(['aws', *flags, *args, '--output', 'json'], capture_output=True)
    if result.returncode:
        denied = re.search(rb'AccessDenied|UnauthorizedOperation|not authorized|AuthorizationError', result.stderr, re.I)
        raise CollectionError(command + (' access denied' if denied else ' failed (exit %d)' % result.returncode))
    try:
        doc = json.loads(result.stdout)
    except (ValueError, UnicodeError):
        raise CollectionError(command + ' returned invalid JSON')
    if not isinstance(doc, dict):
        raise CollectionError(command + ' returned an unexpected shape')
    return doc

def items(doc, path):
    value = doc
    for key in path.split('.'):
        if value is None or key not in value:
            return []
        value = value[key]
    if value is None:
        return []
    if not isinstance(value, list):
        raise CollectionError('Invalid ' + path + ' list')
    return value

def select(obj, fields):
    return {k:obj[k] for k in fields if k in obj}

def protect(spec, records):
    if spec['file'] in ('rds-instances.json','redshift-clusters.json'):
        for row in records:
            row.pop('MasterUserPassword',None)
            (row.get('PendingModifiedValues') or {}).pop('MasterUserPassword',None)
    if spec['file'] == 'cloudwatch-alarms.json':
        for row in records:
            row.pop('StateReason',None); row.pop('StateReasonData',None)
    if 'fields' not in spec:
        return records
    out = []
    for item in records:
        row = select(item, spec['fields'])
        if spec['file'] == 'lambda-functions.json':
            env = row.get('Environment') or {}
            names = env.get('VariableNames') or list(env.get('Variables') or {})
            row['Environment'] = {'Variables':{name:'[REDACTED]' for name in names}}
        elif spec['file'] == 'vpn-connections.json':
            if row.get('Options'):
                row['Options'] = select(row['Options'], ['StaticRoutesOnly','TunnelInsideIpVersion'])
            row['VgwTelemetry'] = [select(t, ['OutsideIpAddress','Status','LastStatusChange','AcceptedRouteCount'])
                                   for t in row.get('VgwTelemetry') or []]
        elif spec['file'] == 'cloudfront.json':
            origin_fields = ['Id','DomainName','OriginPath','S3OriginConfig','CustomOriginConfig','OriginAccessControlId']
            row['Origins'] = {'Items':[select(o, origin_fields) for o in (row.get('Origins') or {}).get('Items') or []]}
        out.append(row)
    return out

def records_for_zones(scope, flags):
    zone_file = scope / 'hosted-zones.json'
    if not zone_file.is_file():
        raise CollectionError('Hosted zone discovery failed')
    zones = items(json.loads(zone_file.read_text(encoding='utf-8-sig')), 'HostedZones')
    for zone in zones:
        zid = str(zone.get('Id') or '').split('/')[-1]
        if not zid or zid.startswith('-'):
            raise CollectionError('Hosted zone is missing its ID')
        result = aws(flags, ['route53','list-resource-record-sets','--hosted-zone-id',zid])
        for rr in items(result,'ResourceRecordSets'):
            rr['HostedZoneId'] = zid
            if rr.get('Type') in ('TXT','SPF'):
                rr['ResourceRecords'] = [{'Value':'[REDACTED]'} for _ in rr.get('ResourceRecords') or []]
            yield rr

def ecs_services(spec, flags):
    for cluster in items(aws(flags,spec['cmd']), 'clusterArns'):
        service_list = aws(flags, ['ecs','list-services','--cluster',cluster])
        for service in items(service_list,'serviceArns'):
            response = aws(flags, ['ecs','describe-services','--cluster',cluster,'--services',service,'--query',spec['query']])
            found = items(response,'services')
            if response.get('failures') or len(found) != 1:
                raise CollectionError('Incomplete ECS service description')
            yield found[0]

def customer_keys(spec, flags):
    for ref in items(aws(flags,spec['cmd']), 'Keys'):
        key = aws(flags,['kms','describe-key','--key-id',ref['KeyId']]).get('KeyMetadata',{})
        if not key.get('KeyId'):
            raise CollectionError('Incomplete KMS key description')
        if key.get('KeyManager') != 'CUSTOMER':
            continue
        if (key.get('KeySpec') == 'SYMMETRIC_DEFAULT' and key.get('KeyUsage') == 'ENCRYPT_DECRYPT'
                and key.get('KeyState') == 'Enabled' and key.get('Origin') not in ('EXTERNAL','AWS_CLOUDHSM','EXTERNAL_KEY_STORE')):
            rotation = aws(flags,['kms','get-key-rotation-status','--key-id',ref['KeyId']]).get('KeyRotationEnabled')
            if not isinstance(rotation,bool):
                raise CollectionError('Incomplete KMS rotation status')
            key['KeyRotationEnabled'] = rotation
        yield key

def detectors(spec, flags):
    for identifier in items(aws(flags,spec['cmd']), 'DetectorIds'):
        details = aws(flags,['guardduty','get-detector','--detector-id',identifier])
        if not details.get('Status'):
            raise CollectionError('Incomplete GuardDuty detector description')
        yield dict(details,DetectorId=identifier)

def collect(spec, scope, flags):
    kind = spec.get('kind')
    if kind == 'records': doc = {'ResourceRecordSets':list(records_for_zones(scope,flags))}
    elif kind == 'ecs': doc = {'services':list(ecs_services(spec,flags))}
    elif kind == 'kms': doc = {'Keys':list(customer_keys(spec,flags))}
    elif kind == 'guardduty': doc = {'Detectors':list(detectors(spec,flags))}
    else: doc = aws(flags,spec['cmd']+(['--query',spec['query']] if 'query' in spec else []))
    if doc and not any(path.split('.')[0] in doc for path in spec['paths']):
        raise CollectionError('Unexpected AWS response shape')
    output, count = {}, 0
    for path in spec['paths']:
        group = protect(spec, items(doc,path))
        count += len(group)
        if path == 'DistributionList.Items': output['DistributionList']={'Items':group}
        else: output[path]=group
    file=scope/spec['file']
    with tempfile.NamedTemporaryFile('w',encoding='utf-8',dir=scope,suffix='.tmp',delete=False) as temporary:
        tempname=temporary.name
        try: json.dump(output,temporary,ensure_ascii=False)
        except BaseException:
            temporary.close(); os.unlink(tempname); raise
    try: os.replace(tempname,file)
    finally:
        if os.path.exists(tempname): os.unlink(tempname)
    return count

def collect_scope(specs, scope, flags, parallel):
    scope.mkdir(parents=True,exist_ok=True)
    def run(spec):
        entry = {'label':spec['label'],'file':spec['file']}
        try:
            count = collect(spec,scope,flags)
            return dict(entry,status='OK' if count else 'EMPTY',count=count)
        except CollectionError as err:
            return dict(entry,status='ERROR',detail=str(err))
        except (KeyError,TypeError,AttributeError,OSError,ValueError):
            return dict(entry,status='ERROR',detail='Could not collect or write this data source')
    with concurrent.futures.ThreadPoolExecutor(max_workers=parallel) as pool:
        result = list(pool.map(run,[s for s in specs if s.get('kind') != 'records']))
    result.extend(run(s) for s in specs if s.get('kind') == 'records')
    (scope/'_export-log.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
    for entry in result: print(entry['label']+': '+entry['status']+' '+entry.get('detail',''),flush=True)
    return result

def region_for(args, flags):
    reg = args.region or os.getenv('AWS_REGION') or os.getenv('AWS_DEFAULT_REGION')
    if not reg:
        result = subprocess.run(['aws',*flags,'configure','get','region'],capture_output=True)
        reg = result.stdout.decode().strip() if not result.returncode else ''
    if not reg and args.all_regions: reg = 'us-east-1'
    if not reg or not re.fullmatch('[a-zA-Z0-9-]+',reg):
        raise CollectionError('Specify a valid AWS region or use -a.')
    return reg

def export_profile(args, profile, scope):
    flags = ['--profile',profile] if profile else []
    reg=region_for(args,flags)
    regional_flags=flags+['--region',reg]
    print('Profile: '+(profile or 'default')+' / region: '+reg,flush=True)
    if not args.all_regions:
        return collect_scope(CATALOG,scope,regional_flags,args.max_parallel)
    result = aws(regional_flags,['ec2','describe-regions'])
    regions = sorted(set(r['RegionName'] for r in items(result,'Regions')))
    if not regions or not all(re.fullmatch('[a-zA-Z0-9-]+',r) for r in regions):
        raise CollectionError('Invalid region discovery result')
    logs = collect_scope([s for s in CATALOG if s.get('global')],scope,regional_flags,args.max_parallel)
    for region in regions:
        logs.extend(collect_scope([s for s in CATALOG if not s.get('global')],scope/region,flags+['--region',region],args.max_parallel))
    return logs

def main():
    parser=argparse.ArgumentParser(description='Collect read-only AWS inventory for AWS Network Mapper.',allow_abbrev=False)
    parser.add_argument('-p','--profile'); parser.add_argument('-P','--profiles')
    parser.add_argument('-r','--region'); parser.add_argument('-a','--all-regions',action='store_true')
    parser.add_argument('-o','--output','--output-dir',dest='output');parser.add_argument('-j','--max-parallel',type=int,default=6)
    args=parser.parse_args()
    profiles=[x.strip() for x in args.profiles.split(',')] if args.profiles else [args.profile or '']
    if any(p in ('.','..') or not re.fullmatch('[a-zA-Z0-9_.-]+',p) for p in profiles if p) or (args.profiles and '' in profiles):
        parser.error('Invalid profile name')
    if args.max_parallel<1 or not shutil.which('aws'):parser.error('AWS CLI and positive max-parallel are required')
    root=Path(args.output or ('aws-export-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S')))
    if root.exists() and any(root.rglob('*.json')):parser.error('Output directory contains JSON files; choose a fresh export directory')
    logs=[]
    for profile in profiles:
        scope=root/profile if args.profiles else root
        try: logs.extend(export_profile(args,profile,scope))
        except (CollectionError,OSError,KeyError,ValueError) as err:
            detail=str(err) if isinstance(err,CollectionError) else 'Profile discovery failed'
            failure={'label':'Profile discovery','status':'ERROR','detail':detail}
            print('Profile '+(profile or 'default')+': '+detail,file=sys.stderr)
            scope.mkdir(parents=True,exist_ok=True)
            (scope/'_export-log.json').write_text(json.dumps([failure]),encoding='utf-8')
            logs.append(failure)
    print('Output: '+str(root),flush=True)
    return 0 if any(r['status'] in ('OK','EMPTY') for r in logs) else 2

sys.exit(main())
MAPPER_PYTHON
