const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');

function exampleProject(){
  const a='vpc-count-a',b='vpc-count-b';
  const subnets=[
    ['subnet-a1',a,'10.21.1.0/24','us-east-1a'],['subnet-a2',a,'10.21.2.0/24','us-east-1b'],
    ['subnet-b1',b,'10.22.1.0/24','us-east-1a']
  ].map(([SubnetId,VpcId,CidrBlock,AvailabilityZone])=>({SubnetId,VpcId,CidrBlock,AvailabilityZone}));
  const igw=label=>({InternetGatewayId:'igw-'+label,Attachments:[{VpcId:label==='a'?a:b}]});
  const instance=(id,vpc,sub)=>({InstanceId:id,VpcId:vpc,SubnetId:sub,State:{Name:'running'}});
  const alb=(name,vpc,subs)=>({LoadBalancerName:name,LoadBalancerArn:'arn:aws:elasticloadbalancing:us-east-1:111111111111:loadbalancer/app/'+name,
    VpcId:vpc,AvailabilityZones:subs.map(SubnetId=>({SubnetId})),Type:'application'});
  const db=(id,vpc,subs)=>({DBInstanceIdentifier:id,DBSubnetGroup:{VpcId:vpc,Subnets:subs.map(SubnetIdentifier=>({SubnetIdentifier}))}});
  const service=(cluster,subs)=>({serviceName:'api',clusterArn:'arn:aws:ecs:us-east-1:111111111111:cluster/'+cluster,
    networkConfiguration:{awsvpcConfiguration:{subnets:subs}}});
  const fn=(FunctionName,VpcId,SubnetIds)=>({FunctionName,VpcConfig:{VpcId,SubnetIds}});
  const volume=(VolumeId,instances)=>({VolumeId,Attachments:instances.map(InstanceId=>({InstanceId})),Size:8,State:'in-use'});
  const textareas={
    in_vpcs:{Vpcs:[{VpcId:a,CidrBlock:'10.21.0.0/16'},{VpcId:b,CidrBlock:'10.22.0.0/16'},{VpcId:'vpc-empty',CidrBlock:'10.23.0.0/16'}]},
    in_subnets:{Subnets:subnets},in_igws:{InternetGateways:[igw('a'),igw('b')]},
    in_ec2:{Reservations:[{Instances:[instance('i-a1',a,'subnet-a1'),instance('i-a2',a),instance('i-b1',b,'subnet-b1')]}]},
    in_enis:{NetworkInterfaces:[{NetworkInterfaceId:'eni-a',SubnetId:'subnet-a1',Attachment:{InstanceId:'i-uncollected'}},
      {NetworkInterfaceId:'eni-b',Attachment:{InstanceId:'i-b1'}}]},
    in_sgs:{SecurityGroups:[{GroupId:'sg-a',GroupName:'sg-a',VpcId:a},{GroupId:'sg-b',GroupName:'sg-b',VpcId:b}]},
    in_albs:{LoadBalancers:[alb('alb-a',undefined,['subnet-a1','subnet-a2']),alb('alb-b',b,[])]},
    in_rds:{DBInstances:[db('db-a',a,['subnet-a1','subnet-a2']),db('db-b',b,[])]},
    in_ecs:{services:[service('cluster-a',['subnet-a1','subnet-a2']),service('cluster-b',['subnet-b1'])]},
    in_lambda:{Functions:[fn('fn-a',a,['subnet-a1','subnet-a2']),fn('fn-b',b,[])]},
    in_vols:{Volumes:[volume('vol-multi',['i-a1','i-a2']),volume('vol-inferred',['i-uncollected']),
      volume('vol-b',['i-b1']),volume('vol-unassigned',[])]},
    in_vpces:{VpcEndpoints:[{VpcEndpointId:'vpce-a',VpcEndpointType:'Interface',VpcId:a,ServiceName:'svc-a'},
      {VpcEndpointId:'vpce-b',VpcEndpointType:'Interface',VpcId:b,ServiceName:'svc-b'}]}
  };
  return {_format:'awsmap',textareas};
}

const expected={
  'vpc-count-a':{EC2:['i-a1','i-a2'],LB:['alb-a'],RDS:['db-a'],ECS:['api'],Lambda:['fn-a'],ENI:['eni-a'],
    VOL:['vol-multi','vol-inferred'],SG:['sg-a'],subnet:['subnet-a1','subnet-a2'],gateway:['igw-a'],endpoint:['vpce-a']},
  'vpc-count-b':{EC2:['i-b1'],LB:['alb-b'],RDS:['db-b'],ECS:['api'],Lambda:['fn-b'],ENI:['eni-b'],
    VOL:['vol-b'],SG:['sg-b'],subnet:['subnet-b1'],gateway:['igw-b'],endpoint:['vpce-b']}
};

async function openFixture(page){
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'executive-counts.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(exampleProject()))});
  await page.locator('#zoomLayoutSel [data-layout="executive"]').click();
  await expect(page.locator('.exec-card')).toHaveCount(3);
}

function barControl(page,card,label){
  return card.locator('g').filter({has:page.locator('text').filter({hasText:new RegExp('^'+label+'$')})});
}

async function verifyDrawer(page,count){
  const drawer=page.locator('#detailPanel');
  await expect(drawer).toBeVisible();
  await expect(drawer.locator('#dpSub')).toContainText(count+' total');
  const rows=drawer.locator('#rlItems .rl-row');
  await expect(rows).toHaveCount(count);
  return rows;
}

