const {expect}=require('@playwright/test');
const {BASE}=require('./helpers');

const vpc='vpc-map-workflow', subnet='subnet-workflow-source', target='subnet-workflow-target';
function sample(name='Synthetic map',index=12) {
  const net='10.'+index+'.';
  const tag=Value=>[{Key:'Name',Value}];
  const interfaces=[{SubnetId:subnet,NetworkInterfaceId:'eni-map-fixture',PrivateIpAddress:net+'1.10',Groups:[{GroupId:'sg-map-fixture'}]}];
  return {_format:'awsmap',accountLabel:'Example-'+index,textareas:{
    in_vpcs:{Vpcs:[{VpcId:vpc,OwnerId:'111111111111',CidrBlock:net+'0.0/16',Tags:tag(name)}]},
    in_subnets:{Subnets:[subnet,target].map((SubnetId,i)=>({SubnetId,VpcId:vpc,AvailabilityZone:'us-east-1a',CidrBlock:net+(i+1)+'.0/24',Tags:tag('Example subnet '+i)}))},
    in_igws:{InternetGateways:[{InternetGatewayId:'igw-map-fixture',Attachments:[{VpcId:vpc}]}]},
    in_rts:{RouteTables:[{RouteTableId:'rtb-map-fixture',VpcId:vpc,Associations:[{Main:true}],
      Routes:[{DestinationCidrBlock:net+'0.0/16',GatewayId:'local'},{DestinationCidrBlock:'0.0.0.0/0',GatewayId:'igw-map-fixture'}]}]},
    in_ec2:{Reservations:[{Instances:[{InstanceId:'i-map-fixture',State:{Name:'running'},VpcId:vpc,SubnetId:subnet,PrivateIpAddress:net+'1.10',NetworkInterfaces:interfaces,SecurityGroups:[{GroupId:'sg-map-fixture'}],Tags:tag('Example compute')}]}]},
    in_sgs:{SecurityGroups:[{GroupId:'sg-map-fixture',GroupName:'example-group',VpcId:vpc,IpPermissions:[],IpPermissionsEgress:[]}]},
    in_nacls:{NetworkAcls:[{NetworkAclId:'acl-map-fixture',VpcId:vpc,Associations:[{SubnetId:subnet}],Entries:[]}]}
  }};
}
function upload(name,data){return {name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))}}
async function openSample(page,project=sample()){
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles(upload('Synthetic.awsmap',project));
  await expect(page.locator('#mapSvg .vpc-group').first()).toBeVisible();
  if(process.env.AWS_MAPPER_LIVE_WORKSPACE==='1')await require('./support/live-workspace.cjs').checkProjectLayouts(page,project);
}
async function more(page,name){await page.locator('#tbOverflowBtn').click();await page.locator('#tbOverflowMenu').getByRole('button',{name,exact:true}).click()}
async function jsonDownload(page,trigger){
  const pending=page.waitForEvent('download');await trigger();
  const file=await pending;
  return JSON.parse(await require('node:fs/promises').readFile(await file.path(),'utf8'));
}
async function expectMapHighlight(page,id){
  const marker=page.locator('#mapSvg .zoom-highlight');
  const shape=page.locator('#mapSvg [data-vpc-id="'+id+'"],#mapSvg [data-subnet-id="'+id+'"]').first().locator(':scope > rect').first();
  await expect(marker).toBeAttached();
  await expect.poll(async()=>{
    const center=el=>{const b=el.getBBox();return [b.x+b.width/2,b.y+b.height/2]};
    const [a,b]=await Promise.all([marker.evaluate(center),shape.evaluate(center)]);
    return Math.abs(a[0]-b[0])<1 && Math.abs(a[1]-b[1])<1;
  },{message:'Zoom outline centers on '+id}).toBe(true);
}
module.exports={sample,openSample,more,upload,jsonDownload,vpc,subnet,target,expectMapHighlight};
