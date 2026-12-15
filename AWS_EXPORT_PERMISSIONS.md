# AWS Export Permissions

AWS Network Mapper only needs read-only inventory access. The simplest setup is
an AWS CLI profile, role, or SSO permission set with the AWS managed
`ReadOnlyAccess` policy. For security-focused dashboards, adding
`SecurityAudit` usually fills more IAM, Security Hub, Access Analyzer,
GuardDuty, and Config data.

If you need a narrower custom policy, start with the actions below. All actions
can use `Resource: "*"` because these AWS inventory/list APIs either require it
or are account/region scoped.

## Permission Preflight

Use the interactive profile helper if you need to create a profile or refresh an
MFA session profile:

```powershell
.\scripts\onboard-aws-profile.ps1
.\scripts\onboard-aws-profile.ps1 -Profile my-profile-mfa -SourceProfile my-profile -Region us-east-1 -Mfa
```

For MFA onboarding, `-Profile` is the profile you use for mapper commands.
`-SourceProfile` is only the long-term credential source used to mint the
temporary session token.

Use the standalone permission checker before running a full export:

```powershell
.\scripts\enumerate-aws-permissions.ps1 -Profile my-profile -Region us-east-1 -Quick
.\scripts\enumerate-aws-permissions.ps1 -Profile my-profile -AllRegions -OutputPath .\aws-permission-report.json
```

The checker prints each mapper action as `OK`, `MISSING`, `UNTESTED`, or
`ERROR`. `-Quick` tests the high-signal parent permissions first; omit it for
the slower exhaustive sweep. The collectors attempt each permitted source independently and
record denied or incomplete calls in `_export-log.json`.

## Full Exporter Action List

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AwsMapperReadOnlyInventory",
      "Effect": "Allow",
      "Action": [
        "access-analyzer:ListAnalyzers",
        "apigateway:GET",
        "autoscaling:DescribeAutoScalingGroups",
        "cloudfront:ListDistributions",
        "cloudtrail:DescribeTrails",
        "cloudwatch:DescribeAlarms",
        "config:DescribeConfigurationRecorders",
        "config:DescribeConfigRules",
        "config:DescribeConformancePacks",
        "ec2:DescribeFlowLogs",
        "ec2:DescribeInstances",
        "ec2:DescribeInternetGateways",
        "ec2:DescribeNatGateways",
        "ec2:DescribeNetworkAcls",
        "ec2:DescribeNetworkInterfaces",
        "ec2:DescribeRegions",
        "ec2:DescribeRouteTables",
        "ec2:DescribeSecurityGroups",
        "ec2:DescribeSnapshots",
        "ec2:DescribeSubnets",
        "ec2:DescribeTransitGatewayAttachments",
        "ec2:DescribeVolumes",
        "ec2:DescribeVpcEndpoints",
        "ec2:DescribeVpcPeeringConnections",
        "ec2:DescribeVpcs",
        "ec2:DescribeVpnConnections",
        "ecr:DescribeRepositories",
        "ecs:DescribeServices",
        "ecs:ListClusters",
        "ecs:ListServices",
        "elasticache:DescribeCacheClusters",
        "elasticloadbalancing:DescribeLoadBalancers",
        "elasticloadbalancing:DescribeTargetGroups",
        "guardduty:GetDetector",
        "guardduty:ListDetectors",
        "iam:GetAccountAuthorizationDetails",
        "kms:DescribeKey",
        "kms:GetKeyRotationStatus",
        "kms:ListKeys",
        "lambda:ListFunctions",
        "logs:DescribeLogGroups",
        "rds:DescribeDBInstances",
        "redshift:DescribeClusters",
        "route53:ListHostedZones",
        "route53:ListResourceRecordSets",
        "s3:ListAllMyBuckets",
        "secretsmanager:ListSecrets",
        "securityhub:GetEnabledStandards",
        "sns:ListTopics",
        "sqs:ListQueues",
        "ssm:DescribeParameters",
        "wafv2:ListWebACLs"
      ],
      "Resource": "*"
    }
  ]
}
```

## Notes

- `ec2:DescribeRegions` is needed when using `-AllRegions`.
- `route53:ListResourceRecordSets` is used after hosted zones are discovered.
- `ecs:ListClusters`, `ecs:ListServices`, and `ecs:DescribeServices` are used
  together for ECS service inventory.
- `iam:GetAccountAuthorizationDetails` is needed for the IAM Review dashboard.
  If it is denied, the network map can still render, but IAM review data will be
  missing.
- Both collectors gather KMS customer-managed key metadata and GuardDuty detector configuration.
  Rotation status is requested for enabled, symmetric encryption keys with AWS-managed key material.
- If an export reports `UnauthorizedOperation`, `AccessDenied`, or
  `AccessDeniedException`, compare the missing action in `_export-log.json`
  against this list.


## Collector output

Both downloaded scripts are self-contained copies of the desktop collectors. Bash requires Python 3.7+
and AWS CLI; PowerShell requires PowerShell 7+ and AWS CLI. Specify a fresh output directory. A
destination containing JSON files is rejected so retries cannot mix old data with a new partial scan.

`-a` / `-AllRegions` covers every enabled region returned for the selected profile, including
regions with no VPCs. Account-wide IAM, S3, CloudFront and Route 53 files are collected once per
profile. Other files go in regional subfolders. A single-region export stays flat. Use
`-P dev,staging` / `-Profiles dev,staging` to keep accounts in separate profile folders.

Each attempted source has one entry in `_export-log.json`. `OK` and `EMPTY` both produce
importable JSON. `ERROR` means the collection failed or could not be completed; its data file
is omitted and unrelated successful files are kept. Missing permission on EC2 cannot suppress
a successful read from another service. If every source fails, the collector exits nonzero.

Lambda environment keys are retained with `[REDACTED]` values. Route 53 TXT/SPF record values use
the same marker. VPN device configuration, tunnel secrets, CloudFront custom origin headers, ECS event
messages, alarm state-reason payloads and parameter/secret values are excluded. No API for reading
log events, queue messages, object contents, secret values, parameter values or encryption key material
is used. Other inventory metadata, including tags, resource names, policy documents, addresses and
configuration, remains in the export and can itself be sensitive.
