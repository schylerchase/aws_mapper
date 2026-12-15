const {expect}=require('@playwright/test');
const {BASE}=require('../helpers');
const {checkProjectLayouts,expectVisibleVpcs,setWorkspaceLayout}=require('./live-workspace.cjs');

const owner='111111111111',vpc='vpc-prints',subnets=['subnet-prints-a','subnet-prints-b'];
const ids={db:'orders-db',fn:'process-orders',ecs:'service-orders',instance:'i-prints-worker',
  eni:'eni-prints-orphan',volume:'vol-prints-extra',lb:'reports-edge'};
const label=Value=>[{Key:'Name',Value}];

function database(account,region,network,locations,engine,instanceClass,endpoint){
  return {DBInstanceIdentifier:ids.db,DBInstanceArn:'arn:aws:rds:'+region+':'+account+':db:'+ids.db,
    Engine:engine,EngineVersion:engine==='postgres'?'16.4':'8.0.40',DBInstanceClass:instanceClass,
    DBInstanceStatus:'available',MultiAZ:true,AllocatedStorage:48,StorageEncrypted:true,PubliclyAccessible:false,
    Endpoint:{Address:endpoint,Port:engine==='postgres'?5432:3306},
    DBSubnetGroup:{VpcId:network,Subnets:locations.map(SubnetIdentifier=>({SubnetIdentifier}))}};
}

function placementProject(){
  const first=subnets[0],last=subnets[1],region='us-east-1';
  return {_format:'awsmap',_version:'2.0',textareas:{
    in_vpcs:{Vpcs:[{VpcId:vpc,OwnerId:owner,CidrBlock:'10.84.0.0/16',Tags:label('Core services')}]},
    in_subnets:{Subnets:subnets.map((SubnetId,i)=>({SubnetId,VpcId:vpc,OwnerId:owner,CidrBlock:'10.84.'+(10+i)+'.0/24',
      AvailabilityZone:region+(i?'b':'a'),Tags:label(i?'Lower private':'Upper private')}))},
    in_rds:{DBInstances:[database(owner,region,vpc,subnets,'postgres','db.t3.medium','orders.east.example.invalid')]},
    in_lambda:{Functions:[{FunctionName:ids.fn,FunctionArn:'arn:aws:lambda:'+region+':'+owner+':function:'+ids.fn,
      Runtime:'nodejs22.x',MemorySize:512,Timeout:60,Handler:'index.handler',VpcConfig:{VpcId:vpc,SubnetIds:subnets}}]},
    in_ecs:{services:[{serviceName:ids.ecs,serviceArn:'arn:aws:ecs:'+region+':'+owner+':service/example/'+ids.ecs,
      launchType:'FARGATE',desiredCount:2,runningCount:2,networkConfiguration:{awsvpcConfiguration:{subnets}}}]},
    in_ec2:{Reservations:[{Instances:[{InstanceId:ids.instance,State:{Name:'running'},VpcId:vpc,SubnetId:last,
      InstanceType:'t3.small',PrivateIpAddress:'10.84.11.16',Placement:{AvailabilityZone:'us-east-1b'},Tags:label('Orders worker')}]}]},
    in_enis:{NetworkInterfaces:[
      {NetworkInterfaceId:'eni-prints-worker',VpcId:vpc,SubnetId:last,PrivateIpAddress:'10.84.11.16',Attachment:{InstanceId:ids.instance}},
      {NetworkInterfaceId:ids.eni,VpcId:vpc,SubnetId:last,PrivateIpAddress:'10.84.11.44',Description:'Archive interface',
        Attachment:{InstanceId:'i-prints-uncollected'}}]},
    in_vols:{Volumes:[
      {VolumeId:'vol-prints-worker',Size:24,VolumeType:'gp3',State:'in-use',Attachments:[{InstanceId:ids.instance}]},
      {VolumeId:ids.volume,Size:67,VolumeType:'gp3',State:'in-use',Attachments:[{InstanceId:'i-prints-uncollected'}]}]},
    in_tgs:{TargetGroups:[{TargetGroupName:'worker-targets',TargetGroupArn:'arn:aws:elasticloadbalancing:'+region+':'+owner+
      ':targetgroup/worker-targets/76543210',VpcId:vpc,Protocol:'TCP',Port:443,
      LoadBalancerArns:['arn:aws:elasticloadbalancing:'+region+':'+owner+':loadbalancer/net/'+ids.lb+'/123456789abcdef0']}]},
    in_albs:{LoadBalancers:[{LoadBalancerName:ids.lb,LoadBalancerArn:'arn:aws:elasticloadbalancing:'+region+':'+owner+
      ':loadbalancer/net/'+ids.lb+'/123456789abcdef0',Type:'network',Scheme:'internal',State:{Code:'active'},
      DNSName:'nlb.east.example.invalid',VpcId:vpc,AvailabilityZones:[{SubnetId:first,ZoneName:'us-east-1a'},{SubnetId:last,ZoneName:'us-east-1b'}]}]}
  }};
}

