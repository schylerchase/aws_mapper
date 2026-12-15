const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');

const accounts=['111111111111','222222222222'];
const subnets=['subnet-0','subnet-1'];
const states=[
  {engine:'mysql',label:'MySQL',size:'db.t3.micro',runtime:'python3.12',memory:128},
  {engine:'postgres',label:'PostgreSQL',size:'db.t3.large',runtime:'nodejs22.x',memory:1024}
];

function scopedSearchProject(type){
  const textareas={
    in_vpcs:{Vpcs:accounts.map((OwnerId,i)=>({VpcId:'vpc-'+i,CidrBlock:'10.'+i+'.0.0/16',OwnerId}))},
    in_subnets:{Subnets:accounts.map((OwnerId,i)=>({SubnetId:subnets[i],VpcId:'vpc-'+i,
      CidrBlock:'10.'+i+'.0.0/24',AvailabilityZone:'us-east-1a',OwnerId}))}
  };
  if(type==='Lambda'){
    textareas.in_lambda={Functions:accounts.map((owner,i)=>({FunctionName:'shared-name',
      FunctionArn:'arn:aws:lambda:us-east-1:'+owner+':function:shared-name',Runtime:states[i].runtime,MemorySize:states[i].memory,
      VpcConfig:{VpcId:'vpc-'+i,SubnetIds:[subnets[i]],SecurityGroupIds:[]}}))};
  }else{
    textareas.in_rds={DBInstances:accounts.map((owner,i)=>({DBInstanceIdentifier:'shared-name',
      DBInstanceArn:'arn:aws:rds:us-east-1:'+owner+':db:shared-name',Engine:states[i].engine,DBInstanceClass:states[i].size,
      Endpoint:{Address:'shared-'+i+'.example.invalid'},DBSubnetGroup:{VpcId:'vpc-'+i,Subnets:[{SubnetIdentifier:subnets[i]}]}}))};
  }
  return {_format:'awsmap',textareas};
}

async function openSearchFixture(page,type){
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'search-records.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(scopedSearchProject(type)))});
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(2);
  await page.locator('#btnExpand').click();
  await expect(page.locator('#mapSvg .res-node[data-id="shared-name"]')).toHaveCount(2);
}

function zoomError(target){
  const svg=target.ownerSVGElement,ring=svg.querySelector('.zoom-highlight');
  if(!ring || Number(getComputedStyle(ring).opacity)===0)return Infinity;
  const center=element=>{
    const {x,y,width,height}=element.getBoundingClientRect();
    return [x+width/2,y+height/2];
  };
  const [x,y]=center(target.querySelector(':scope > rect'));
  const [rx,ry]=center(ring),[cx,cy]=center(svg);
  return Math.max(Math.abs(x-rx),Math.abs(y-ry),Math.abs(x-cx),Math.abs(y-cy));
}

for(const type of ['Lambda','RDS']){
  test('search opens the selected account '+type+' with the correct map target',async({page})=>{
    await openSearchFixture(page,type);
    for(const i of [1,0]){
      await page.locator('#searchBtn').click();
      await page.locator('#searchInput').fill('shared-name');
      const result=page.locator('#searchResults > div').filter({hasText:accounts[i]});
      await expect(result).toHaveCount(1);
      await result.click();
      const expected=page.locator('.subnet-node[data-subnet-id="'+subnets[i]+'"] .res-node[data-id="shared-name"]');
      await expect.poll(()=>expected.evaluate(zoomError),{message:'Search highlight and zoom center the chosen account’s card'}).toBeLessThan(2);
      const body=page.locator('#detailPanel.open #dpBody');
      if(type==='Lambda'){
        await expect(body).toContainText(states[i].runtime);
        await expect(body).toContainText(states[i].memory+' MB');
        await expect(body).toContainText('vpc-'+i);
      }else{
        await expect(body.locator('.rds-engine dd')).toContainText(states[i].label);
        await expect(body).toContainText(states[i].size);
        await expect(body).toContainText('shared-'+i+'.example.invalid');
      }
      await page.locator('#dpClose').click();
    }
  });
}
