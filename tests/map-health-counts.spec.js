const {test,expect}=require('./support/browser-test');
const {BASE,loadDemo}=require('./helpers');

function mapChip(page,label){
  return page.locator('#statsBar .stat-group-health > *').filter({hasText:new RegExp(' '+label+'$')});
}

async function openChip(page,label){
  const chip=mapChip(page,label);
  await expect(chip).toBeVisible();
  const count=Number(await chip.locator('b').innerText());
  await chip.click();
  return count;
}

const {loadDeferredCards}=require('./support/deferred-cards.cjs');

async function syntheticMap(page){
  const accounts=['111111111111','222222222222'], regions=['us-east-1','us-west-2'];
  const vpcs=regions.map((region,i)=>({VpcId:'vpc-scope-'+i,OwnerId:accounts[i],CidrBlock:'10.'+i+'.0.0/16',
    Arn:'arn:aws:ec2:'+region+':'+accounts[i]+':vpc/vpc-scope-'+i}));
  const subnets=regions.flatMap((region,i)=>[1,2].map(j=>({SubnetId:'subnet-scope-'+i+'-'+j,VpcId:vpcs[i].VpcId,
    OwnerId:accounts[i],CidrBlock:'10.'+i+'.'+j+'.0/24',AvailabilityZone:region+'a'})));
  const groups=vpcs.map((v,i)=>({GroupId:'sg-scope-'+i,VpcId:v.VpcId,OwnerId:v.OwnerId,GroupName:'public-access-'+i,
    IpPermissions:[{IpProtocol:'tcp',FromPort:22,ToPort:22,IpRanges:[{CidrIp:'0.0.0.0/0'}]}],IpPermissionsEgress:[]}));
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'summary-counts.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({_format:'awsmap',textareas:{in_vpcs:{Vpcs:vpcs},in_subnets:{Subnets:subnets},in_sgs:{SecurityGroups:groups}}}))});
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(2);
}

test('demo map assessment chips match findings, recovery resources, and IAM principals',async({page})=>{
  await loadDemo(page);
  for(const layout of ['grid','landingzone']){
    if(layout!=='grid')await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
    const findings=await openChip(page,'Compliance');
    expect(findings).toBeGreaterThan(0);
    await expect(page.locator('#udash.open .comp-finding-row').first()).toBeAttached();
    await loadDeferredCards(page);
    await expect(page.locator('#udash.open .comp-finding-row')).toHaveCount(findings);
    await page.locator('#udashClose').click();
    const assessments=await openChip(page,'BUDR');
    expect(assessments).toBeGreaterThan(0);
    await expect(page.locator('#udash.open .budr-res').first()).toBeAttached();
    await loadDeferredCards(page);
    await expect(page.locator('#udash.open .budr-res')).toHaveCount(assessments);
    await page.locator('#udashClose').click();
    const principals=await openChip(page,'IAM');
    expect(principals).toBeGreaterThan(0);
    await expect(page.locator('#detailPanel.open #rlItems .rl-principal')).toHaveCount(principals);
    await page.locator('#dpClose').click();
  }
});

test('account and region chips enumerate the scopes represented on the map',async({page})=>{
  await syntheticMap(page);
  for(const [label,ids] of [['Accounts',['111111111111','222222222222']],['Regions',['us-east-1','us-west-2']]]){
    expect(await openChip(page,label)).toBe(ids.length);
    const rows=page.locator('#detailPanel.open #rlItems .rl-row');
    await expect(rows).toHaveCount(ids.length);
    for(const id of ids)await expect(rows.locator('dd').filter({hasText:new RegExp('^'+id+'$')})).toHaveCount(1);
    await page.locator('#dpClose').click();
  }
});

