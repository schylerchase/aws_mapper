const {test,expect}=require('./support/browser-test');
const {sample,openSample,upload,jsonDownload}=require('./map-workflow-fixture.cjs');

test('comparison matches duplicate database names to their own account and region regardless of file order',async({page})=>{
  const current=sample();
  const accounts=['111111111111','222222222222'],regions=['us-east-1','us-west-2'];
  const vpcs=['vpc-map-workflow','vpc-second-example'];
  current.textareas.in_vpcs.Vpcs.push({VpcId:vpcs[1],OwnerId:accounts[1],CidrBlock:'10.81.0.0/16'});
  current.textareas.in_subnets.Subnets.push({VpcId:vpcs[1],SubnetId:'subnet-second-example',CidrBlock:'10.81.1.0/24',OwnerId:accounts[1],AvailabilityZone:'us-west-2a'});
  const databases=accounts.map((id,i)=>({DBInstanceIdentifier:'shared-db',DBInstanceArn:'arn:aws:rds:'+regions[i]+':'+id+':db:shared-db',
    Engine:'postgres',EngineVersion:i?'15.4':'16.1',DBSubnetGroup:{VpcId:vpcs[i],Subnets:[]}}));
  current.textareas.in_rds={DBInstances:databases};
  const base=structuredClone(current);base.textareas.in_rds.DBInstances[0].EngineVersion='15.8';
  base.textareas.in_rds.DBInstances.reverse();
  await openSample(page,current);
  await page.locator('#diffFileInput').setInputFiles(upload('baseline.awsmap',base));
  const dash=page.locator('#diffDash.open');
  await dash.locator('#diffTypeFilter').selectOption('rdsInstances');
  const rows=dash.locator('tr[data-dd-idx]');await expect(rows).toHaveCount(2);
  const modified=rows.filter({has:page.getByText('modified',{exact:true})});
  await expect(modified).toHaveCount(1);await expect(rows.filter({has:page.getByText('unchanged',{exact:true})})).toHaveCount(1);
  const exported=await jsonDownload(page,()=>dash.locator('#diffDashExportJSON').click());
  expect(exported.modified.find(r=>r.key==='shared-db').scope).toBe(databases[0].DBInstanceArn);
  await dash.locator('#diffVpcFilter').selectOption(vpcs[0]);await expect(rows).toHaveCount(1);
  await modified.locator('[data-dd-detail]').click();
  const testRecord=page.locator('.diff-record');
  await expect(testRecord).toContainText('15.8');await expect(testRecord).toContainText('16.1');
  await expect(testRecord.getByLabel('Baseline JSON')).toContainText(databases[0].DBInstanceArn);
  await expect(testRecord.getByLabel('Current JSON')).toContainText(databases[0].DBInstanceArn);
});


test('merged baseline compares its visible source accounts even without aggregate textarea copies',async({page})=>{
  const current=sample();
  const baseline={_format:'awsmap',_version:'2.0',multiViewMode:true,textareas:{},accounts:[
    {id:'111111111111',region:'us-east-1',visible:true,textareas:current.textareas},
    {id:'222222222222',region:'us-west-2',visible:false,textareas:{in_vpcs:{Vpcs:[{VpcId:'vpc-hidden-fixture'}]}}}
  ]};
  await openSample(page,current);await page.locator('#diffFileInput').setInputFiles(upload('saved-merge.awsmap',baseline));
  const dash=page.locator('#diffDash.open');
  await expect(dash.locator('#diffDashMeta')).toContainText('+0 added  -0 removed  ~0 modified');
  await expect(dash.locator('#diffDashBody')).not.toContainText('vpc-hidden-fixture');
});

test('ambiguous duplicate service names do not overwrite a previous comparison',async({page})=>{
  const current=sample();
  current.textareas.in_ecs={services:[{serviceName:'same-service',clusterArn:'arn:aws:ecs:us-east-1:111111111111:cluster/group-one'},
    {serviceName:'same-service',clusterArn:'arn:aws:ecs:us-east-1:111111111111:cluster/group-two'}]};
  await openSample(page,current);
  const input=page.locator('#diffFileInput');
  await input.setInputFiles(upload('valid.awsmap',current));
  const dash=page.locator('#diffDash.open');
  await expect(dash).toBeVisible();const label=await dash.locator('#diffDashLabel').innerText();
  const legacy=structuredClone(current);legacy.textareas.in_ecs={services:[{serviceName:'same-service'}]};
  const chooser=page.waitForEvent('filechooser');await dash.locator('#diffDashFileBtn').click();
  await (await chooser).setFiles(upload('ambiguous.awsmap',legacy));
  await expect(page.getByText(/Comparison unavailable: Multiple records share same-service/)).toBeVisible();
  await expect(dash.locator('#diffDashLabel')).toHaveText(label);
});