async function checkCategory(page,card,vpc,label,ids){
  const footer=['subnet','gateway','endpoint'].includes(label);
  const control=footer?card.locator('text').filter({hasText:new RegExp('^\\d+ '+label+'s?$')}):barControl(page,card,label);
  const count=parseInt(await (footer?control:control.locator('text').last()).textContent(),10);
  expect(count,vpc+' '+label+' advertised count').toBe(ids.length);
  await control.click();
  const rows=await verifyDrawer(page,count);
  for(const id of ids)await expect(rows.filter({has:page.getByText(id,{exact:true})}),vpc+' '+label+' '+id).toHaveCount(1);
  if(label==='ECS'){
    const suffix=vpc.slice(-1);
    await expect(rows.locator('dd').filter({hasText:'cluster-'+suffix})).toHaveCount(1);
    await expect(rows.locator('.dp-nav-btn')).toHaveAttribute('data-nav-id',new RegExp('^subnet-'+suffix+'[12]$'));
  }
  await page.locator('#dpClose').click();
}

test('every Executive VPC subtotal opens its exact resource membership',async({page})=>{
  await openFixture(page);
  for(const [id,counts] of Object.entries(expected)){
    const card=page.locator('.exec-card[data-vpc-id="'+id+'"]');
    const types={LB:'albs',ENI:'enis',VOL:'volumes',SG:'sgs',subnet:'subnets',gateway:'gateways',endpoint:'endpoints'};
    for(const [label,ids] of Object.entries(counts)){
      const action='vpc-'+(types[label]||label.toLowerCase());
      await test.step('map/executive/action:'+action,()=>checkCategory(page,card,id,label,ids));
    }
    const totalMembers=Object.entries(counts).filter(([label])=>!['subnet','gateway','endpoint'].includes(label)).flatMap(([,ids])=>ids);
    await test.step('map/executive/action:vpc-total',async()=>{
      const total=card.locator('[data-map-action="vpc-total"]');
      await expect(total).toHaveText(totalMembers.length+' listed');
      await total.click();
      const rows=await verifyDrawer(page,totalMembers.length);
      for(const name of totalMembers)await expect(rows.locator('.rl-row-head').getByRole('button',{name,exact:true})).toHaveCount(1);
      await page.locator('#dpClose').click();
    });
  }
  const empty=page.locator('.exec-card[data-vpc-id="vpc-empty"]').getByText('0 subnets',{exact:true});
  await empty.click();
  await verifyDrawer(page,0);
});


test('the same VPC ID in two scopes withholds ambiguous Executive cards and restores exact scoped totals',async({page})=>{
  const ids=['111111111111','222222222222'],vpc='vpc-shared';
  const accounts=['east','west'].map((key,i)=>{
    const region=i?'us-west-2':'us-east-1',subnet='subnet-'+key,instance='i-'+key;
    return {id:ids[i],label:key,folderRegion:region,textareas:{
      in_vpcs:{Vpcs:[{VpcId:vpc,OwnerId:ids[i],CidrBlock:'10.'+i+'.0.0/16',Tags:[{Key:'Name',Value:key+' VPC'}]}]},
      in_subnets:{Subnets:[{SubnetId:subnet,VpcId:vpc,AvailabilityZone:region+'a',CidrBlock:'10.'+i+'.1.0/24'}]},
      in_ec2:{Reservations:[{Instances:[{InstanceId:instance,VpcId:vpc,SubnetId:subnet,State:{Name:'running'}}]}]},
      in_vols:{Volumes:[{VolumeId:'vol-'+key,Attachments:[{InstanceId:instance}]}]},
      in_rts:{RouteTables:[{VpcId:vpc,RouteTableId:'rtb-'+key,Associations:[{Main:true}],Routes:[{DestinationCidrBlock:'0.0.0.0/0',GatewayId:'igw-'+key}]}]},
      in_igws:{InternetGateways:[{InternetGatewayId:'igw-'+key,Attachments:[{VpcId:vpc,State:'available'}]}]},
      in_vpces:{VpcEndpoints:[{VpcId:vpc,VpcEndpointId:'vpce-'+key,VpcEndpointType:'Interface',SubnetIds:[subnet]}]}
    }};
  });
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const project={_format:'awsmap',_version:'2.0',multiViewMode:true,textareas:{},accounts};
  await page.locator('#loadProjectInput').setInputFiles({name:'same-vpc.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await page.locator('#zoomLayoutSel [data-layout="executive"]').click();
  const both=['east','west'];
  for(const [toggle,keys] of [[null,both],['east',['west']],['east',both],['west',['east']],['west',both]]){
    if(toggle)await page.locator('#mergeAcctChips .merge-acct-chip').filter({hasText:toggle}).click();
    const cards=page.locator('.exec-card[data-vpc-id="vpc-shared"]');
    if(keys.length===2){
      await expect(page.locator('#mapSvg')).toContainText('Relationships withheld');
      await expect(cards).toHaveCount(0);
      for(const account of accounts)await expect(page.locator('#mapSvg')).toContainText(
        [account.id,account.folderRegion,vpc,account.label+' VPC'].join(' · '));
      continue;
    }
    await expect(cards).toHaveCount(1);
    for(const key of keys){
      const card=page.locator('.exec-card').filter({has:page.getByText(key+' VPC',{exact:true})});
      const sections={subnets:['subnet-'+key],ec2:['i-'+key],volumes:['vol-'+key],gateways:['igw-'+key],
        endpoints:['vpce-'+key],total:['i-'+key,'vol-'+key]};
      for(const [section,want] of Object.entries(sections)){
        await card.locator('[data-map-action="vpc-'+section+'"]').click();
        const rows=await verifyDrawer(page,want.length);
        const names=await rows.locator('.rl-open,.rl-disclose:not([aria-label])').allTextContents();
        expect(names.sort(),key+' '+section).toEqual(want.sort());
        await page.locator('#dpClose').click();
      }
    }
  }
});

