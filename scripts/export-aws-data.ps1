#Requires -Version 7.0
<#
.SYNOPSIS
    Collect 46 AWS Network Mapper metadata inputs with PowerShell 7 and AWS CLI.
.EXAMPLE
    ./export-aws-data.ps1 -Profile staging -Region us-west-2 -OutputDir ./new-export
.EXAMPLE
    ./export-aws-data.ps1 -Profiles dev,staging -AllRegions -MaxParallel 8
#>
[CmdletBinding()]
param(
    [Alias("p","Profile")][string]$AwsProfile,
    [Alias("r")][string]$Region,
    [Alias("o")][string]$OutputDir,
    [switch]$AllRegions,
    [string[]]$Profiles,
    [int]$MaxParallel = 12
)

$ErrorActionPreference = "Stop"

# ─── Validation ────────────────────────────────────────────────
if ($AwsProfile -and ($AwsProfile -in @('.', '..') -or $AwsProfile -notmatch '^[a-zA-Z0-9_.-]+$')) {
    Write-Error "Invalid profile name. Use only letters, numbers, dots, hyphens, underscores."
    exit 1
}
if ($Region -and $Region -notmatch '^[a-zA-Z0-9-]+$') {
    Write-Error "Invalid region name. Use only letters, numbers, hyphens."
    exit 1
}

