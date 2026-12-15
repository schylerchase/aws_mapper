const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');
const {downloadFrom}=require('./dashboard-workflow-helpers');
const JSZip=require('../libs/jszip.min.js');
const yaml=require('js-yaml');

const owners=[
  {name:'East network',key:'east',id:'111111111111',zone:'us-east-1a',cidr:'10.61.0.0/16',sub:'10.61.1.0/24'},
  {name:'West network',key:'west',id:'222222222222',zone:'us-west-2a',cidr:'10.62.0.0/16',sub:'10.62.1.0/24'}
];
const vpcId=(owner,overlap)=>overlap?'vpc-shared':'vpc-'+owner.key;
async function openProject(page,overlap=false,compute=false){
  const accounts=owners.map(owner=>{
    const VpcId=vpcId(owner,overlap),SubnetId='subnet-'+owner.key;
    const textareas={in_vpcs:{Vpcs:[{VpcId,OwnerId:owner.id,CidrBlock:owner.cidr,Tags:[{Key:'Name',Value:owner.name}]}]},
      in_subnets:{Subnets:[{VpcId,OwnerId:owner.id,SubnetId,CidrBlock:owner.sub,AvailabilityZone:owner.zone,Tags:[{Key:'Name',Value:'Shared label'}]}]}};
    if(compute)textareas.in_ec2={Reservations:[{OwnerId:owner.id,Instances:[{InstanceId:'i-'+owner.key,VpcId,SubnetId,State:{Name:'running'}}]}]};
    return {id:owner.id,label:owner.name,folderRegion:owner.zone.slice(0,-1),textareas};
  });
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'two-owners.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({_format:'awsmap',_version:'2.0',multiViewMode:true,accounts,textareas:{}}))});
  await expect(page.locator('#mergeAcctChips .merge-acct-chip')).toHaveCount(2);
  if(overlap)await expect(page.locator('#mapSvg')).toContainText('Relationships withheld');
  else await expect(page.locator('.vpc-group')).toHaveCount(2);
}
async function showExport(page,type,owner){
  if(await page.locator('#ebToggle').getAttribute('aria-expanded')!=='true')await page.locator('#ebToggle').click();
  await page.locator(type==='tf'?'#expTerraform':'#expCloudformation').click();
  const unobstructed=await page.locator('#iacGenerate').evaluate(button=>{
    const bounds=button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(bounds.x+bounds.width/2,bounds.y+bounds.height/2));
  });
  expect(unobstructed,'Generate receives clicks even when both the sidebar and exporter are open').toBe(true);
  const selector=page.locator('#iacScope');
  if(!owner){await selector.selectOption('all');return}
  const options=await selector.locator('option').allTextContents();
  const matches=options.map((label,i)=>label.includes(owner.name)?i:-1).filter(i=>i>=0);
  expect(matches).toHaveLength(1);
  await selector.selectOption({index:matches[0]});
}
async function toggle(page,owner){await page.locator('#mergeAcctChips .merge-acct-chip').filter({hasText:owner.name}).click()}
async function getTerraformFiles(bytes,format,modular){
  if(!modular){const text=bytes.toString();return {root:text,child:text}}
  const file=format==='json'?'main.tf.json':'main.tf',path='modules/network/'+file;
  const zip=await JSZip.loadAsync(bytes);
  expect(Object.values(zip.files).filter(x=>!x.dir).map(x=>x.name).sort()).toEqual([file,path]);
  return {root:await zip.file(file).async('string'),child:await zip.file(path).async('string')};
}
function parseHclResource(text,type){
  const blocks=[...text.matchAll(/^resource "([^"]+)" "([^"]+)" \{([\s\S]*?)^\}/gm)];
  return Object.fromEntries(blocks.filter(m=>m[1]===type).map(([,kind,name,body])=>[name,{
    cidr_block:body.match(/cidr_block\s*=\s*"([^"]+)"/)?.[1],
    vpc_id:body.match(/vpc_id\s*=\s*(aws_vpc\.[^\s]+)\s*$/m)?.[1]
  }]));
}
function verifyTerraformFiles(files,format,modular,mode,want,overlap){
  const json=format==='json',root=json?JSON.parse(files.root):null,resources=json?JSON.parse(files.child).resource:null;
  if(json)expect(Boolean(root.variable?.aws_region)).toBe(!modular);
  else expect(files.root.includes('variable "aws_region"')).toBe(!modular);
  const vpcs=json?resources.aws_vpc:parseHclResource(files.child,'aws_vpc');
  const subnets=json?resources.aws_subnet:parseHclResource(files.child,'aws_subnet');
  expect(Object.values(vpcs).map(r=>r.cidr_block).sort()).toEqual(want.map(o=>o.cidr).sort());
  expect(Object.values(subnets).map(r=>r.cidr_block).sort()).toEqual(want.map(o=>o.sub).sort());
  for(const o of want){
    const name=Object.keys(vpcs).find(k=>vpcs[k].cidr_block===o.cidr);
    const sn=Object.values(subnets).find(s=>s.cidr_block===o.sub);
    const ref='aws_vpc.'+name+'.id';
    expect(sn.vpc_id).toBe(json?'$'+'{'+ref+'}':ref);
  }
  const imports=json?(root.import||[]):[...files.root.matchAll(/^import \{([\s\S]*?)^\}/gm)].map(m=>({
    id:m[1].match(/id\s*=\s*"([^"]+)"/)[1],to:m[1].match(/to\s*=\s*(\S+)/)[1]}));
  expect(imports.map(x=>x.id).sort()).toEqual(mode==='import'?want.flatMap(o=>[vpcId(o,overlap),'subnet-'+o.key]).sort():[]);
  if(mode==='import'){
    const addresses=[...Object.keys(vpcs).map(n=>'aws_vpc.'+n),...Object.keys(subnets).map(n=>'aws_subnet.'+n)];
    expect(imports.map(x=>x.to).sort()).toEqual(addresses.map(addr=>(modular?'module.network.':'')+addr).sort());
    for(const o of want){
      for(const [kind,rows,cidr,expectedId] of [['aws_vpc',vpcs,o.cidr,vpcId(o,overlap)],['aws_subnet',subnets,o.sub,'subnet-'+o.key]]){
        const name=Object.keys(rows).find(k=>rows[k].cidr_block===cidr);
        const address=(modular?'module.network.':'')+kind+'.'+name;
        expect(imports.find(entry=>entry.to===address)?.id).toBe(expectedId);
      }
    }
  }
}
const yamlSchema=yaml.JSON_SCHEMA.extend([new yaml.Type('!Ref',{kind:'scalar',construct:Ref=>({Ref})})]);
function verifyFormation(bytes,format,want){
  const stack=format==='yaml'?yaml.load(bytes.toString(),{schema:yamlSchema}):JSON.parse(bytes.toString());
  const list=Object.entries(stack.Resources),vpcs=list.filter(([,r])=>r.Type==='AWS::EC2::VPC');
  const subs=list.filter(([,r])=>r.Type==='AWS::EC2::Subnet');
  expect(vpcs.map(([,v])=>v.Properties.CidrBlock).sort()).toEqual(want.map(o=>o.cidr).sort());
  expect(subs.map(([,s])=>s.Properties.CidrBlock).sort()).toEqual(want.map(o=>o.sub).sort());
  expect(Object.values(stack.Outputs).map(output=>output.Value.Ref).sort()).toEqual(vpcs.map(([key])=>key).sort());
  for(const o of want){
    const [,sub]=subs.find(([,r])=>r.Properties.CidrBlock===o.sub);
    expect(stack.Resources[sub.Properties.VpcId.Ref].Properties.CidrBlock).toBe(o.cidr);
  }
}
async function exportScope(page,type,scope,want,overlap,fullMatrix){
  await showExport(page,type,scope);
  for(const format of type==='tf'?['hcl','json']:['json','yaml']){
    await page.locator('#iacFormat').selectOption(format);
    if(type==='cf'){
      await page.locator('#iacGenerate').click();
      verifyFormation(await downloadFrom(page,'#iacDownload'),format,want);continue;
    }
    for(const modular of [false,true]){
      await page.locator('#iacModular').setChecked(modular);
      await page.locator('#iacVars').setChecked(!modular);
      for(const mode of fullMatrix?['import','recreate','create']:['import']){
        await page.locator('#iacMode').selectOption(mode);await page.locator('#iacGenerate').click();
        if(mode==='create'){
          await expect(page.locator('#iacPreview')).toContainText('No new design resources');
          await expect(page.locator('#iacDownload')).toBeDisabled();continue;
        }
        const bytes=await downloadFrom(page,'#iacDownload');
        verifyTerraformFiles(await getTerraformFiles(bytes,format,modular),format,modular,mode,want,overlap);
      }
    }
  }
  await page.locator('#iacClose').click();
}
test('Terraform and CloudFormation downloads match the visible project after account and layout changes',async({page})=>{
  test.setTimeout(120000);await openProject(page);
  const [east,west]=owners;
  for(const [layout,change,scope,want] of [['grid',null,null,owners],['landingzone',west,null,[east]],
    ['executive',west,west,[west]],['grid',east,null,[west]]]){
    if(change)await toggle(page,change);
    await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
    for(const type of ['tf','cf'])await exportScope(page,type,scope,want,false,layout==='grid');
  }
});
for(const type of ['tf','cf'])test(type+' selecting a VPC shared by two owners exports only its selected owner',async({page})=>{
  test.setTimeout(90000);await openProject(page,true);
  await exportScope(page,type,null,owners,true,false);
  for(const [owner,layout] of [[owners[0],'grid'],[owners[1],'executive']]){
    await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
    await exportScope(page,type,owner,[owner],true,false);
  }
});
test('saved offline reports keep their own scoped resource links while the open map changes accounts',async({page,context})=>{
  await openProject(page,false,true);
  for(const [hidden,shown,layout] of [[owners[1],owners[0],'landingzone'],[owners[0],owners[1],'executive']]){
    if(shown===owners[1])await toggle(page,shown);
    await toggle(page,hidden);
    await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
    await page.locator('#reportsBtn').click();
    const bytes=await downloadFrom(page,'#rptExportHTML');
    const url=new URL('/offline-'+shown.key+'.html',BASE).href,offline=await context.newPage();
    await offline.route('**/*',r=>r.request().url()===url?r.fulfill({contentType:'text/html',body:bytes}):r.abort());
    await offline.goto(url);
    const rows=offline.locator('[data-resource-id]');
    const ids=await rows.evaluateAll(nodes=>nodes.map(n=>n.dataset.resourceId).sort());
    expect(ids).toEqual(['i-'+shown.key,'subnet-'+shown.key,'vpc-'+shown.key]);
    const link=offline.locator('#rpt-tbl-budr .rpt-res-link');
    await expect(link).toHaveCount(1);await link.click();
    const row=offline.locator(await link.getAttribute('href'));
    await expect(row).toBeInViewport();await expect(row).toHaveAttribute('data-resource-id','i-'+shown.key);
    await expect(row).toHaveAttribute('data-account',shown.id);
    await offline.close();await page.locator('#udashClose').click();
  }
});

