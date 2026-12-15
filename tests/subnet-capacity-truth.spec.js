const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');

const cases=[
  {id:'multi',cidr:'10.40.1.0/24',available:248,summary:'248/251 IPv4 available',status:'1% (3 of 251 unavailable)'},
  {id:'missing',cidr:'10.40.2.0/24',summary:'IPv4 availability unknown',status:'Unknown'},
  {id:'empty',cidr:'10.40.3.0/24',available:251,summary:'251/251 IPv4 available',status:'0% (0 of 251 unavailable)'},
  {id:'full',cidr:'10.40.4.0/24',available:0,summary:'0/251 IPv4 available',status:'100% (251 of 251 unavailable)'},
  {id:'invalid',cidr:'not-an-ip/24',available:3,summary:'IPv4 availability unknown',status:'Unknown'},
  {id:'ipv6',ipv6:true,available:0,summary:'IPv4 availability unknown',status:'Unknown'},
  {id:'conflict',cidr:'10.40.5.0/24',available:253,summary:'IPv4 availability unknown',status:'Unknown'},
  {id:'invalid-prefix',cidr:'10.40.6.0/30',available:1,summary:'IPv4 availability unknown',status:'Unknown'},
  {id:'public-range',cidr:'198.51.100.0/24',available:220,summary:'220 IPv4 available',status:'Unknown'}
];
const vpc='vpc-capacity';
function inventory(){
  const subnets=cases.map(c=>({SubnetId:'subnet-'+c.id,VpcId:vpc,AvailabilityZone:'us-east-1a',CidrBlock:c.cidr,
    AvailableIpAddressCount:c.available,Ipv6Native:c.ipv6,
    ...(c.ipv6?{Ipv6CidrBlockAssociationSet:[{Ipv6CidrBlock:'2001:db8:1::/64'}]}:{})}));
  const ips=[10,11,12].map((n,i)=>({PrivateIpAddress:'10.40.1.'+n,Primary:i===0}));
  return {_format:'awsmap',textareas:{in_vpcs:{Vpcs:[{VpcId:vpc,CidrBlock:'10.40.0.0/16'}]},
    in_subnets:{Subnets:subnets},in_enis:{NetworkInterfaces:[{NetworkInterfaceId:'eni-single',VpcId:vpc,
      SubnetId:'subnet-multi',PrivateIpAddress:'10.40.1.10',PrivateIpAddresses:ips},
      {NetworkInterfaceId:'eni-unconfirmed',VpcId:vpc,SubnetId:'subnet-missing',PrivateIpAddress:'10.40.2.9'}]}}};
}

test('subnet IPv4 capacity follows explicit availability and withholds unsupported utilization',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'subnet-capacity.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(inventory()))});
  await expect(page.locator('#mapSvg .subnet-node')).toHaveCount(cases.length);
  for(const c of cases){
    await page.locator('#mapSvg [data-subnet-id="subnet-'+c.id+'"]').dispatchEvent('click');
    await expect(page.locator('#dpSub .dp-subnet-usage')).toHaveText(c.summary);
    await expect(page.locator('#dpBody .dp-capacity-heading span')).toHaveText(c.status);
    await expect(page.locator('#dpBody .dp-capacity-track')).toHaveCount(c.status==='Unknown'?0:1);
    await page.locator('#dpClose').click();
  }
});
