const captured='2026-11-15T12:00:00.000Z';

function fillNetwork(data,scope) {
  const groups=data.sgs.SecurityGroups;
  for(const v of data.vpcs.Vpcs) {
    Object.assign(v,{OwnerId:scope.id,InstanceTenancy:'default',IsDefault:false,EnableDnsSupport:true,EnableDnsHostnames:true});
    const subnets=data.subnets.Subnets.filter(s=>s.VpcId===v.VpcId);
    const prefix=v.CidrBlock.split('.').slice(0,2).join('.');
    subnets.forEach((s,i)=>Object.assign(s,{OwnerId:scope.id,CidrBlock:prefix+'.'+i+'.0/24',State:'available'}));
    const routes=data.rts.RouteTables.filter(r=>r.VpcId===v.VpcId);
    if(routes.length) routes[0].Associations.push({Main:true,RouteTableId:routes[0].RouteTableId,RouteTableAssociationId:'rtbassoc-main-'+v.VpcId.slice(4)});
    for(const rt of routes) {
      rt.OwnerId=scope.id;
      rt.Routes.forEach(r=>{r.State='active';r.Origin=r.GatewayId==='local'?'CreateRouteTable':'CreateRoute'});
    }
    const sg=groups.filter(g=>g.VpcId===v.VpcId);
    const ipv6='2001:db8:'+v.CidrBlock.split('.')[1]+':';
    v.Ipv6CidrBlockAssociationSet=[{Ipv6CidrBlock:ipv6+':/56',Ipv6CidrBlockState:{State:'associated'}}];
    subnets.forEach((sub,i)=>{sub.Ipv6CidrBlockAssociationSet=[{Ipv6CidrBlock:ipv6+i.toString(16)+'::/64'}]});
    if(sg.length)sg[0].IpPermissions.push({IpProtocol:'tcp',FromPort:443,ToPort:443,
      Ipv6Ranges:[{CidrIpv6:'2001:db8:ffff::/48',Description:'Example IPv6 clients'}]});
    for(const g of sg) Object.assign(g,{OwnerId:scope.id,Description:'Rules for '+g.GroupName});
    if(sg.length>1)sg[1].IpPermissions.push({IpProtocol:'tcp',FromPort:8443,ToPort:8443,
      UserIdGroupPairs:[{UserId:scope.id,GroupId:sg[0].GroupId,Description:'Application clients'}]});
    const lists=data.nacls.NetworkAcls.filter(n=>n.VpcId===v.VpcId);
    for(const [i,n] of lists.entries()){
      Object.assign(n,{OwnerId:scope.id,IsDefault:i===0});
      n.Entries.push({RuleNumber:100,Protocol:'-1',RuleAction:'allow',Egress:true,CidrBlock:'0.0.0.0/0'},
        {RuleNumber:32767,Protocol:'-1',RuleAction:'deny',Egress:true,CidrBlock:'0.0.0.0/0'});
    }
  }
}

function fillHosts(data,scope) {
  const subnets=new Map(data.subnets.Subnets.map(s=>[s.SubnetId,s]));
  const next=new Map();
  const interfaces=new Map();
  for(const e of data.enis.NetworkInterfaces){
    const sub=subnets.get(e.SubnetId),host=next.get(sub.SubnetId)||10;
    next.set(sub.SubnetId,host+1);
    e.PrivateIpAddress=sub.CidrBlock.replace(/0\/24$/,String(host)); e.OwnerId=scope.id;
    e.Description='Example network interface';
    e.Groups=data.sgs.SecurityGroups.filter(g=>g.VpcId===sub.VpcId).slice(0,1).map(({GroupName,GroupId})=>({GroupName,GroupId}));
    e.PrivateIpAddresses=[{PrivateIpAddress:e.PrivateIpAddress,Primary:true}];
    if(!interfaces.has(e.Attachment.InstanceId))interfaces.set(e.Attachment.InstanceId,[]);
    const siblings=interfaces.get(e.Attachment.InstanceId);e.Attachment.DeviceIndex=siblings.length;siblings.push(e);
  }
  for(const s of subnets.values())s.AvailableIpAddressCount=251-((next.get(s.SubnetId)||10)-10);
  const blocks=new Map();
  for(const [i,v] of data.vols.Volumes.entries()){
    v.Encrypted=i%5!==0; v.Iops=v.VolumeType==='io2'?5000:3000;v.CreateTime=captured;
    for(const a of v.Attachments){
      if(!blocks.has(a.InstanceId))blocks.set(a.InstanceId,[]);
      blocks.get(a.InstanceId).push({DeviceName:a.Device,Ebs:{VolumeId:v.VolumeId,DeleteOnTermination:a.Device==='/dev/sda1',Status:'attached'}});
    }
  }
  data.ec2.Reservations[0].OwnerId=scope.id;
  data.ec2.Reservations[0].Instances.forEach((instance,i)=>fillInstance(instance,i,interfaces,blocks,subnets,scope));
  return {subnets,next};
}

