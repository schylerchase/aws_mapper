const {expectControlOutcome}=require('./support/control-outcome-step.cjs');
const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');
const {cases}=require('./support/map-topology-truth.cjs');

function countedProject() {
  const project=structuredClone(cases[0].project), ta=project.textareas, vpc='vpc-spoke', sub='subnet-app';
  Object.assign(ta,{
    in_nacls:{NetworkAcls:[{NetworkAclId:'acl-one',VpcId:vpc,Associations:[{SubnetId:sub}],Entries:[]}]},
    in_sgs:{SecurityGroups:[{GroupId:'sg-one',GroupName:'sg-one',VpcId:vpc,IpPermissions:[],IpPermissionsEgress:[]}]},
    in_albs:{LoadBalancers:[{LoadBalancerName:'lb-one',LoadBalancerArn:'arn:aws:elasticloadbalancing:us-east-1:111111111111:loadbalancer/app/lb-one',
      Type:'network',VpcId:vpc,AvailabilityZones:[{SubnetId:sub,ZoneName:'us-east-1a'}]}]},
    in_tgs:{TargetGroups:[{TargetGroupName:'tg-one',TargetGroupArn:'arn:aws:elasticloadbalancing:us-east-1:111111111111:targetgroup/tg-one',VpcId:vpc}]},
    in_rds:{DBInstances:[{DBInstanceIdentifier:'db-one',DBSubnetGroup:{VpcId:vpc,Subnets:[{SubnetIdentifier:sub}]}}]},
    in_ecs:{services:[{serviceName:'service-one',clusterArn:'arn:aws:ecs:us-east-1:111111111111:cluster/one',networkConfiguration:{awsvpcConfiguration:{subnets:[sub]}}}]},
    in_lambda:{Functions:[{FunctionName:'fn-one',VpcConfig:{VpcId:vpc,SubnetIds:[sub]}},{FunctionName:'non-vpc'}]},
    in_elasticache:{CacheClusters:[{CacheClusterId:'cache-one',VpcId:vpc}]},
    in_redshift:{Clusters:[{ClusterIdentifier:'warehouse-one',VpcId:vpc}]},
    in_vpn:{VpnConnections:[{VpnConnectionId:'vpn-one',State:'available'}]},
    in_snaps:{Snapshots:[{SnapshotId:'snap-one',VolumeId:'vol-truth-app',State:'completed'}]},
    in_s3:{Buckets:[{Name:'fixture-bucket'}]},
    in_r53:{HostedZones:[{Id:'/hostedzone/ZONE',Name:'fixture.test.',Config:{PrivateZone:false},ResourceRecordSetCount:2}]},
    in_waf:{WebACLs:[{Id:'acl-web',Name:'web-one'}]},
    in_cf:{DistributionList:{Items:[{Id:'D1',DomainName:'sample.example.test',Origins:{Items:[]}}]}}
  });
  // Duplicate the response records, as can happen with overlapping pages or a repeated export.
  for(const page of Object.values(ta)){
    const response=page.DistributionList || page;
    for(const items of Object.values(response))if(Array.isArray(items) && items.length)items.push(structuredClone(items[0]));
  }
  return project;
}

