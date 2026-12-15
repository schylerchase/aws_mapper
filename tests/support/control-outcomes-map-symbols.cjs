const namedTest='map-symbol-outcomes.spec.js / ';
const contract=(layout,action,test,result)=>[test,result,['map/'+layout+'/action:'+action],'step:map/'+layout+'/action:'+action];
const listChecks={
  'open-subnet':'The subnet drawer identifies the clicked private subnet.',
  'open-gateway':'The gateway drawer identifies the clicked internet gateway.',
  'open-peering':'The peering path opens the active peering’s own resource details.',
  'open-endpoints':'The endpoint badge opens only the endpoint attached to that VPC.',
  'open-zones':'The private DNS badge lists only the hosted zone associated with the VPC.',
  'open-records':'The hosted zone tile lists its two imported DNS records.',
  'toggle-records':'Expanding and collapsing shows and hides the actual DNS record values on the map.',
  'open-buckets':'The named bucket tile opens the selected bucket and excludes the other bucket.',
  'open-distributions':'The named distribution tile opens the selected distribution and excludes the other distribution.'
};
const executive='executive-vpc-counts.spec.js / every Executive VPC subtotal opens its exact resource membership';
const headers='map-count-truth.spec.js / hand-counted inventory and drilldowns agree in Grid, Hub-Spoke and Executive with repeated input';
const routes=namedTest+'Grid route branches and gateway trunks highlight only the referenced physical route';
const hub=namedTest+'Hub-Spoke Internet, VPC, and route highlights use the selected VPC connections';
const transit=layout=>namedTest+layout+' transit gateway symbol opens the specific attachment record';
module.exports=[
  ...['grid','landingzone'].flatMap(layout=>Object.entries(listChecks).map(([action,want])=>contract(layout,action,
    namedTest+layout+' named infrastructure symbols open the exact resource or inventory',want))),
  contract('grid','select-subnet-route',routes,'Clicking the private subnet branch locks its NAT path and selects only the expected NAT gateway.'),
  contract('grid','select-gateway-route',routes,'Clicking the transit trunk locks its gateway and paints the actual referencing subnet branch.'),
  contract('landingzone','select-vpc',hub,'The selected VPC header highlights its exact referenced transit gateway and path.'),
  contract('landingzone','select-route-vpc',hub,'The VPC transit spoke selects both known connections of its source VPC.'),
  contract('landingzone','select-internet',hub,'Internet selects only the attached internet gateway and its displayed route.'),
  ...['landingzone','executive'].map(layout=>contract(layout,'open-tgw',transit(layout),'The named transit gateway opens its ID and attached VPC.')),
  contract('executive','open-vpcs',transit('executive'),'The Executive VPC card opens only that VPC in the drawer.'),
  ...['vpcs','subnets','ec2','albs','rds','ecs','lambda','enis','sgs','volumes','s3','r53','cf','tgw','vpns','peering','snapshots','waf','cache','redshift']
    .map(type=>contract('executive','header-'+type,headers,'The '+type+' summary opens exactly the independently expected resources, including repeated input.')),
  ...['subnets','gateways','endpoints','ec2','albs','rds','ecs','lambda','enis','volumes','sgs','total']
    .map(type=>contract('executive','vpc-'+type,executive,'The per-VPC '+type+' control opens its labelled count and exact scoped members.')),
  ['map-health-counts.spec.js / muted findings remain represented when opening either map compliance total',
    'Executive findings opens the advertised number of confirmed finding rows, including muted entries.',
    ['map/executive/action:findings'],['toHaveCount(advertised)',"expect(page.locator('#udash.open #compShowMuted')).toBeChecked()"]]
];