test('muted findings remain represented when opening either map compliance total',async({page})=>{
  await syntheticMap(page);
  const count=await openChip(page,'Compliance');
  expect(count).toBeGreaterThan(0);
  await page.locator('#compViewToggle [data-view="table"]').click();
  const tableRows=page.locator('#compTbody tr:has(.comp-mute-btn)');
  await expect(tableRows).toHaveCount(count);
  await tableRows.first().getByRole('button',{name:'Mute',exact:true}).click();
  await expect.poll(()=>tableRows.count()).toBeLessThan(count);
  await page.locator('#udashClose').click();
  expect(await openChip(page,'Compliance')).toBe(count);
  await expect(page.locator('#compShowMuted')).toBeChecked();
  await expect(tableRows).toHaveCount(count);
  await page.locator('#udashClose').click();
  await page.locator('#zoomLayoutSel [data-layout="executive"]').click();
  const executive=page.locator('#mapSvg g:has(> .comp-bar-bg) > text').filter({hasText:/^\d+ findings?$/});
  const advertised=parseInt(await executive.textContent(),10);
  await executive.click();
  await expect(page.locator('#udash.open #compShowMuted')).toBeChecked();
  await expect(tableRows).toHaveCount(advertised);
});

test('design validation chip counts individual diagnostics from a local design change',async({page})=>{
  await syntheticMap(page);
  await page.locator('#designToggle').click();
  await page.evaluate(()=>addDesignChange({action:'add_vpc',params:{VpcId:'vpc-scope-new',CidrBlock:'172.30.0.0/16'}}));
  for(const layout of ['grid','landingzone']){
    await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
    const count=await openChip(page,'Design');
    expect(count).toBeGreaterThan(1);
    const rows=page.locator('#detailPanel.open #rlItems .rl-row');
    await expect(rows).toHaveCount(count);
    for(const id of ['vpc-scope-0','vpc-scope-1']){
      await expect(rows.filter({hasText:id}).filter({hasText:'single AZ'})).toHaveCount(1);
    }
    await page.locator('#dpClose').click();
  }
});


test('a VPC badge lists the same direct and child findings, then clears its resource scope',async({page})=>{
  await syntheticMap(page);
  const all=await openChip(page,'Compliance');
  await page.locator('#compViewToggle [data-view="table"]').click();
  const rows=page.locator('#compTbody tr:has(.comp-mute-btn)');
  await expect(rows).toHaveCount(all);
  const keys=['vpc-scope-0','sg-scope-0'];
  const resourceIds=()=>rows.locator('.comp-res-link').evaluateAll(nodes=>nodes.map(b=>b.dataset.rid));
  const expected=(await resourceIds()).filter(id=>keys.includes(id)).sort();
  expect(expected).toContain('sg-scope-0');
  await page.locator('#udashClose').click();
  const badge=page.locator('.comp-badge[data-resource-id="vpc-scope-0"]');
  await expect(badge.locator('text')).toHaveText(String(expected.length));
  await badge.click();
  await expect(rows).toHaveCount(expected.length);
  expect((await resourceIds()).sort()).toEqual(expected);
  await page.locator('#compClearScope').click();
  await expect(rows).toHaveCount(all); // cleared resource scope
});

