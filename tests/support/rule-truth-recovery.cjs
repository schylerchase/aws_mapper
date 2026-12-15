const account = '111111111111', region = 'us-east-1';
const vpc = 'vpc-recovery-truth', subnet = 'subnet-recovery-truth';
const shared = {
  in_vpcs: { Vpcs: [{ VpcId:vpc, OwnerId:account, CidrBlock:'10.54.0.0/16' }] },
  in_subnets: { Subnets: [{ VpcId:vpc, SubnetId:subnet, AvailabilityZone:region+'a', CidrBlock:'10.54.1.0/24' }] }
};
const db = (id,props) => ({ DBInstanceIdentifier:id, DBInstanceClass:'db.t3.medium', Engine:'postgres',
  DBSubnetGroup:{VpcId:vpc}, ...props });
const inst = (id,volume,asg=false) => ({ InstanceId:id, VpcId:vpc, SubnetId:subnet, State:{Name:'running'},
  Tags:asg ? [{Key:'aws:autoscaling:groupName',Value:'fixture-asg'}] : [],
  ...(volume ? {BlockDeviceMappings:[{Ebs:{VolumeId:volume}}]} : {}) });
const vol = (VolumeId,State='in-use') => ({VolumeId,State,Encrypted:true,Attachments:[]});
const snap = (VolumeId,age,State='completed') => ({ VolumeId, State, SnapshotId:'snap-'+VolumeId,
  ...(age == null ? {} : {StartTime:new Date(Date.now()-age*864e5).toISOString()}) });
const ecs = (serviceName,desiredCount) => ({ serviceName, desiredCount, runningCount:desiredCount,
  networkConfiguration:{awsvpcConfiguration:{subnets:[subnet]}} });
const cache = (CacheClusterId,props) => ({ CacheClusterId, VpcId:vpc, ...props });
const rs = (ClusterIdentifier,props) => ({ ClusterIdentifier, VpcId:vpc, ...props });
const lb = (LoadBalancerName,zones) => ({ LoadBalancerName, VpcId:vpc,
  ...(zones ? {AvailabilityZones:zones.map(ZoneName=>({ZoneName,SubnetId:subnet}))} : {}) });

const inputs = {
  ...shared,
  in_rds:{DBInstances:[
    db('db-healthy',{MultiAZ:true,BackupRetentionPeriod:7,DeletionProtection:true}),
    db('db-single',{MultiAZ:false,BackupRetentionPeriod:7,DeletionProtection:false}),
    db('db-unprotected',{MultiAZ:false,BackupRetentionPeriod:0,DeletionProtection:true}),
    db('db-incomplete',{}),
    db('db-small',{DBInstanceClass:'db.t3.micro',MultiAZ:false,BackupRetentionPeriod:7,DeletionProtection:false})
  ]},
  in_ec2:{Reservations:[{OwnerId:account,Instances:[
    inst('i-asg','vol-fresh',true),inst('i-manual','vol-old'),inst('i-unprotected','vol-error'),inst('i-missing'),inst('i-undated','vol-undated')
  ]}]},
  in_vols:{Volumes:[vol('vol-fresh'),vol('vol-old'),vol('vol-error'),vol('vol-undated'),vol('vol-inactive','available')]},
  in_snaps:{Snapshots:[snap('vol-fresh',1),snap('vol-old',10),snap('vol-error',0,'error'),snap('vol-undated',null)]},
  in_ecs:{services:[ecs('svc-healthy',2),ecs('svc-single',1),ecs('svc-incomplete')]},
  in_elasticache:{CacheClusters:[
    cache('cache-multi',{Engine:'redis',NumCacheNodes:3,AutomaticFailover:'enabled',SnapshotRetentionLimit:5}),
    cache('cache-backed',{Engine:'redis',NumCacheNodes:1,SnapshotRetentionLimit:5}),
    cache('cache-unprotected',{Engine:'redis',NumCacheNodes:1,SnapshotRetentionLimit:0}),
    cache('cache-partitioned',{Engine:'memcached',NumCacheNodes:3}),cache('cache-incomplete',{})
  ]},
  in_redshift:{Clusters:[
    rs('warehouse-healthy',{NumberOfNodes:2,AutomatedSnapshotRetentionPeriod:7}),
    rs('warehouse-single',{NumberOfNodes:1,AutomatedSnapshotRetentionPeriod:0}),rs('warehouse-incomplete',{})
  ]},
  in_albs:{LoadBalancers:[lb('lb-healthy',[region+'a',region+'b']),lb('lb-single',[region+'a',region+'a']),lb('lb-incomplete')]},
  in_s3:{Buckets:[{Name:'bucket-healthy',Versioning:{Status:'Enabled'}},{Name:'bucket-unversioned',Versioning:{}},{Name:'bucket-incomplete'}]},
  in_lambda:{Functions:[{FunctionName:'fn-managed',VpcConfig:{VpcId:vpc,SubnetIds:[subnet]}}]}
};

