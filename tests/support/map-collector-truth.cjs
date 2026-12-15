const fs=require('node:fs/promises');
const path=require('node:path');
const {cases}=require('./map-topology-truth.cjs');
const primary=cases[0],foreign='222222222222';
const names={in_vpcs:'vpcs',in_subnets:'subnets',in_rts:'route-tables',in_igws:'internet-gateways',in_nats:'nat-gateways',
  in_vpces:'vpc-endpoints',in_peer:'vpc-peering',in_tgwatt:'tgw-attachments',in_ec2:'ec2-instances',in_enis:'network-interfaces',in_vols:'volumes'};

const stale={
  in_vpcs:{Vpcs:['a','b'].map((n,i)=>({VpcId:'vpc-stale-'+n,OwnerId:foreign,CidrBlock:'10.'+(51+i)+'.0.0/16'}))},
  in_subnets:{Subnets:['a','b'].map((n,i)=>({VpcId:'vpc-stale-'+n,SubnetId:'subnet-stale-'+n,OwnerId:foreign,
    CidrBlock:'10.'+(51+i)+'.1.0/24',AvailabilityZone:'us-west-2a'}))},
  in_rts:{RouteTables:[{RouteTableId:'rtb-stale',VpcId:'vpc-stale-a',Associations:[{Main:true}],
    Routes:[{DestinationCidrBlock:'0.0.0.0/0',State:'active',TransitGatewayId:'tgw-transit'}]}]},
  in_peer:{VpcPeeringConnections:[{VpcPeeringConnectionId:'pcx-stale',Status:{Code:'active'},
    RequesterVpcInfo:{VpcId:'vpc-stale-a',OwnerId:foreign},AccepterVpcInfo:{VpcId:'vpc-stale-b',OwnerId:foreign}}]},
  in_tgwatt:{TransitGatewayAttachments:[{TransitGatewayId:'tgw-backup',ResourceId:'vpc-stale-b',ResourceType:'vpc',State:'available',ResourceOwnerId:foreign}]}
};

async function writeScope(dir,inputs,failed){
  await fs.mkdir(dir,{recursive:true});
  const log=[];
  for(const [key,payload] of Object.entries(inputs)){
    const file=names[key]+'.json',count=Object.values(payload)[0].length;
    log.push(failed.includes(key)?{file,status:'ERROR',detail:'Synthetic collection failure'}:{file,count,status:count?'OK':'EMPTY'});
    await fs.writeFile(path.join(dir,file),JSON.stringify(payload));
  }
  await fs.writeFile(path.join(dir,'_export-log.json'),JSON.stringify(log));
}

const fixture={...primary,name:'separate successful and failed scopes',expected:{
  ...primary.expected,vpcs:[...primary.expected.vpcs,'vpc-stale-a','vpc-stale-b'],
  subnets:[...primary.expected.subnets,'subnet-stale-a','subnet-stale-b']
}};

async function writeMapCollectorFixture(root){
  await writeScope(path.join(root,'111111111111','us-east-1'),primary.project.textareas,[]);
  await writeScope(path.join(root,foreign,'us-west-2'),stale,['in_rts','in_peer','in_tgwatt']);
}
module.exports={writeMapCollectorFixture,fixture};