// Hand-counted distinct resources. The rejected peering is inventory, never a live link.
// Lambda counts are VPC functions; the non-VPC function does not belong on the network map.
const expected={
  VPCs:['vpc-hub','vpc-spoke','vpc-isolated'], Subnets:['subnet-public','subnet-private','subnet-app','subnet-isolated'],
  Public:['subnet-public'], Private:['subnet-private','subnet-app','subnet-isolated'],
  Gateways:['igw-border','nat-private','tgw-transit','tgw-backup','vpce-app'],
  RTs:['rtb-hub-main','rtb-hub-private','rtb-app','rtb-isolated'],NACLs:['acl-one'],SGs:['sg-one'],
  EC2:['Fixture app'],ENIs:['eni-truth-app'],ALBs:['lb-one'],TGs:['tg-one'],RDS:['db-one'],ECS:['service-one'],
  Lambda:['fn-one'],Cache:['cache-one'],Redshift:['warehouse-one'],Peering:['pcx-good','pcx-rejected'],
  VPNs:['vpn-one'],Endpoints:['vpce-app'],Volumes:['vol-truth-app'],Snapshots:['snap-one'],
  S3:['fixture-bucket'],R53:['fixture.test.'],WAF:['web-one'],CF:['sample.example.test']
};
const executive={
  VPCs:'VPCs',Subnets:'Subnets',EC2:'EC2',LB:'ALBs',RDS:'RDS',ECS:'ECS','VPC Lambda':'Lambda',ENI:'ENIs',
  SG:'SGs',VOL:'Volumes',S3:'S3',R53:'R53',CloudFront:'CF',VPN:'VPNs',Peering:'Peering',Snapshots:'Snapshots',
  WAF:'WAF',ElastiCache:'Cache',Redshift:'Redshift'
};
async function openFixture(page,project) {
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'map-count.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.locator('#statsBar [data-type="VPCs"]')).toBeVisible();
}
async function verifyMembers(page,trigger,want) {
  await trigger.click();
  const rows=page.locator('#rlItems > .rl-row:visible');
  await expect(rows).toHaveCount(want.length);
  const entries=await rows.evaluateAll(nodes=>nodes.map(row=>({
    name:row.querySelector('.rl-open,.rl-disclose:not([aria-label])').textContent,
    facts:Object.fromEntries([...row.querySelectorAll('.rl-facts > div')].map(pair=>[
      pair.querySelector('dt').textContent,pair.querySelector('dd').textContent]))
  })));
  expect(entries.map(entry=>entry.name).sort()).toEqual([...want].sort());
  const identities={'Fixture app':['ID','i-truth-app'],'lake-group':['ID','sg-lake'],
    'fixture.test.':['ID','ZONE'],'sample.example.test':['ID','D1'],
    'lb-one':['ARN','arn:aws:elasticloadbalancing:us-east-1:111111111111:loadbalancer/app/lb-one']};
  for(const {name,facts} of entries){
    if(identities[name]){
      const [field,id]=identities[name];
      expect(facts[field],name+' stable identity').toBe(id);
    }
  }
  await page.locator('#dpClose').click();
}
async function verifyGridCounts(page) {
  for(const [type,members] of Object.entries(expected)){
    const chip=page.locator('#statsBar .stat-chip[data-type="'+type+'"]');
    await expect(chip.locator('b'),type).toHaveText(String(members.length));
    await expectControlOutcome('map/div[data-type='+type+']','The list contains exactly the hand-labelled '+type+' resources',()=>verifyMembers(page,chip,members));
  }
}
async function verifySubnetDetailLevels(page){
  const collapse=page.locator('#btnCollapse'),expand=page.locator('#btnExpand');
  for(let i=0;i<2 && await collapse.isEnabled();i++)await collapse.click();
  const subnet=page.locator('#mapSvg .subnet-node[data-subnet-id="subnet-app"]');
  await expect(subnet).toContainText('1 EC2, 1 NLB, 1 RDS, 1 ECS, 1 FN');
  for(let i=0;i<2 && await expand.isEnabled();i++)await expand.click();
  const resources=subnet.locator('.res-node');
  await expect(resources).toHaveCount(5);
  expect(await resources.evaluateAll(nodes=>nodes.map(n=>n.dataset.id).sort())).toEqual(['db-one','fn-one','i-truth-app','lb-one','service-one']);
  const ec2=resources.filter({has:page.getByText('EC2',{exact:true})});
  await expect(ec2.getByText('ENI',{exact:true})).toHaveCount(1);
  await expect(ec2.getByText('VOL',{exact:true})).toHaveCount(1);
  await expect(ec2).toContainText('1 snap');
}
test('hand-counted inventory and drilldowns agree in Grid, Hub-Spoke and Executive with repeated input',async({page})=>{
  test.setTimeout(120000);
  await openFixture(page,countedProject());
  await verifyGridCounts(page);
  await verifySubnetDetailLevels(page);
  await page.locator('#zoomLayoutSel [data-layout="landingzone"]').click();
  await verifyGridCounts(page);
  await verifySubnetDetailLevels(page);
  await page.locator('#zoomLayoutSel [data-layout="executive"]').click();
  for(const [label,type] of Object.entries({...executive,TGW:'TGW'})){
    const members=type==='TGW'?['tgw-transit','tgw-backup']:expected[type];
    await test.step('map/executive/action:header-'+type.toLowerCase(),async()=>{
      const card=page.locator('#mapSvg [data-map-action="header-'+type.toLowerCase()+'"]');
      await expect(card.locator('text').last()).toHaveText(label);
      await expect(card.locator('text').first(),label).toHaveText(String(members.length));
      await verifyMembers(page,card,members);
    });
  }
  const spoke=page.locator('.exec-card[data-vpc-id="vpc-spoke"]');
  await verifyMembers(page,spoke.getByText('8 listed',{exact:true}),[
    'Fixture app','lb-one','db-one','service-one','fn-one','eni-truth-app','vol-truth-app','sg-one'
  ]);
  for(const [vpc,count] of [['vpc-hub',2],['vpc-spoke',1],['vpc-isolated',1]]){
    await expect(page.locator('.exec-card[data-vpc-id="'+vpc+'"]').getByText(count+' subnet'+(count===1?'':'s'),{exact:true})).toBeVisible();
  }
});
function scopedCountsProject(){
  const scopes=['111111111111','222222222222','333333333333'].map((id,i)=>{
    const vpc='vpc-scope-'+i,subnet='subnet-scope-'+i;
    const textareas={in_vpcs:{Vpcs:[{VpcId:vpc,OwnerId:id,CidrBlock:'10.'+i+'.0.0/16'}]},
      in_subnets:{Subnets:[{SubnetId:subnet,VpcId:vpc,OwnerId:id,AvailabilityZone:'us-east-1a',CidrBlock:'10.'+i+'.1.0/24'}]}};
    if(i<2)textareas.in_ec2={Reservations:[{Instances:[{InstanceId:'i-same',VpcId:vpc,SubnetId:subnet,
      State:{Name:'running'},Tags:[{Key:'Name',Value:'member-'+i}]}]}]};
    return {id,label:'Scope '+i,folderRegion:'us-east-1',visible:true,textareas,collectionIssues:i===2?{in_ec2:'ERROR'}:{}};
  });
  return {_format:'awsmap',_version:'2.0',multiViewMode:true,accounts:scopes,textareas:{}};
}
test('a partial multi-account total keeps same-ID resources distinct and follows visible accounts',async({page})=>{
  await openFixture(page,scopedCountsProject());
  const chip=page.locator('#statsBar [data-type="EC2"]');
  await expect(chip).toHaveText('2EC2 loaded');
  await expect(page.locator('.ac-meta').filter({hasText:'EC2 unknown'})).toHaveCount(1);
  await verifyMembers(page,chip,['member-0','member-1']);
  await page.locator('#zoomLayoutSel [data-layout="executive"]').click();
  for(const i of [0,1])await verifyMembers(page,page.locator('.exec-card[data-vpc-id="vpc-scope-'+i+'"]').getByText('1 listed',{exact:true}),['member-'+i]);
  await page.locator('#zoomLayoutSel [data-layout="grid"]').click();
  await page.locator('#mergeAcctChips .merge-acct-chip').filter({hasText:'Scope 0'}).click();
  await expect(chip).toHaveText('1EC2 loaded');
  await verifyMembers(page,chip,['member-1']);
  await page.locator('#mergeAcctChips .merge-acct-chip').filter({hasText:'Scope 2'}).click();
  await expect(chip).toHaveText('1EC2');
  await verifyMembers(page,chip,['member-1']);
});
test('failed or missing collections never become a private subnet or a zero subnet total',async({page})=>{
  await openFixture(page,cases[1].project);
  for(const layout of ['grid','landingzone']){
    if(layout!=='grid')await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
    await expect(page.locator('#statsBar .map-collection-gap')).toBeVisible();
    await expect(page.locator('#statsBar [data-type="Private"]')).toHaveCount(0);
    const unknown=page.locator('#statsBar [data-type="Unknown"]');
    await expect(unknown.locator('b')).toHaveText('4');
    await expectControlOutcome('map/div[data-type=Unknown]','The unknown visibility list contains all four expected subnet IDs',()=>verifyMembers(page,unknown,expected.Subnets));
  }
  const lostSubnets={_format:'awsmap',textareas:{in_vpcs:cases[1].project.textareas.in_vpcs},collectionIssues:{in_subnets:'ERROR'}};
  await openFixture(page,lostSubnets);
  await page.locator('#zoomLayoutSel [data-layout="executive"]').click();
  await expect(page.locator('.exec-card').getByText('Subnets unknown',{exact:true})).toHaveCount(3);
  await expect(page.locator('.exec-card').getByText('0 subnets',{exact:true})).toHaveCount(0);
});

