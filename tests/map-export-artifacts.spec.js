const {test, expect}=require('./support/browser-test');
const fs=require('node:fs/promises');
const JSZip=require('../libs/jszip.min.js');
const {BASE}=require('./helpers');

const vpcs=['north','south','empty'].map((name,i)=>({
  VpcId:'vpc-sample-'+name, OwnerId:'111111111111', CidrBlock:'10.'+(i+1)+'.0.0/16',
  Tags:[{Key:'Name',Value:'Fixture '+name}]
}));
const subnets=vpcs.slice(0,2).map((v,i)=>({VpcId:v.VpcId,SubnetId:'subnet-sample-'+i,
  CidrBlock:'10.'+(i+1)+'.1.0/24',AvailabilityZone:'us-west-2a',Tags:[{Key:'Name',Value:'Subnet '+i}]}));
const ports={IpProtocol:'tcp',FromPort:443,ToPort:443};
function peering(status){
  return {VpcPeeringConnectionId:'pcx-'+status,Status:{Code:status},Tags:[{Key:'Name',Value:'Peer '+status}],
    RequesterVpcInfo:{VpcId:vpcs[0].VpcId},AccepterVpcInfo:{VpcId:vpcs[1].VpcId}};
}
async function openProject(page){
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const textareas={in_vpcs:{Vpcs:vpcs},in_subnets:{Subnets:subnets},in_peer:{VpcPeeringConnections:['active','rejected'].map(peering)}};
  textareas.in_sgs={SecurityGroups:[{
    GroupId:'sg-multi',GroupName:'multi',Description:'Multi-source',VpcId:vpcs[0].VpcId,
    IpPermissions:[{...ports,IpRanges:[{CidrIp:'192.0.2.0/24'},{CidrIp:'198.51.100.0/24'}],
      Ipv6Ranges:[{CidrIpv6:'2001:db8::/64'}],UserIdGroupPairs:[{GroupId:'sg-a'},{GroupId:'sg-b'}]}],
    IpPermissionsEgress:[]
  }]};
  await page.locator('#loadProjectInput').setInputFiles({name:'export-fixture.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({_format:'awsmap',textareas}))});
  await expect(page.locator('.vpc-group')).toHaveCount(3);
  await page.locator('#ebToggle').click();
}
async function download(page,id){
  const [event]=await Promise.all([page.waitForEvent('download',{timeout:12000}),page.locator('#'+id).click()]);
  expect(await event.failure()).toBeNull();
  return {name:event.suggestedFilename(),bytes:await fs.readFile(await event.path())};
}

test.beforeEach(async({page})=>openProject(page));

test('PNG contains visible diagram pixels and has readable dimensions',async({page})=>{
  const {bytes,name}=await download(page,'expPng');
  expect(name).toMatch(/\.png$/);
  expect(bytes.subarray(1,4).toString()).toBe('PNG');
  const pixels=await page.evaluate(async base64=>{
    const png=Uint8Array.from(atob(base64),character=>character.charCodeAt(0));
    const img=await createImageBitmap(new Blob([png],{type:'image/png'}));
    const canvas=document.createElement('canvas');canvas.width=128;canvas.height=96;
    const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0,128,96);
    const data=ctx.getImageData(0,0,128,96).data, colors=new Set();
    for(let i=0;i<data.length;i+=4)if(data[i+3]>0)colors.add(data[i]*65536+data[i+1]*256+data[i+2]);
    return {width:img.width,height:img.height,colors:colors.size};
  },bytes.toString('base64'));
  expect(pixels.width).toBeGreaterThan(300);
  expect(pixels.height).toBeGreaterThan(100);
  expect(pixels.colors).toBeGreaterThan(8);
});

test('Visio page includes all imported VPCs, both subnet labels and only one active peering connector',async({page})=>{
  const {bytes,name}=await download(page,'expVsdx');
  expect(name).toMatch(/\.vsdx$/);
  const zip=await JSZip.loadAsync(bytes);
  for(const part of ['[Content_Types].xml','visio/pages/pages.xml','visio/pages/_rels/pages.xml.rels'])expect(zip.file(part)).toBeTruthy();
  const xml=await zip.file('visio/pages/page1.xml').async('string');
  const result=await page.evaluate(source=>{
    const doc=new DOMParser().parseFromString(source,'application/xml');
    return {valid:doc.querySelector('parsererror')===null,labels:[...doc.querySelectorAll('Shape > Text')].map(el=>el.textContent),
      connectors:[...doc.querySelectorAll('Shape[NameU^="Conn."]')].map(s=>s.getAttribute('ID'))};
  },xml);
  expect(result.valid).toBe(true);
  for(const value of ['Fixture north','Fixture south','Fixture empty','Subnet 0','Subnet 1'])expect(result.labels.join('\n')).toContain(value);
  expect(result.connectors).toHaveLength(1);
});

for(const layout of ['grid','landingzone']){
  test('Lucid '+layout+' includes every VPC and subnet, finite geometry and valid line endpoints',async({page})=>{
    if(layout==='landingzone')await page.locator('#zoomLayoutSel [data-layout="landingzone"]').click();
    const {bytes,name}=await download(page,'expLucidDl');
    expect(name).toMatch(/\.lucid$/);
    const zip=await JSZip.loadAsync(bytes),doc=JSON.parse(await zip.file('document.json').async('string'));
    const {shapes,lines}=doc.pages[0],ids=new Set(shapes.map(shape=>shape.id));
    expect(ids.size).toBe(shapes.length);
    const text=JSON.stringify(shapes);
    for(const v of vpcs)expect(text).toContain(v.VpcId);
    for(const sub of subnets)expect(text).toContain(sub.SubnetId);
    for(const shape of shapes){
      const {x,y,w,h}=shape.boundingBox;
      expect([x,y,w,h].every(Number.isFinite),shape.id).toBe(true);
      expect(w).toBeGreaterThan(0);expect(h).toBeGreaterThan(0);
    }
    for(const line of lines){
      for(const end of [line.endpoint1,line.endpoint2]){
        if(end.type==='shapeEndpoint')expect(ids.has(end.shapeId),line.id).toBe(true);
        expect([end.position.x,end.position.y].every(Number.isFinite),line.id).toBe(true);
      }
    }
    if(layout==='grid'){
      const peers=lines.flatMap(line=>line.customData||[]).filter(d=>d.key==='Peering ID').map(d=>d.value);
      expect(peers).toEqual(['pcx-active']);
    }
  });
}

test('Terraform options change the scoped HCL and copied/downloaded result', async({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:new URL(BASE).origin});
  await page.locator('#expTerraform').click();
  await page.locator('#iacScope').selectOption(vpcs[0].VpcId);
  await page.locator('#iacMode').selectOption('import');await page.locator('#iacFormat').selectOption('hcl');
  await page.locator('#iacVars').check();await page.locator('#iacGenerate').click();
  const first=await page.locator('#iacPreview pre').innerText();
  expect(first).toContain('10.1.0.0/16');expect(first).not.toContain('10.2.0.0/16');
  expect(first).toContain('variable "aws_region"');expect(first).toMatch(/\bimport \{/);
  await page.locator('#iacCopy').click();
  const copied=await page.evaluate(()=>navigator.clipboard.readText());
  expect(copied.replace(/\r\n/g,'\n')).toBe(first);
  const result=await download(page,'iacDownload');
  expect(result.name).toBe('main.tf');expect(result.bytes.toString()).toBe(first);
  await page.locator('#iacMode').selectOption('recreate');await page.locator('#iacVars').uncheck();
  await page.locator('#iacGenerate').click();
  const next=await page.locator('#iacPreview pre').innerText();
  expect(next).not.toMatch(/\bimport \{/);expect(next).not.toContain('var.aws_region');
  await page.locator('#iacClose').click();await expect(page.locator('#iacModal')).toBeHidden();
});

// Covers: src/exports/exports-iac.js
test('CloudFormation JSON and YAML contain the selected VPC and cannot download stale options',async({page})=>{
  await page.locator('#expCloudformation').click();
  await page.locator('#iacScope').selectOption(vpcs[0].VpcId);await page.locator('#iacFormat').selectOption('json');
  await page.locator('#iacGenerate').click();const first=await download(page,'iacDownload');
  const stack=JSON.parse(first.bytes.toString());
  const cidrs=Object.values(stack.Resources).filter(r=>r.Type==='AWS::EC2::VPC').map(r=>r.Properties.CidrBlock);
  expect(cidrs).toEqual(['10.1.0.0/16']);expect(first.name).toBe('template.json');
  const rules=Object.values(stack.Resources).find(r=>r.Type==='AWS::EC2::SecurityGroup').Properties.SecurityGroupIngress;
  const sources=[{CidrIp:'192.0.2.0/24'},{CidrIp:'198.51.100.0/24'},{CidrIpv6:'2001:db8::/64'},
    {SourceSecurityGroupId:'sg-a'},{SourceSecurityGroupId:'sg-b'}];
  expect(rules).toEqual(sources.map(source=>({...ports,...source})));
  await page.locator('#iacFormat').selectOption('yaml');
  await expect(page.locator('#iacDownload')).toBeDisabled();
  await page.locator('#iacScope').selectOption(vpcs[1].VpcId);await page.locator('#iacGenerate').click();
  const second=await download(page,'iacDownload');
  expect(second.name).toBe('template.yaml');expect(second.bytes.toString()).toContain('10.2.0.0/16');
  expect(second.bytes.toString()).not.toContain('2001:db8::/64');
  expect(second.bytes.toString()).not.toContain('10.1.0.0/16');expect(second.bytes.toString()).toMatch(/^Resources:/m);
});

test('script menu downloads the shell and PowerShell collectors with inventory commands',async({page})=>{
  if(await page.locator('#sidebarToggle').getAttribute('aria-expanded')==='false')await page.locator('#sidebarToggle').click();
  for(const [id,name] of [['dlBash','export-aws-data.sh'],['dlPowershell','export-aws-data.ps1']]){
    await page.locator('#dlExportScript').click();const result=await download(page,id);
    expect(result.name).toBe(name);
    const packaged=await fs.readFile(require('node:path').join(__dirname,'../scripts',name),'utf8');
    expect(result.bytes.toString().replace(/\r\n/g,'\n')).toBe(packaged.replace(/\r\n/g,'\n'));
    for(const command of ['describe-vpcs','describe-subnets','describe-security-groups','list-functions'])expect(result.bytes.toString()).toContain(command);
    await expect(page.locator('#exportScriptMenu')).toBeHidden();
  }
});