function fillInstance(inst,i,interfaces,blocks,subnets,scope){
  const enis=interfaces.get(inst.InstanceId),first=enis[0],sub=subnets.get(inst.SubnetId);
  Object.assign(inst,{VpcId:sub.VpcId,PrivateIpAddress:first.PrivateIpAddress,SecurityGroups:first.Groups,
    NetworkInterfaces:enis,ImageId:'ami-00000000000000042',KeyName:'demo-'+scope.slug,LaunchTime:captured,
    MetadataOptions:{HttpTokens:i%4?'required':'optional',HttpEndpoint:'enabled'},BlockDeviceMappings:blocks.get(inst.InstanceId)||[]});
  if(sub.MapPublicIpOnLaunch && first.Attachment.DeviceIndex===0 && i<40) {
    inst.PublicIpAddress='192.0.2.'+(scope.index*64+i+1);first.Association={PublicIp:inst.PublicIpAddress,IpOwnerId:scope.id};
  }
}

function fillGateways(data,lookup,scope){
  data.igws.InternetGateways.forEach(g=>{g.OwnerId=scope.id});
  data.nats.NatGateways.forEach((g,i)=>{
    const possible=[...lookup.subnets.values()].filter(s=>s.VpcId===g.VpcId&&s.MapPublicIpOnLaunch);
    const subnet=lookup.subnets.get(g.SubnetId)||possible[i%possible.length];
    g.SubnetId=subnet.SubnetId;g.ConnectivityType='public';
    const host=lookup.next.get(g.SubnetId)||10;lookup.next.set(g.SubnetId,host+1);
    g.NatGatewayAddresses=[{AllocationId:'eipalloc-example-'+scope.index+'-'+i,
      PrivateIp:subnet.CidrBlock.replace(/0\/24$/,String(host)),PublicIp:'198.51.100.'+(i+scope.index*32+1),IsPrimary:true}];
    subnet.AvailableIpAddressCount-=1;
  });
  for(const ep of data.vpces.VpcEndpoints){
    if(ep.VpcEndpointType==='Gateway'){
      delete ep.SubnetIds;
      const table=data.rts.RouteTables.find(r=>r.VpcId===ep.VpcId);
      ep.RouteTableIds=table?[table.RouteTableId]:[];
      if(table){
        const prefix='pl-demo-'+ep.VpcEndpointId.slice(5);
        table.Routes.push({DestinationPrefixListId:prefix,GatewayId:ep.VpcEndpointId,Origin:'CreateRoute',State:'active'});
        const sg=data.sgs.SecurityGroups.find(g=>g.VpcId===ep.VpcId);
        sg.IpPermissionsEgress.push({IpProtocol:'tcp',FromPort:443,ToPort:443,PrefixListIds:[{PrefixListId:prefix}]});
      }
    }else{
      ep.PrivateDnsEnabled=true;
      ep.Groups=data.sgs.SecurityGroups.filter(g=>g.VpcId===ep.VpcId).slice(0,1).map(g=>({GroupId:g.GroupId,GroupName:g.GroupName}));
    }
    ep.OwnerId=scope.id;
  }
  for(const att of data.tgwatt.TransitGatewayAttachments) Object.assign(att,{ResourceOwnerId:scope.id,TransitGatewayOwnerId:scope.id});
  data.vpn.VpnConnections.forEach((v,i)=>{
    v.Type='ipsec.1';v.Options={StaticRoutesOnly:true};
    v.Routes=[{DestinationCidrBlock:'172.20.0.0/16',State:'available'}];
    v.VgwTelemetry=[{OutsideIpAddress:'203.0.113.'+(scope.index*8+i+1),Status:i?'DOWN':'UP'}];
  });
}