# Parse -Profiles into array, merge with -Profile for backward compat
$profileList = @()
if ($Profiles) {
    $profileList = @($Profiles | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    foreach ($p in $profileList) {
        if ($p -in @('.', '..') -or $p -notmatch '^[a-zA-Z0-9_.-]+$') {
            Write-Error "Invalid profile name '$p'. Use only letters, numbers, dots, hyphens, underscores."
            exit 1
        }
    }
}
if ($AwsProfile -and $profileList.Count -eq 0) {
    $profileList = @($AwsProfile)
}

# Check AWS CLI
if (-not (Get-Command aws -ErrorAction SilentlyContinue)) {
    Write-Error "AWS CLI not found. Install from https://aws.amazon.com/cli/"
    exit 1
}

# Source list is synchronized by scripts/sync-collector-catalog.cjs during the web build.
$catalog = @'
[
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
]
'@ | ConvertFrom-Json -AsHashtable
$env:AWS_PAGER = ''
$env:AWS_CLI_AUTO_PROMPT = 'off'
$env:AWS_DEFAULT_OUTPUT = 'json'

function Read-Region([string]$Name) {
    if ($Region) { return $Region }
    foreach ($r in @($env:AWS_REGION,$env:AWS_DEFAULT_REGION)) {
        if ($r -match '^[a-zA-Z0-9-]+$') { return $r }
    }
    $argsList = @('configure','get','region')
    if ($Name) { $argsList += '--profile',$Name }
    $configured = (& aws @argsList 2>$null | Out-String).Trim()
    if ($LASTEXITCODE -eq 0 -and $configured -match '^[a-zA-Z0-9-]+$') { return $configured }
    if ($AllRegions) { return 'us-east-1' }
    throw "No AWS region configured for '$Name'. Specify -Region or -AllRegions."
}

# Each work item runs in its own PowerShell runspace. It receives only arguments/data.
$collect = {
    param($Spec, [string[]]$Flags, [string]$OutPath)
    $ErrorActionPreference = 'Stop'
    $PSNativeCommandUseErrorActionPreference = $false
    function Read-Aws([string[]]$Call) {
        $message = "$($Call[0]) $($Call[1])"
        $lines = @(& aws @Flags @Call --output json 2>&1)
        if ($LASTEXITCODE -ne 0) {
            if (($lines | Out-String) -match 'AccessDenied|UnauthorizedOperation|not authorized|AuthorizationError') {
                throw "$message access denied"
            }
            throw "$message failed (exit $LASTEXITCODE)"
        }
        try { return ,(($lines | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] }) -join [Environment]::NewLine | ConvertFrom-Json -AsHashtable -NoEnumerate) }
        catch { throw "$message returned invalid JSON" }
    }
    function Read-Items($Doc, [string]$Key) {
        if ($Doc -isnot [System.Collections.IDictionary]) { throw "Invalid $Key response" }
        $value = $Doc
        foreach ($part in $Key.Split('.')) {
            if ($null -eq $value -or !$value.Contains($part)) { return ,@() }
            $value = $value[$part]
        }
        if ($null -eq $value) { return ,@() }
        if ($value -isnot [array]) { throw "Invalid $Key list" }
        return ,$value
    }
    function Select-Fields($Item, $Names) {
        $out = [ordered]@{}
        foreach ($key in $Names) { if ($Item.Contains($key)) { $out[$key] = $Item[$key] } }
        return $out
    }
    function Protect-Items($Items) {
        if ($Spec.file -in @('rds-instances.json','redshift-clusters.json')) {
            foreach ($r in $Items) {
                [void]$r.Remove('MasterUserPassword')
                if ($r.PendingModifiedValues) { [void]$r.PendingModifiedValues.Remove('MasterUserPassword') }
            }
        }
        if ($Spec.file -eq 'cloudwatch-alarms.json') {
            foreach ($r in $Items) { [void]$r.Remove('StateReason'); [void]$r.Remove('StateReasonData') }
        }
        if (!$Spec.fields) { return ,$Items }
        $out = foreach ($item in $Items) {
            $row = Select-Fields $item $Spec.fields
            switch ($Spec.file) {
                'lambda-functions.json' {
                    $names = @($row.Environment.VariableNames | Where-Object { $_ })
                    if ($row.Environment.Variables -is [System.Collections.IDictionary]) { $names = $row.Environment.Variables.psbase.Keys }
                    $vars = [ordered]@{}
                    foreach ($name in $names) { $vars[$name] = '[REDACTED]' }
                    $row.Environment = @{Variables=$vars}
                }
                'vpn-connections.json' {
                    if ($row.Options) { $row.Options = Select-Fields $row.Options @('StaticRoutesOnly','TunnelInsideIpVersion') }
                    $row.VgwTelemetry = @(foreach ($t in $row.VgwTelemetry) { Select-Fields $t @('OutsideIpAddress','Status','LastStatusChange','AcceptedRouteCount') })
                }
                'cloudfront.json' {
                    $row.Origins = @{Items=@(foreach ($origin in $row.Origins.Items) {
                        Select-Fields $origin @('Id','DomainName','OriginPath','S3OriginConfig','CustomOriginConfig','OriginAccessControlId')
                    })}
                }
            }
            $row
        }
        return ,@($out | Where-Object { $null -ne $_ })
    }
    function Read-Records {
        $file = Join-Path $OutPath 'hosted-zones.json'
        if (![IO.File]::Exists($file)) { throw 'Hosted zone discovery failed' }
        $zones = [IO.File]::ReadAllText($file) | ConvertFrom-Json -AsHashtable
        foreach ($zone in (Read-Items $zones 'HostedZones')) {
            $id = ([string]$zone.Id) -replace '^/hostedzone/',''
            if (!$id -or $id.StartsWith('-')) { throw 'Hosted zone is missing its ID' }
            $doc = Read-Aws @('route53','list-resource-record-sets','--hosted-zone-id',$id)
            foreach ($rr in (Read-Items $doc 'ResourceRecordSets')) {
                $rr.HostedZoneId = $id
                if ($rr.Type -in @('TXT','SPF')) { foreach ($value in $rr.ResourceRecords) { $value.Value='[REDACTED]' } }
                $rr
            }
        }
    }
    function Read-Services {
        $clusters = Read-Items (Read-Aws $Spec.cmd) 'clusterArns'
        foreach ($cluster in $clusters) {
            $services = Read-Items (Read-Aws @('ecs','list-services','--cluster',$cluster)) 'serviceArns'
            foreach ($id in $services) {
                $doc = Read-Aws @('ecs','describe-services','--cluster',$cluster,'--services',$id,'--query',$Spec.query)
                $rows = Read-Items $doc 'services'
                if ($doc.failures.Count -or $rows.Count -ne 1) { throw 'Incomplete ECS service description' }
                $rows[0]
            }
        }
    }
    function Read-Keys {
        foreach ($ref in (Read-Items (Read-Aws $Spec.cmd) 'Keys')) {
            $key = (Read-Aws @('kms','describe-key','--key-id',$ref.KeyId)).KeyMetadata
            if (!$key.KeyId) { throw 'Incomplete KMS key description' }
            if ($key.KeyManager -ne 'CUSTOMER') { continue }
            if ($key.KeySpec -eq 'SYMMETRIC_DEFAULT' -and $key.KeyUsage -eq 'ENCRYPT_DECRYPT' -and
                $key.Origin -notin @('EXTERNAL','AWS_CLOUDHSM','EXTERNAL_KEY_STORE') -and $key.KeyState -eq 'Enabled') {
                $rotation = Read-Aws @('kms','get-key-rotation-status','--key-id',$ref.KeyId)
                if ($rotation.KeyRotationEnabled -isnot [bool]) { throw 'Incomplete KMS rotation status' }
                $key.KeyRotationEnabled = $rotation.KeyRotationEnabled
            }
            $key
        }
    }
    function Read-Detectors {
        foreach ($id in (Read-Items (Read-Aws $Spec.cmd) 'DetectorIds')) {
            $detector = Read-Aws @('guardduty','get-detector','--detector-id',$id)
            if (!$detector.Status) { throw 'Incomplete GuardDuty detector description' }
            $detector.DetectorId = $id
            $detector
        }
    }
    try {
        $doc = switch ($Spec.kind) {
            'records'   { @{ResourceRecordSets=@(Read-Records)} }
            'ecs'       { @{services=@(Read-Services)} }
            'kms'       { @{Keys=@(Read-Keys)} }
            'guardduty' { @{Detectors=@(Read-Detectors)} }
            default {
                $call = @($Spec.cmd)
                if ($Spec.query) { $call += '--query',$Spec.query }
                Read-Aws $call
            }
        }
        if ($doc -isnot [System.Collections.IDictionary]) { throw 'Unexpected AWS response shape' }
        $roots = @($Spec.paths | ForEach-Object { $_.Split('.')[0] })
        if ($doc.Count -and !@($roots | Where-Object { $doc.Contains($_) }).Count) { throw 'Unexpected AWS response shape' }
        $out = [ordered]@{}
        $count = 0
        foreach ($key in $Spec.paths) {
            $items = Read-Items $doc $key
            $items = Protect-Items $items
            $count += $items.Count
            if ($key -eq 'DistributionList.Items') { $out.DistributionList=@{Items=$items} }
            else { $out[$key]=$items }
        }
        $text = ConvertTo-Json -InputObject $out -Depth 100 -Compress
        $file = Join-Path $OutPath $Spec.file
        $temporary = "$file.$([guid]::NewGuid()).tmp"
        try {
            [IO.File]::WriteAllText($temporary,$text,[Text.UTF8Encoding]::new($false))
            [IO.File]::Move($temporary,$file)
        } finally { if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) } }
        $status = if ($count) { 'OK' } else { 'EMPTY' }
        return @{label=$Spec.label;file=$Spec.file;status=$status;count=$count}
    } catch {
        # CLI output can contain response payloads. Log only the sanitized diagnostic.
        $detail = $_.Exception.Message
        if ($detail -notmatch '^(?:[\w-]+ [\w-]+ (?:access denied|failed \(exit \d+\)|returned invalid JSON)|Incomplete [\w -]+|Invalid [\w.]+ (?:list|response)|Unexpected AWS response shape|Hosted zone discovery failed|Hosted zone is missing its ID)$') {
            $detail = 'Could not collect or write this data source'
        }
        return @{label=$Spec.label;file=$Spec.file;status='ERROR';detail=$detail}
    }
}

