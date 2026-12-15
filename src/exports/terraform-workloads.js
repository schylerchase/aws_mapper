import {tfBlocks} from './terraform-format.js';

const refs=(items,ref,key)=>items?.map(x=>ref(key?x[key]:x)).filter(x=>x!==undefined);

function database(r,{required,ref,warn}){
  warn('Database administrative passwords are not exported. Review credential management and snapshot policy before use.');
  const replica=r.ReadReplicaSourceDBInstanceIdentifier;
  return {identifier:r.DBInstanceIdentifier,instance_class:required(r.DBInstanceClass,'instance_class'),
    engine:replica?undefined:required(r.Engine,'engine'),engine_version:r.EngineVersion,allocated_storage:r.AllocatedStorage,
    storage_type:r.StorageType,storage_encrypted:r.StorageEncrypted,multi_az:r.MultiAZ,publicly_accessible:r.PubliclyAccessible,
    deletion_protection:r.DeletionProtection,backup_retention_period:r.BackupRetentionPeriod,
    username:replica?undefined:required(r.MasterUsername,'username'),manage_master_user_password:replica?undefined:true,
    replicate_source_db:replica?ref(replica):undefined,db_subnet_group_name:r.DBSubnetGroup?.DBSubnetGroupName,
    vpc_security_group_ids:refs(r.VpcSecurityGroups,ref,'VpcSecurityGroupId')};
}

function functions(r,{required,ref,warn}){
  const v=r.VpcConfig, image=r.PackageType==='Image';
  warn('Lambda collection does not include deployable code. Supply the archive path or container image for each function.');
  return {function_name:required(r.FunctionName,'function_name'),role:required(r.Role,'role'),
    package_type:r.PackageType,runtime:image?undefined:required(r.Runtime,'runtime'),handler:image?undefined:required(r.Handler,'handler'),
    filename:image?undefined:required(null,'filename'),image_uri:image?required(r.Code?.ImageUri,'image_uri'):undefined,
    memory_size:r.MemorySize,timeout:r.Timeout,vpc_config:v?.SubnetIds?.length?tfBlocks({
      subnet_ids:refs(v.SubnetIds,ref),security_group_ids:refs(v.SecurityGroupIds,ref)??[]}):undefined};
}

function cloudFront(r,{required,warn}){
  const origins=r.Origins?.Items||[],behaviour=r.DefaultCacheBehavior||{},cert=r.ViewerCertificate||{};
  const allowed=behaviour.AllowedMethods||{},geo=r.Restrictions?.GeoRestriction||{};
  warn('Review CloudFront cache behaviors, origin access and certificates against the source distribution before use.');
  const renderOrigin=(origin,i)=>({origin_id:required(origin.Id,'origin_'+i+'_id'),domain_name:required(origin.DomainName,'origin_'+i+'_domain'),
    origin_path:origin.OriginPath,origin_access_control_id:origin.OriginAccessControlId||undefined,
    s3_origin_config:origin.S3OriginConfig?tfBlocks({origin_access_identity:origin.S3OriginConfig.OriginAccessIdentity??''}):undefined,
    custom_origin_config:origin.CustomOriginConfig?tfBlocks({http_port:origin.CustomOriginConfig.HTTPPort??80,https_port:origin.CustomOriginConfig.HTTPSPort??443,
      origin_protocol_policy:origin.CustomOriginConfig.OriginProtocolPolicy??'https-only',origin_ssl_protocols:origin.CustomOriginConfig.OriginSslProtocols?.Items??['TLSv1.2']}):undefined});
  return {enabled:r.Enabled??true,comment:r.Comment,aliases:r.Aliases?.Items,web_acl_id:r.WebACLId||undefined,
    origin:tfBlocks(...(origins.length?origins:[{}]).map(renderOrigin)),
    default_cache_behavior:tfBlocks({allowed_methods:allowed.Items??['GET','HEAD'],cached_methods:allowed.CachedMethods?.Items??['GET','HEAD'],
      target_origin_id:behaviour.TargetOriginId||origins[0]?.Id||required(null,'origin_0_id'),viewer_protocol_policy:behaviour.ViewerProtocolPolicy??'redirect-to-https',
      compress:behaviour.Compress,cache_policy_id:behaviour.CachePolicyId,forwarded_values:behaviour.CachePolicyId?undefined:tfBlocks({
        query_string:behaviour.ForwardedValues?.QueryString??false,cookies:tfBlocks({forward:behaviour.ForwardedValues?.Cookies?.Forward??'none'})})}),
    restrictions:tfBlocks({geo_restriction:tfBlocks({restriction_type:geo.RestrictionType??'none',locations:geo.Items})}),
    viewer_certificate:tfBlocks({cloudfront_default_certificate:cert.ACMCertificateArn||cert.IAMCertificateId?undefined:cert.CloudFrontDefaultCertificate??true,
      acm_certificate_arn:cert.ACMCertificateArn,iam_certificate_id:cert.IAMCertificateId,
      ssl_support_method:cert.SSLSupportMethod||(cert.ACMCertificateArn||cert.IAMCertificateId?'sni-only':undefined),
      minimum_protocol_version:cert.MinimumProtocolVersion})};
}