const healthOwners={East:'111111111111',West:'222222222222'};
const healthRegions={East:'us-east-1',West:'us-west-2'};
function healthAccount(scope){
  const id=healthOwners[scope],region=healthRegions[scope],key=scope.toLowerCase();
  const vpc='vpc-'+key,subnet='subnet-'+key,group='sg-'+key;
  const textareas={
    in_vpcs:{Vpcs:[{VpcId:vpc,OwnerId:id,CidrBlock:'10.15.0.0/16'}]},
    in_subnets:{Subnets:[{VpcId:vpc,OwnerId:id,SubnetId:subnet,AvailabilityZone:region+'a',CidrBlock:'10.15.1.0/24'}]},
    in_sgs:{SecurityGroups:[{VpcId:vpc,GroupId:group,GroupName:group,OwnerId:id,
      IpPermissions:[{IpProtocol:'tcp',FromPort:22,ToPort:22,IpRanges:[{CidrIp:'0.0.0.0/0'}]}],IpPermissionsEgress:[]}]},
    in_ec2:{Reservations:[{OwnerId:id,Instances:[{VpcId:vpc,SubnetId:subnet,InstanceId:'i-'+key,
      State:{Name:'running'},MetadataOptions:{HttpTokens:'optional'},SecurityGroups:[{GroupId:group}]}]}]},
    in_iam:{UserDetailList:[{UserName:'user-'+key,UserId:'user-'+key,Arn:'arn:aws:iam::'+id+':user/user-'+key}],
      RoleDetailList:[],GroupDetailList:[],Policies:[]}
  };
  return {id,label:scope,folderRegion:region,textareas};
}
async function checkOpenFindings(page,scopes,findings){
  const expectedIds=prefix=>scopes.map(scope=>prefix+scope.toLowerCase()).sort();
  await page.locator('#compViewToggle [data-view="table"]').click();
  const rows=page.locator('#compTbody tr:has(.comp-mute-btn)');
  await expect(rows).toHaveCount(findings);
  for(const [id,prefix] of [['CIS 5.2','sg-'],['CKV_AWS_79','i-']]){
    const matches=rows.and(page.locator('tr[data-control="'+id+'"]')).locator('.comp-res-link');
    expect(await matches.evaluateAll(nodes=>nodes.map(n=>n.dataset.rid).sort())).toEqual(expectedIds(prefix));
  }
  await page.locator('#udashClose').click();
}
async function checkAssessmentChip(page,scopes){
  const expectedIds=prefix=>scopes.map(scope=>prefix+scope.toLowerCase()).sort();
  const findings=await openChip(page,'Compliance');
  await checkOpenFindings(page,scopes,findings);
  expect(await openChip(page,'BUDR')).toBe(scopes.length);
  await expect(page.locator('#udash .budr-res .br-name')).toHaveText(expectedIds('i-'));
  await page.locator('#udashClose').click();
  expect(await openChip(page,'IAM')).toBe(scopes.length);
  const users=page.locator('#detailPanel.open .rl-principal-name');
  await expect.poll(async()=>(await users.allTextContents()).sort()).toEqual(expectedIds('user-'));
  await page.locator('#dpClose').click();
}
async function checkScopeChips(page,scopes){
  for(const [label,idMap] of [['Accounts',healthOwners],['Regions',healthRegions]]){
    const chip=page.locator('#statsBar [data-type="'+label+'"]');
    if(scopes.length===1){await expect(chip).toHaveCount(0);continue}
    await expect(chip).toBeVisible();
    expect(await openChip(page,label)).toBe(scopes.length);
    const rows=page.locator('#detailPanel.open #rlItems .rl-row');
    await expect(rows).toHaveCount(scopes.length);
    const ids=await rows.locator('.rl-facts > div:first-child dd').evaluateAll(values=>values.map(n=>n.textContent).sort());
    expect(ids).toEqual(scopes.map(key=>idMap[key]).sort());
    await page.locator('#dpClose').click();
  }
}
test('live account and map switches reconcile assessment and scope chips with their visible records',async({page})=>{
  test.setTimeout(120000);
  const project={_format:'awsmap',_version:'2.0',multiViewMode:true,textareas:{},accounts:['East','West'].map(healthAccount)};
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'live-health.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.locator('#statsBar [data-type="VPCs"] b')).toHaveText('2');
  const phases=[[null,['East','West']],['East',['West']],['East',['East','West']],['West',['East']]];
  for(const [toggle,scopes] of phases){
    if(toggle)await page.locator('#mergeAcctChips .merge-acct-chip').filter({hasText:toggle}).click();
    for(const layout of ['grid','landingzone']){
      await test.step(scopes.join(' + ')+' '+layout,async()=>{
        await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
        await expect(page.locator('#statsBar [data-type="VPCs"] b')).toHaveText(String(scopes.length));
        await checkAssessmentChip(page,scopes);
        await checkScopeChips(page,scopes);
      });
    }
    await page.locator('#zoomLayoutSel [data-layout="executive"]').click();
    const summary=page.locator('#mapSvg g:has(> .comp-bar-bg) > text').filter({hasText:/^\d+ findings?$/});
    const findings=parseInt(await summary.textContent(),10);
    await summary.click();
    await checkOpenFindings(page,scopes,findings);
  }
});