function Export-Sources($Specs, [string[]]$Flags, [string]$OutPath) {
    [IO.Directory]::CreateDirectory($OutPath) | Out-Null
    $worker = $collect.ToString()
    # The record-set request needs the completed zone export. Other sources are independent.
    $results = @($Specs | Where-Object kind -ne 'records' | ForEach-Object -ThrottleLimit $MaxParallel -Parallel {
        & ([scriptblock]::Create($using:worker)) $_ $using:Flags $using:OutPath
    })
    foreach ($spec in @($Specs | Where-Object kind -eq 'records')) { $results += & $collect $spec $Flags $OutPath }
    [IO.File]::WriteAllText((Join-Path $OutPath '_export-log.json'),(ConvertTo-Json -InputObject $results -Depth 4),[Text.UTF8Encoding]::new($false))
    foreach ($r in $results) {
        Write-Host ("  {0}: {1} {2}" -f $r.label,$r.status,$r.detail)
        if ($r.status -eq 'ERROR') { $script:failures++ } else { $script:successes++ }
    }
}

function Export-Profile([string]$ProfileName,[string]$OutPath) {
    $base = @()
    if ($ProfileName) { $base += '--profile',$ProfileName }
    $reg = Read-Region $ProfileName
    Write-Host "Profile: $ProfileName / region: $reg"
    if (!$AllRegions) { Export-Sources $catalog ($base + @('--region',$reg)) $OutPath; return }
    $regionsRaw = & aws @base --region $reg ec2 describe-regions --output json 2>$null
    if ($LASTEXITCODE -ne 0) { throw 'ec2 describe-regions failed' }
    $regionDoc = ($regionsRaw -join [Environment]::NewLine) | ConvertFrom-Json -AsHashtable
    $regions = @($regionDoc.Regions | ForEach-Object { $_.RegionName } | Sort-Object -Unique)
    if (!$regions.Count -or @($regions | Where-Object { $_ -notmatch '^[a-zA-Z0-9-]+$' }).Count) { throw 'Invalid region discovery result' }
    Export-Sources @($catalog | Where-Object { $_.global }) ($base + @('--region',$reg)) $OutPath
    foreach ($r in $regions) { Export-Sources @($catalog | Where-Object { !$_.global }) ($base + @('--region',$r)) (Join-Path $OutPath $r) }
}

if ($MaxParallel -lt 1) { throw 'MaxParallel must be positive' }
if (!$OutputDir) { $OutputDir = './aws-export-'+(Get-Date -Format 'yyyyMMdd-HHmmss') }
$root = [IO.Path]::GetFullPath($OutputDir)
if ([IO.Directory]::Exists($root) -and @(Get-ChildItem -LiteralPath $root -Recurse -Filter '*.json' -File).Count) {
    throw "Output directory already contains JSON files; choose a fresh export directory: $root"
}
$successes=0; $failures=0
if (!$profileList.Count) { $profileList=@('') }
foreach ($name in $profileList) {
    $target = if ($Profiles) { Join-Path $root $name } else { $root }
    try { Export-Profile $name $target }
    catch {
        $failures++
        [IO.Directory]::CreateDirectory($target) | Out-Null
        [IO.File]::WriteAllText((Join-Path $target '_export-log.json'),'[{"label":"Profile discovery","status":"ERROR","detail":"Region discovery failed"}]')
        Write-Host "Could not collect profile '$name'. Check the profile and region."
    }
}
Write-Host "Output: $root ($successes successful or empty, $failures errors)"
if ($failures -and !$successes) { exit 2 }