export function workloadBody({key,r},o) {
  const {required,ref,warn}=o;
  switch(key){
    case 'instances':
      if(r.ImageId)warn('AMI IDs are region-specific. Verify the image in the target region.');
      if(r.KeyName)warn('The referenced EC2 key pairs must exist in the target account.');
      return {ami:required(r.ImageId,'ami'),instance_type:required(r.InstanceType,'instance_type'),subnet_id:ref(r.SubnetId),key_name:r.KeyName,
        vpc_security_group_ids:refs(r.SecurityGroups??r.NetworkInterfaces?.[0]?.Groups,ref,'GroupId'),
        iam_instance_profile:r.IamInstanceProfile?.Arn?.split('/').pop(),tenancy:r.Placement?.Tenancy,
        metadata_options:r.MetadataOptions?.HttpTokens?tfBlocks({http_tokens:r.MetadataOptions.HttpTokens,http_endpoint:r.MetadataOptions.HttpEndpoint}):undefined};
    case 'volumes': return {availability_zone:required(r.AvailabilityZone,'availability_zone'),size:r.Size,type:r.VolumeType,
      iops:['io1','io2','gp3'].includes(r.VolumeType)?r.Iops:undefined,encrypted:r.Encrypted};
    case 'albs': return {name:r.LoadBalancerName,load_balancer_type:r.Type,internal:r.Scheme==null?undefined:r.Scheme==='internal',
      subnets:refs(r.AvailabilityZones,ref,'SubnetId'),security_groups:refs(r.SecurityGroups,ref)};
    case 'rdsInstances': return database(r,o);
    case 'ecacheClusters': return {cluster_id:required(r.CacheClusterId,'cluster_id'),engine:r.Engine,engine_version:r.EngineVersion,
      node_type:r.CacheNodeType,num_cache_nodes:r.NumCacheNodes,subnet_group_name:r.CacheSubnetGroupName,
      security_group_ids:refs(r.SecurityGroups,ref,'SecurityGroupId'),snapshot_retention_limit:r.SnapshotRetentionLimit};
    case 'redshiftClusters': return {cluster_identifier:required(r.ClusterIdentifier,'cluster_identifier'),node_type:required(r.NodeType,'node_type'),
      number_of_nodes:r.NumberOfNodes>1?r.NumberOfNodes:undefined,cluster_type:r.NumberOfNodes==null?undefined:r.NumberOfNodes>1?'multi-node':'single-node',
      database_name:r.DBName,master_username:required(r.MasterUsername,'master_username'),manage_master_password:true,encrypted:r.Encrypted,
      cluster_subnet_group_name:r.ClusterSubnetGroupName,vpc_security_group_ids:refs(r.VpcSecurityGroups,ref,'VpcSecurityGroupId')};
    case 'lambdaFns': return functions(r,o);
    case 'ecsServices':{
      const config=r.networkConfiguration?.awsvpcConfiguration;
      return {name:required(r.serviceName,'name'),cluster:required(r.clusterArn,'cluster'),task_definition:required(r.taskDefinition,'task_definition'),
        desired_count:r.desiredCount,launch_type:r.launchType,network_configuration:config?tfBlocks({subnets:refs(config.subnets,ref)??[],
          security_groups:refs(config.securityGroups,ref),assign_public_ip:config.assignPublicIp==null?undefined:config.assignPublicIp==='ENABLED'}):undefined};
    }
    case 's3bk': return {bucket:required(r.Name,'bucket')};
    case 'cfDistributions': return cloudFront(r,o);
    default: throw Error('Unknown Terraform resource collection: '+key);
  }
}