function fillApplications(data,scope,key){
  const {id,region}=scope;
  const instances=new Map(data.ec2.Reservations[0].Instances.map(i=>[i.InstanceId,i]));
  for(const alb of data.albs.LoadBalancers){
    const tg=data.tgs.TargetGroups.find(t=>t.LoadBalancerArns.includes(alb.LoadBalancerArn));
    alb.SecurityGroups=data.sgs.SecurityGroups.filter(s=>s.VpcId===alb.VpcId).slice(0,1).map(s=>s.GroupId);
    alb.Listeners=[{ListenerArn:alb.LoadBalancerArn.replace(':loadbalancer/',':listener/')+'/example',Protocol:alb.Type==='network'?'TLS':'HTTPS',Port:443,
      DefaultActions:[{Type:'forward',TargetGroupArn:tg.TargetGroupArn}]}];
    if(tg.TargetType==='ip')for(const t of tg.Targets)t.Id=instances.get(t.Id).PrivateIpAddress;
  }
  data.rds.DBInstances.forEach((db,i)=>Object.assign(db,{DBInstanceArn:'arn:aws:rds:'+region+':'+id+':db:'+db.DBInstanceIdentifier,
    EngineVersion:db.Engine.includes('postgres')?'15.4':'8.0',StorageType:'gp3',BackupRetentionPeriod:i?0:14,
    LatestRestorableTime:i?undefined:captured,DeletionProtection:!i,PubliclyAccessible:false,TagList:[{Key:'Name',Value:db.DBInstanceIdentifier}],
    KmsKeyId:key}));
  const primary=data.rds.DBInstances.find(r=>r.DBInstanceIdentifier==='prod-primary-db');
  const replica=data.rds.DBInstances.find(r=>r.DBInstanceIdentifier==='prod-replica-db');
  if(primary&&replica){
    primary.ReadReplicaDBInstanceIdentifiers=[replica.DBInstanceIdentifier];
    replica.ReadReplicaSourceDBInstanceIdentifier=primary.DBInstanceIdentifier;
  }
  for(const svc of data.ecs.services){
    svc.serviceArn=svc.clusterArn.replace(':cluster/',':service/')+'/'+svc.serviceName;svc.executionRoleArn=svc.taskRoleArn;
  }
  for(const fn of data.lambda.Functions)Object.assign(fn,{Handler:'index.handler',CodeSize:16384,KMSKeyArn:key,
    Environment:{Variables:{STAGE:'demo'}},TracingConfig:{Mode:'Active'},DeadLetterConfig:{TargetArn:'arn:aws:sns:'+region+':'+id+':demo-'+scope.slug}});
  data.elasticache.CacheClusters.forEach((c,i)=>Object.assign(c,{EngineVersion:'7.1',AtRestEncryptionEnabled:!i,TransitEncryptionEnabled:true,SnapshotRetentionLimit:i?0:7,AutomaticFailover:c.NumCacheNodes>1?'enabled':'disabled'}));
  data.redshift.Clusters.forEach(c=>Object.assign(c,{AutomatedSnapshotRetentionPeriod:7,PubliclyAccessible:false}));
}

function fillIam(data,scope){
  const iam=data.iam;
  iam.RoleDetailList.push({RoleName:'ConfigRecorderRole',Arn:'arn:aws:iam::'+scope.id+':role/ConfigRecorderRole',CreateDate:captured,
    AssumeRolePolicyDocument:{Version:'2012-10-17',Statement:[{Effect:'Allow',Principal:{Service:'config.amazonaws.com'},Action:'sts:AssumeRole'}]},
    AttachedManagedPolicies:[{PolicyName:'ReadOnlyAccess',PolicyArn:'arn:aws:iam::aws:policy/ReadOnlyAccess'}],RolePolicyList:[]});
  iam.Policies.push({PolicyName:'DeployBoundary',Arn:'arn:aws:iam::'+scope.id+':policy/DeployBoundary',
    PolicyVersionList:[{VersionId:'v1',IsDefaultVersion:true,Document:{Version:'2012-10-17',Statement:[{Effect:'Allow',Action:['ec2:Describe*'],Resource:'*'}]}}]});
  iam.GroupDetailList=[{GroupName:'Auditors',Arn:'arn:aws:iam::'+scope.id+':group/Auditors',
    AttachedManagedPolicies:[{PolicyName:'SecurityAudit',PolicyArn:'arn:aws:iam::aws:policy/SecurityAudit'}],GroupPolicyList:[]}];
  const role=iam.RoleDetailList.find(r=>r.RoleName==='EC2InstanceRole');
  role.InstanceProfileList=[{Arn:'arn:aws:iam::'+scope.id+':instance-profile/EC2InstanceRole',InstanceProfileName:'EC2InstanceRole'}];
  iam.UserDetailList.forEach((u,i)=>{
    u.GroupList=i===0?['Auditors']:[];
    if(u.UserName!=='ci-bot'){
      u.PasswordLastUsed=captured;u.LoginProfile={UserName:u.UserName,CreateDate:u.CreateDate,PasswordResetRequired:false};
    }else{
      u.AccessKeys=[{AccessKeyId:'DEMO-INACTIVE-'+scope.index,Status:'Inactive',CreateDate:captured}];
    }
  });
}

export function enrichDemoResources(scope,data){
  const key='arn:aws:kms:'+scope.region+':'+scope.id+':key/00000000-0000-4000-8000-00000000000'+(scope.index+1);
  fillNetwork(data,scope); const hosts=fillHosts(data,scope);fillGateways(data,hosts,scope);
  fillApplications(data,scope,key);fillIam(data,scope);
  const vols=new Map(data.vols.Volumes.map(v=>[v.VolumeId,v]));
  for(const snap of data.snaps.Snapshots){
    const vol=vols.get(snap.VolumeId);
    Object.assign(snap,{OwnerId:scope.id,VolumeSize:vol.Size,Encrypted:vol.Encrypted,Description:'Synthetic volume backup'});
  }
  for(const [i,b] of data.s3.Buckets.entries()){
    b.Versioning={Status:i%3?'Enabled':'Suspended',MFADelete:i%3?'Enabled':'Disabled'};
    b.BucketEncryption={ServerSideEncryptionConfiguration:[{ServerSideEncryptionByDefault:{SSEAlgorithm:'aws:kms',KMSMasterKeyID:key}}]};
    if(i) b.LoggingConfiguration={DestinationBucketName:data.s3.Buckets[0].Name,LogFilePrefix:b.Name+'/'};
    b.VersioningConfiguration={Status:b.Versioning.Status};
  }
}

