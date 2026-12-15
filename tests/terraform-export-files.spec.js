const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');
const fs=require('node:fs/promises');
const JSZip=require('../libs/jszip.min.js');

const label='Example network';
const literal='Cost '+String.fromCharCode(36)+'{monthly} %{display} # 1';
const ids=['vpc-fixture-west','vpc-fixture-east'];
function project(){
  const vpcs=ids.map((VpcId,i)=>({VpcId,CidrBlock:'10.'+(i+1)+'.0.0/16',
    Tags:[{Key:'Name',Value:label},{Key:'Display label',Value:literal}]}));
  const subnets=[0,0,1].map((i,n)=>({VpcId:ids[i],SubnetId:'subnet-fixture-'+n,AvailabilityZone:'us-west-2a',
    CidrBlock:'10.'+(i+1)+'.'+n+'.0/24',Tags:[{Key:'Name',Value:'same subnet'}]}));
  return {_format:'awsmap',textareas:{in_vpcs:{Vpcs:vpcs},in_subnets:{Subnets:subnets}}};
}

test.beforeEach(async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'terraform.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project()))});
  await expect(page.locator('.subnet-node')).toHaveCount(3);
  await page.locator('#ebToggle').click();
});

async function download(page) {
  const [file]=await Promise.all([page.waitForEvent('download'),page.locator('#iacDownload').click()]);
  expect(await file.failure()).toBeNull();
  return {name:file.suggestedFilename(),bytes:await fs.readFile(await file.path())};
}

for(const format of ['hcl','json'])for(const modular of [false,true]){
  test('Terraform '+format+' '+(modular?'module ZIP':'single file')+' has scoped resources, unique names and valid import targets',async({page})=>{
    await page.locator('#expTerraform').click();await page.locator('#iacFormat').selectOption(format);
    await page.locator('#iacScope').selectOption(ids[0]);await page.locator('#iacModular').setChecked(modular);
    await page.locator('#iacGenerate').click();const file=await download(page);
    const base='main.tf'+(format==='json'?'.json':''), childPath='modules/network/'+base;
    let root=file.bytes.toString(), child=root;
    if(modular){
      expect(file.name).toBe('aws-network-terraform.zip');
      const zip=await JSZip.loadAsync(file.bytes);
      expect(Object.keys(zip.files).filter(p=>!zip.files[p].dir).sort()).toEqual([base,childPath]);
      root=await zip.file(base).async('string');child=await zip.file(childPath).async('string');
      await page.locator('#iacFile').selectOption(childPath);
      expect(await page.locator('#iacPreview pre').textContent()).toBe(child);
    }else expect(file.name).toBe(base);
    expect(root+child).not.toContain(ids[1]);expect(root+child).not.toContain('subnet-fixture-2');
    if(format==='json'){
      const config=JSON.parse(root),moduleConfig=JSON.parse(child),res=moduleConfig.resource;
      const addresses=Object.entries(res).flatMap(([type,items])=>Object.keys(items).map(name=>type+'.'+name)).sort();
      expect(Object.keys(res.aws_vpc)).toHaveLength(1);expect(Object.keys(res.aws_subnet)).toHaveLength(2);
      expect(config.import.map(x=>x.to).sort()).toEqual(addresses.map(a=>(modular?'module.network.':'')+a));
      expect(config.import.map(x=>x.id).sort()).toEqual(['subnet-fixture-0','subnet-fixture-1',ids[0]].sort());
      expect(Object.values(res.aws_vpc)[0].tags['Display label']).toBe(literal.replace('$','$$$').replace('%','%%'));
      for(const subnet of Object.values(res.aws_subnet))expect(subnet.vpc_id).toBe('$'+'{aws_vpc.'+Object.keys(res.aws_vpc)[0]+'.id}');
      if(modular){
        expect(config.module.network.source).toBe('./modules/network');
        expect(config.resource).toBeUndefined();expect(moduleConfig.provider).toBeUndefined();
        expect(moduleConfig.terraform.required_providers.aws.source).toBe('hashicorp/aws');
      }
    }else{
      expect([...child.matchAll(/resource "aws_subnet" "([^"]+)"/g)].map(m=>m[1])).toHaveLength(2);
      expect(new Set([...child.matchAll(/resource "aws_subnet" "([^"]+)"/g)].map(m=>m[1])).size).toBe(2);
      expect(root).toContain(modular?'module.network.aws_subnet.':'to = aws_subnet.');
      if(modular){expect(root).toContain('source = "./modules/network"');expect(child).not.toContain('provider "aws"');}
    }
    await page.locator('#iacMode').selectOption('recreate');
    await expect(page.locator('#iacCopy')).toBeDisabled();await page.locator('#iacGenerate').click();
    await expect(page.locator('#iacPreview pre')).not.toContainText(format==='json'?'"import":':'import {');
  });
}

test('design-only Terraform exports the new VPC and excludes pre-existing VPCs',async({page})=>{
  await page.locator('#expTerraform').click();await page.locator('#iacMode').selectOption('create');
  await page.locator('#iacGenerate').click();await expect(page.locator('#iacPreview')).toContainText('No new design resources');
  await expect(page.locator('#iacDownload')).toBeDisabled();await page.locator('#iacClose').click();
  await page.locator('#designToggle').click();await page.locator('#statsBar [data-type=VPCs]').click();
  await page.locator('#detailPanel .design-toolbar').getByRole('button',{name:'+ VPC',exact:true}).click();
  await page.locator('#df_vpcname').fill('Planned');await page.locator('#df_vpccidr').fill('10.194.0.0/16');
  await page.locator('#df_ok').click();await expect(page.locator('.vpc-group')).toHaveCount(3);
  if(await page.locator('#detailPanel.open').count())await page.locator('#dpClose').click();
  if(await page.locator('#ebToggle').getAttribute('aria-expanded')==='false')await page.locator('#ebToggle').click();
  await page.locator('#expTerraform').click();await page.locator('#iacMode').selectOption('create');
  await page.locator('#iacFormat').selectOption('json');await page.locator('#iacGenerate').click();
  const doc=JSON.parse((await download(page)).bytes.toString());
  expect(Object.values(doc.resource.aws_vpc).map(x=>x.cidr_block)).toEqual(['10.194.0.0/16']);expect(doc.import).toBeUndefined();
});

test('CloudFormation preserves duplicate display names and references in JSON and YAML',async({page})=>{
  await page.locator('#expCloudformation').click();
  const yaml=require('js-yaml');
  const schema=yaml.JSON_SCHEMA.extend([new yaml.Type('!Ref',{kind:'scalar',construct:value=>({Ref:value})})]);
  for(const format of ['json','yaml']){
    await page.locator('#iacFormat').selectOption(format);await page.locator('#iacGenerate').click();
    const result=await download(page), source=result.bytes.toString();
    const stack=format==='json'?JSON.parse(source):yaml.load(source,{schema});
    const resources=stack.Resources,subnets=Object.values(resources).filter(r=>r.Type==='AWS::EC2::Subnet');
    expect(Object.values(resources).filter(r=>r.Type==='AWS::EC2::VPC')).toHaveLength(2);
    expect(subnets).toHaveLength(3);
    for(const sub of subnets)expect(resources[sub.Properties.VpcId.Ref].Properties.CidrBlock.split('.')[1]).toBe(sub.Properties.CidrBlock.split('.')[1]);
  }
});
