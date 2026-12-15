const owner='111111111111', region='us-east-1';
const hub='vpc-hub',spoke='vpc-spoke',isolated='vpc-isolated';
const publicSub='subnet-public',privateSub='subnet-private',appSub='subnet-app',quietSub='subnet-isolated';
const igw='igw-border',nat='nat-private',transit='tgw-transit',backup='tgw-backup';
const tag=Value=>[{Key:'Name',Value}];
const vpc=(VpcId,i)=>({VpcId,OwnerId:owner,CidrBlock:'10.'+i+'.0.0/16',Tags:tag(VpcId)});
const subnet=(SubnetId,VpcId,i,j)=>({SubnetId,VpcId,OwnerId:owner,AvailabilityZone:region+'a',CidrBlock:'10.'+i+'.'+j+'.0/24'});
const local={State:'active',DestinationCidrBlock:'10.0.0.0/8',GatewayId:'local'};
const tgw=(TransitGatewayId,cidr,State='active')=>({State,DestinationCidrBlock:cidr,TransitGatewayId});
const rt=(RouteTableId,VpcId,association,Routes)=>({RouteTableId,VpcId,Associations:[association],Routes:[local,...Routes]});
const pcx=(id,from,to,status)=>({VpcPeeringConnectionId:id,Status:{Code:status},RequesterVpcInfo:{VpcId:from,OwnerId:owner,Region:region},
  AccepterVpcInfo:{VpcId:to,OwnerId:owner,Region:region}});
const input={
  in_vpcs:{Vpcs:[vpc(hub,1),vpc(spoke,2),vpc(isolated,3)]},
  in_subnets:{Subnets:[subnet(publicSub,hub,1,1),subnet(privateSub,hub,1,2),subnet(appSub,spoke,2,1),subnet(quietSub,isolated,3,1)]},
  in_rts:{RouteTables:[
    rt('rtb-hub-main',hub,{Main:true},[{State:'active',DestinationCidrBlock:'0.0.0.0/0',GatewayId:igw},tgw(transit,'10.2.0.0/16')]),
    rt('rtb-hub-private',hub,{SubnetId:privateSub},[{State:'active',DestinationCidrBlock:'0.0.0.0/0',NatGatewayId:nat},
      {State:'active',DestinationCidrBlock:'192.0.2.0/24',NatGatewayId:nat}]),
    rt('rtb-app',spoke,{Main:true},[tgw(transit,'10.1.0.0/16'),tgw(backup,'10.9.0.0/16')]),
    rt('rtb-isolated',isolated,{Main:true},[tgw(transit,'10.0.0.0/8','blackhole')])
  ]},
  in_igws:{InternetGateways:[{InternetGatewayId:igw,Attachments:[{VpcId:hub,State:'available'}]}]},
  in_nats:{NatGateways:[{NatGatewayId:nat,VpcId:hub,SubnetId:privateSub,ConnectivityType:'private',State:'available'}]},
  in_vpces:{VpcEndpoints:[{VpcEndpointId:'vpce-app',VpcId:spoke,VpcEndpointType:'Interface',SubnetIds:[appSub],State:'available',ServiceName:'com.amazonaws.us-east-1.logs'}]},
  in_peer:{VpcPeeringConnections:[pcx('pcx-good',hub,spoke,'active'),pcx('pcx-rejected',hub,isolated,'rejected')]},
  in_tgwatt:{TransitGatewayAttachments:[{TransitGatewayAttachmentId:'tgw-attach-spoke',TransitGatewayId:backup,ResourceId:spoke,
    ResourceType:'vpc',State:'available',ResourceOwnerId:owner},{TransitGatewayAttachmentId:'tgw-attach-gone',TransitGatewayId:backup,
    ResourceType:'vpc',ResourceId:isolated,ResourceOwnerId:owner,State:'deleted'}]},
  in_ec2:{Reservations:[{Instances:[{InstanceId:'i-truth-app',VpcId:spoke,SubnetId:appSub,State:{Name:'running'},Tags:tag('Fixture app')}]}]},
  in_enis:{NetworkInterfaces:[{NetworkInterfaceId:'eni-truth-app',VpcId:spoke,SubnetId:appSub,Attachment:{InstanceId:'i-truth-app'}}]},
  in_vols:{Volumes:[{VolumeId:'vol-truth-app',State:'in-use',Size:8,Attachments:[{InstanceId:'i-truth-app'}]}]}
};
const network={name:'routed and isolated VPCs',project:{_format:'awsmap',layout:'grid',textareas:input},expected:{
  vpcs:[hub,spoke,isolated],subnets:[publicSub,privateSub,appSub,quietSub],
  routes:[[publicSub,igw],[publicSub,transit],[privateSub,nat],[appSub,transit],[appSub,backup]],
  peerings:[['pcx-good',hub,spoke]],attachments:[[hub,transit],[spoke,transit],[spoke,backup]],
  gateways:[[hub,igw],[hub,nat]],internet:[igw]
}};
const sparse={name:'uncollected routes and peerings',project:{_format:'awsmap',textareas:{in_vpcs:input.in_vpcs,in_subnets:input.in_subnets},
  collectionIssues:{in_rts:'ERROR',in_peer:'ERROR',in_tgwatt:'ERROR'}},expected:{
  vpcs:[hub,spoke,isolated],subnets:[publicSub,privateSub,appSub,quietSub],routes:[],peerings:[],attachments:[],gateways:[],internet:[]
}};
const attachmentOnly={name:'available attachment without subnet routes',project:{_format:'awsmap',textareas:{
  in_vpcs:input.in_vpcs,in_subnets:input.in_subnets,in_tgwatt:input.in_tgwatt,
  in_rts:{RouteTables:[]},in_peer:{VpcPeeringConnections:[
    {...pcx('pcx-wrong-owner',hub,spoke,'active'),RequesterVpcInfo:{VpcId:hub,OwnerId:'999999999999'}},
    pcx('pcx-status-unknown',hub,spoke,undefined)]}
}},expected:{...sparse.expected,attachments:[[spoke,backup]],attachmentOnly:[[spoke,backup]]}};
const edgeTypes={name:'IPv6, VPN and peering routes',project:{_format:'awsmap',textareas:{
  in_vpcs:input.in_vpcs,in_subnets:input.in_subnets,in_peer:input.in_peer,
  in_rts:{RouteTables:[
    rt('rtb-extra',hub,{SubnetId:privateSub},[
      {DestinationIpv6CidrBlock:'::/0',EgressOnlyInternetGatewayId:'eigw-out',State:'active'},
      {DestinationCidrBlock:'10.90.0.0/16',GatewayId:'vgw-office',State:'active'},
      {DestinationCidrBlock:'10.2.0.0/16',VpcPeeringConnectionId:'pcx-good',State:'active'},
      {DestinationCidrBlock:'10.3.0.0/16',VpcPeeringConnectionId:'pcx-rejected',State:'active'}]),
    rt('rtb-foreign',isolated,{SubnetId:appSub},[tgw(transit,'10.1.0.0/16')])
  ]}
}},expected:{...sparse.expected,routes:[[privateSub,'eigw-out'],[privateSub,'vgw-office'],[privateSub,'pcx-good']],peerings:network.expected.peerings}};
module.exports={cases:[network,sparse],attachmentOnly,edgeTypes};