function rows(resource,status,...controls) {
  return controls.map(id=>({control:'BUDR-'+id,resource,status}));
}

// These verdicts are hand-labelled against the AWS responses above.
const expected = [
  ...rows('db-healthy','PASS','HA-1','BAK-1','DR-1','DEL-1','TIER-RTO','TIER-RPO'),
  ...rows('db-single','FAIL','HA-1','DR-1','DEL-1','TIER-RPO'),
  ...rows('db-unprotected','FAIL','BAK-1','TIER-RTO','TIER-RPO'),
  ...rows('db-unprotected','N/A','DR-1'),
  ...rows('db-incomplete','UNKNOWN','HA-1','BAK-1','DR-1','DEL-1','TIER-RTO','TIER-RPO'),
  ...rows('db-small','N/A','DR-1','DEL-1'),
  ...rows('i-asg','PASS','HA-2','BAK-2','DR-2','AGE-1'),
  ...rows('i-manual','FAIL','HA-2','AGE-1'),
  ...rows('i-unprotected','FAIL','BAK-2','DR-2'),
  ...rows('i-unprotected','N/A','AGE-1','HA-2'),
  ...rows('i-missing','UNKNOWN','HA-2','BAK-2','DR-2','AGE-1'),
  ...rows('i-undated','UNKNOWN','AGE-1'),
  ...rows('vol-fresh','PASS','BAK-5'), ...rows('vol-error','FAIL','BAK-5'), ...rows('vol-inactive','N/A','BAK-5'),
  ...rows('svc-healthy','PASS','HA-3'), ...rows('svc-single','FAIL','HA-3'), ...rows('svc-incomplete','UNKNOWN','HA-3'),
  ...rows('cache-multi','PASS','HA-4'), ...rows('cache-backed','FAIL','HA-4'), ...rows('cache-partitioned','FAIL','HA-4'),
  ...rows('cache-backed','PASS','BAK-3'), ...rows('cache-unprotected','FAIL','BAK-3'),
  ...rows('cache-incomplete','UNKNOWN','HA-4','BAK-3'), ...rows('cache-partitioned','N/A','BAK-3'),
  ...rows('warehouse-healthy','PASS','HA-5','BAK-4'), ...rows('warehouse-single','FAIL','HA-5','BAK-4'),
  ...rows('warehouse-incomplete','UNKNOWN','HA-5','BAK-4'),
  ...rows('lb-healthy','PASS','HA-6'), ...rows('lb-single','FAIL','HA-6'), ...rows('lb-incomplete','UNKNOWN','HA-6'),
  ...rows('lb-healthy','N/A','TIER-RPO'), ...rows('fn-managed','PASS','TIER-RTO','TIER-RPO'),
  ...rows('bucket-healthy','PASS','S3-1'), ...rows('bucket-unversioned','FAIL','S3-1'), ...rows('bucket-incomplete','UNKNOWN','S3-1')
];

const noSnapshot = {...shared,in_vols:{Volumes:[vol('vol-unverified')]},
  in_ec2:{Reservations:[{OwnerId:account,Instances:[inst('i-unverified','vol-unverified')]}]}};
module.exports = [
  {name:'recovery resources',textareas:inputs,expected},
  {name:'empty recovery inventories',textareas:{...shared,
    in_ec2:{Reservations:[]},in_rds:{DBInstances:[]},in_ecs:{services:[]},in_lambda:{Functions:[]},
    in_elasticache:{CacheClusters:[]},in_redshift:{Clusters:[]},in_albs:{LoadBalancers:[]},in_vols:{Volumes:[]},in_s3:{Buckets:[]}},
    expected:rows('','N/A','HA-1','HA-2','HA-3','HA-4','HA-5','HA-6','BAK-1','BAK-2','BAK-3','BAK-4','BAK-5',
      'DR-1','DR-2','DEL-1','AGE-1','S3-1','TIER-RTO','TIER-RPO')},
  {name:'missing recovery collection',textareas:noSnapshot,expected:[
    ...rows('vol-unverified','UNKNOWN','BAK-5'), ...rows('i-unverified','UNKNOWN','AGE-1','BAK-2','DR-2','HA-2'),
    ...rows('','UNKNOWN','HA-1','BAK-1','DR-1','DEL-1','HA-3','BAK-3','HA-4','HA-5','BAK-4','HA-6','S3-1')
  ]}
];