const secondCounts={VPCs:['vpc-lake'],Subnets:['subnet-lake'],Unknown:['subnet-lake'],
  SGs:['lake-group'],ENIs:['eni-lake'],S3:['lake-bucket']};
function liveCountsProject(){
  const id='222222222222',vpc='vpc-lake',subnet='subnet-lake';
  const second={in_vpcs:{Vpcs:[{VpcId:vpc,OwnerId:id,CidrBlock:'10.90.0.0/16'}]},
    in_subnets:{Subnets:[{VpcId:vpc,SubnetId:subnet,OwnerId:id,AvailabilityZone:'us-west-2a',CidrBlock:'10.90.1.0/24'}]},
    in_sgs:{SecurityGroups:[{GroupId:'sg-lake',GroupName:'lake-group',VpcId:vpc,IpPermissions:[],IpPermissionsEgress:[]}]},
    in_enis:{NetworkInterfaces:[{NetworkInterfaceId:'eni-lake',VpcId:vpc,SubnetId:subnet}]},in_s3:{Buckets:[{Name:'lake-bucket'}]}};
  return {_format:'awsmap',_version:'2.0',multiViewMode:true,textareas:{},accounts:[
    {id:'111111111111',label:'East',folderRegion:'us-east-1',textareas:countedProject().textareas},
    {id,label:'West',folderRegion:'us-west-2',textareas:second,collectorSnapshot:true,collectionIssues:{in_rts:'ERROR',in_ec2:'ERROR'}}
  ]};
}
function activeCounts(scopes) {
  const result={};
  for(const scope of scopes){
    for(const [type,ids] of Object.entries(scope==='East'?expected:secondCounts)){
      result[type]=(result[type]||[]).concat(ids);
    }
  }
  return result;
}
async function changeScope(page,scope){
  await page.locator('#mergeAcctChips .merge-acct-chip').filter({hasText:scope}).click();
}
async function checkCountChips(page,want){
  const chips=page.locator('#statsBar .stat-group:not(.stat-group-health) > [data-type]');
  await expect.poll(()=>chips.evaluateAll(nodes=>nodes.map(n=>n.dataset.type).sort())).toEqual(Object.keys(want).sort());
  for(const [type,ids] of Object.entries(want)){
    await test.step(type+' count and list',async()=>{
      const chip=page.locator('#statsBar .stat-chip[data-type="'+type+'"]');
      await expect(chip.locator('b')).toHaveText(String(ids.length));
      await verifyMembers(page,chip,ids);
    });
  }
}
const executiveVpcCounts={
  'vpc-hub':{subnets:['subnet-public','subnet-private'],gateways:['igw-border','nat-private']},
  'vpc-spoke':{subnets:['subnet-app'],ec2:['Fixture app'],albs:['lb-one'],rds:['db-one'],ecs:['service-one'],
    lambda:['fn-one'],enis:['eni-truth-app'],volumes:['vol-truth-app'],sgs:['sg-one'],endpoints:['vpce-app']},
  'vpc-isolated':{subnets:['subnet-isolated']},
  'vpc-lake':{subnets:['subnet-lake'],enis:['eni-lake'],sgs:['lake-group']}
};
async function checkExecutiveCard(page,vpc){
  const card=page.locator('.exec-card[data-vpc-id="'+vpc+'"]');
  const sections={...executiveVpcCounts[vpc]};
  const total=Object.entries(sections).filter(([type])=>!['subnets','gateways','endpoints'].includes(type)).flatMap(([,ids])=>ids);
  if(total.length)sections.total=total;
  const actions=card.locator('[data-map-action^="vpc-"]').filter({visible:true});
  for(const [type,ids] of Object.entries(sections)){
    const trigger=card.locator('[data-map-action="vpc-'+type+'"]');
    const value=['subnets','gateways','endpoints','total'].includes(type)?trigger:trigger.locator('text').last();
    await expect(value).toHaveText(new RegExp('^'+ids.length+'(?:\\D|$)'));
    await verifyMembers(page,trigger,ids);
  }
  expect(await actions.evaluateAll(nodes=>nodes.map(n=>n.dataset.mapAction).sort())).toEqual(Object.keys(sections).map(s=>'vpc-'+s).sort());
}
async function checkExecutiveCounts(page,want,scopes){
  const headers={};
  for(const type of Object.values(executive))if(want[type])headers[type.toLowerCase()]=want[type];
  if(scopes.includes('East'))headers.tgw=['tgw-transit','tgw-backup'];
  const controls=page.locator('#mapSvg [data-map-action^="header-"]');
  await expect.poll(()=>controls.evaluateAll(nodes=>nodes.map(n=>n.dataset.mapAction).sort())).toEqual(Object.keys(headers).map(t=>'header-'+t).sort());
  for(const [type,ids] of Object.entries(headers)){
    const control=page.locator('[data-map-action="header-'+type+'"]');
    await expect(control.locator('text').first()).toHaveText(String(ids.length));
    await verifyMembers(page,control,ids);
  }
  for(const id of want.VPCs)await checkExecutiveCard(page,id);
}
async function verifyLiveLayouts(page,scopes){
  const want=activeCounts(scopes);
  for(const layout of ['grid','landingzone','executive']){
    await test.step(scopes.join(' + ')+' in '+layout,async()=>{
      await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
      if(layout==='executive')await checkExecutiveCounts(page,want,scopes);
      else {
        await checkCountChips(page,want);
        const ec2=page.locator('#statsBar [data-type="EC2"]');
        if(scopes.includes('East'))await expect(ec2).toHaveText('1EC2'+(scopes.includes('West')?' loaded':''));
        if(scopes.includes('West'))await expect(page.locator('#statsBar .map-collection-gap')).toBeVisible();
      }
    });
  }
}
test('live account switches cannot leave an open count list showing a hidden owner',async({page})=>{
  await openFixture(page,liveCountsProject());
  await page.locator('#statsBar [data-type="VPCs"]').click();
  await expect(page.locator('#rlItems > .rl-row')).toHaveCount(4);
  await changeScope(page,'East');
  await expect(page.locator('#statsBar [data-type="VPCs"] b')).toHaveText('1');
  if(await page.locator('#detailPanel.open .resource-list').isVisible()){
    await expect(page.locator('#rlItems > .rl-row')).toHaveCount(1);
    await expect(page.locator('#rlItems')).toContainText('vpc-lake');
  }
});
test('live account and layout switches keep inventory totals and every Executive VPC list in scope',async({page})=>{
  test.setTimeout(240000);
  await openFixture(page,liveCountsProject());
  await verifyLiveLayouts(page,['East','West']);
  await changeScope(page,'West');
  await verifyLiveLayouts(page,['East']);
  await changeScope(page,'East');
  await expect(page.locator('#mapSvg .exec-card')).toHaveCount(0);
  await expect(page.locator('#statsBar [data-type]')).toHaveCount(0);
  await changeScope(page,'West');
  await verifyLiveLayouts(page,['West']);
  await changeScope(page,'East');
  await verifyLiveLayouts(page,['East','West']);
});

