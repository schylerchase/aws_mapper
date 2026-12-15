import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateTerraform} from '../../src/exports/exports-iac.js';

function input(){
  const name=Value=>[{Key:'Name',Value}];
  return {vpcs:[{VpcId:'vpc-a',CidrBlock:'10.0.0.0/16',Tags:name('a')}],
    subnets:[{VpcId:'vpc-a',SubnetId:'sub-1',CidrBlock:'10.0.1.0/24',MapPublicIpOnLaunch:false,Tags:name('x-y')},
      {VpcId:'vpc-a',SubnetId:'sub-2',CidrBlock:'10.0.2.0/24',Tags:name('x y')}],
    sgs:[{VpcId:'vpc-a',GroupId:'sg-first',GroupName:'example',IpPermissions:[{IpProtocol:'tcp',FromPort:0,ToPort:443,
      Ipv6Ranges:[{CidrIpv6:'2001:db8::/32'}],UserIdGroupPairs:[{GroupId:'sg-second'},{GroupId:'sg-first'}]}]},
      {VpcId:'vpc-a',GroupId:'sg-second',IpPermissionsEgress:[{IpProtocol:'tcp',FromPort:443,ToPort:443,UserIdGroupPairs:[{GroupId:'sg-first'}]}]}],
    nats:[{VpcId:'vpc-a',SubnetId:'sub-2',NatGatewayId:'nat-main',ConnectivityType:'private'}],
    rts:[{VpcId:'vpc-a',RouteTableId:'rtb-main',Routes:[{DestinationCidrBlock:'0.0.0.0/0',NatGatewayId:'nat-main'}],
      Associations:[{SubnetId:'sub-1'}]}],
    ecsServices:[{serviceName:'sit',serviceArn:'arn:aws:ecs:us-east-1:111111111111:service/example/sit',VpcId:'vpc-a',
      desiredCount:0,clusterArn:'arn:aws:ecs:us-east-1:111111111111:cluster/example',taskDefinition:'sample:1'}]};
}
const generate=(ctx,opts={})=>JSON.parse(generateTerraform(ctx,{format:'json',includeVars:false,...opts}).code);

test('collision-safe labels, real references and literal values are preserved in both Terraform syntaxes',()=>{
  const data=input(), out=generate(data);
  assert.deepEqual(Object.keys(out.resource.aws_subnet),['x_y','x_y_2']);
  assert.equal(out.resource.aws_subnet.x_y.map_public_ip_on_launch,false);
  assert.equal(out.resource.aws_ecs_service.sit.desired_count,0);
  assert.equal(out.resource.aws_route_table.rtb_main.route[0].nat_gateway_id,'${aws_nat_gateway.nat_main.id}');
  assert.equal(out.resource.aws_nat_gateway.nat_main.subnet_id,'${aws_subnet.x_y_2.id}');
  const rules=Object.values(out.resource.aws_security_group_rule);
  assert.equal(rules.length,4);
  assert.ok(rules.some(rule=>rule.self===true));
  assert.ok(rules.some(rule=>rule.ipv6_cidr_blocks?.[0]==='2001:db8::/32'));
  assert.ok(rules.some(rule=>rule.source_security_group_id==='${aws_security_group.sg_second.id}'));
  assert.ok(out.import.some(i=>i.id==='sub-1/rtb-main'));
  assert.ok(out.import.some(i=>i.id==='example/sit'));
  data.subnets.reverse();
  assert.deepEqual(generate(data).resource,out.resource);
  const hcl=generateTerraform(data,{mode:'create'}).code;
  assert.ok(hcl.includes('subnet_id = aws_subnet.x_y_2.id'));
  assert.ok(hcl.includes('desired_count = 0'));
});

test('a VPC-scoped design resource keeps existing dependencies literal and excludes unrelated names',()=>{
  const data=input(), fn={FunctionName:'same',FunctionArn:'arn:aws:lambda:us-east-1:111111111111:function:same',
    VpcConfig:{VpcId:'vpc-a',SubnetIds:['sub-1'],SecurityGroupIds:['sg-first']},Role:'example',Runtime:'nodejs20.x',Handler:'index.handler'};
  data.lambdaFns=[fn,{...fn,_designId:'lambda-design-17',FunctionArn:'arn:aws:lambda:::function:same'}];
  const opts={mode:'create',scopeVpcId:'vpc-a',designIds:['lambda-design-17']},out=generate(data,opts);
  assert.deepEqual(Object.keys(out.resource),['aws_lambda_function']);
  assert.equal(Object.keys(out.resource.aws_lambda_function).length,1);
  const resource=Object.values(out.resource.aws_lambda_function)[0];
  assert.deepEqual(resource.vpc_config[0].subnet_ids,['sub-1']);
  assert.deepEqual(resource.vpc_config[0].security_group_ids,['sg-first']);
  assert.match(resource.filename,/^\$\{var\./);
  assert.ok(Object.keys(out.variable).some(k=>k.endsWith('_filename')));
  assert.equal(generate(data,{...opts,designIds:[]}).resource,undefined);
  assert.equal(generate(data,{...opts,scopeVpcId:'vpc-b'}).resource,undefined);
});

test('full inventory retains detached resources, warns on mixed credentials, and never writes real secrets',()=>{
  const data=input();
  data.vpcs[0].OwnerId='111111111111';
  data.volumes=[{VolumeId:'vol-orphan',AvailabilityZone:'us-west-2a',VolumeType:'gp3',Encrypted:false,_accountId:'222222222222'}];
  data.rdsInstances=[{DBInstanceIdentifier:'sensitive',Engine:'postgres',DBInstanceClass:'db.t3.small',MasterUserPassword:'unit-fixture-sentinel'}];
  const result=generateTerraform(data,{mode:'import',format:'json'});
  const out=JSON.parse(result.code);
  assert.equal(out.resource.aws_ebs_volume.vol_orphan.encrypted,false);
  assert.ok(result.warnings.some(w=>w.includes('Multiple AWS scopes')));
  assert.ok(!result.code.includes('unit-fixture-sentinel'));
  assert.equal(out.resource.aws_db_instance.sensitive.manage_master_user_password,true);
});