function scopedProject(){
  const westOwner='222222222222',west='us-west-2',westVpc='vpc-west-prints',westSub='subnet-west-prints';
  const east=placementProject().textareas;
  return {_format:'awsmap',_version:'2.0',multiViewMode:true,textareas:{},accounts:[
    {id:owner,label:'East account',region:'us-east-1',folderRegion:'us-east-1',visible:true,textareas:east},
    {id:westOwner,label:'West account',region:west,folderRegion:west,visible:true,textareas:{
      in_vpcs:{Vpcs:[{VpcId:westVpc,OwnerId:westOwner,CidrBlock:'10.85.0.0/16'}]},
      in_subnets:{Subnets:[{SubnetId:westSub,VpcId:westVpc,OwnerId:westOwner,CidrBlock:'10.85.1.0/24',AvailabilityZone:west+'a'}]},
      in_rds:{DBInstances:[{...database(westOwner,west,westVpc,[westSub],'mysql','db.r6g.large','orders.west.example.invalid'),PubliclyAccessible:true}]},
      in_ecs:{services:[{serviceName:ids.ecs,serviceArn:'arn:aws:ecs:us-west-2:222222222222:service/archive/service-orders',
        launchType:'EC2',desiredCount:4,runningCount:3,networkConfiguration:{awsvpcConfiguration:{subnets:[westSub]}}}]}
    }}
  ]};
}

async function checkRetainedPlacement(page,project){
  if(project.multiViewMode){
    const [east,west]=project.accounts;
    const vpcs=accounts=>accounts.flatMap(scope=>scope.textareas.in_vpcs.Vpcs.map(vpc=>vpc.VpcId));
    const chip=account=>page.locator('#mergeAcctChips .merge-acct-chip').filter({hasText:account.label});
    await chip(east).click();
    await expectVisibleVpcs(page,vpcs([west]));
    await setWorkspaceLayout(page,'executive');
    await expectVisibleVpcs(page,vpcs([west]));
    await chip(east).click();
    await chip(west).click();
    await expectVisibleVpcs(page,vpcs([east]));
    await chip(west).click();
  }
  await checkProjectLayouts(page,project);
}

async function loadPlacementProject(page,layout='grid',project=placementProject()){
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'map-placements.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.locator('#mapSvg .vpc-group').first()).toBeVisible();
  if(process.env.AWS_MAPPER_LIVE_WORKSPACE==='1')await checkRetainedPlacement(page,project);
  await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
  await page.locator('#btnExpand').click();
  await expect(page.locator('.subnet-node[data-subnet-id="'+subnets[1]+'"] .res-node[data-id="'+ids.db+'"]').first()).toBeVisible();
}
module.exports={placementProject,scopedProject,loadPlacementProject,subnets,ids};
