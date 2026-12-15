import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {generateDemo,generateDemoContexts} from '../../src/modules/demo-data.js';
import {demoContract} from './demo-field-contract.mjs';

const contexts=generateDemoContexts(), full=generateDemo(contexts);
function values(records,path){
  if(!path||path==='$')return records;
  return path.split('.').reduce((items,key)=>items.flatMap(item=>{
    const next=item?.[key];
    return next==null?[]:Array.isArray(next)?next:[next];
  }),records);
}
function keySet(records,key){return new Set(records.map(r=>r[key]))}
function has(set,id,group){assert.ok(set.has(id),group+' missing '+id)}

test('every accepted sidebar collection is generated in each account with nonempty AWS response data',()=>{
  const app=readFileSync(new URL('../../src/app-core.js',import.meta.url),'utf8');
  const section=app.slice(app.indexOf('const inputSections=['),app.indexOf('// Account detection'));
  const fields=[...section.matchAll(/id:'in_(\w+)'/g)].map(m=>m[1]).sort();
  assert.deepEqual(Object.keys(demoContract).sort(),fields);
  assert.deepEqual(Object.keys(full).sort(),fields);
  for(const ctx of contexts){
    assert.deepEqual(Object.keys(ctx.textareas).sort(),fields.map(k=>'in_'+k));
    for(const [key,schema] of Object.entries(demoContract)){
      const path=schema.split(':')[0];
      assert.ok(values([ctx.textareas['in_'+key]],path).length,ctx.accountId+' '+key+' has no records');
    }
  }
});

test('generated records exercise every documented mapper field path with known values',()=>{
  const missing=[];
  for(const [key,schema] of Object.entries(demoContract)){
    const [group,paths]=schema.split(':');
    const records=values([full[key]],group);
    for(const path of paths.split(' ')){
      if(!values(records,path).some(v=>v!==''&&v!=null))missing.push(key+'.'+path);
    }
  }
  assert.deepEqual(missing,[]);
  assert.deepEqual(generateDemo(),full,'repeat generation must preserve fixture values and IDs');
});

for(const ctx of contexts){
  const get=(key,path)=>values([ctx.textareas['in_'+key]],path);
  const vpcs=get('vpcs','Vpcs'),subs=get('subnets','Subnets'),subById=new Map(subs.map(s=>[s.SubnetId,s]));
  const instances=get('ec2','Reservations.Instances'),volumes=get('vols','Volumes'),enis=get('enis','NetworkInterfaces');
  const instanceIds=keySet(instances,'InstanceId'),volIds=keySet(volumes,'VolumeId'),sgIds=keySet(get('sgs','SecurityGroups'),'GroupId');

  test(ctx.folderRegion+' network, compute, storage and gateway records resolve to their owners',()=>{
    const vpcIds=keySet(vpcs,'VpcId');
    for(const v of vpcs)assert.equal(v.OwnerId,ctx.accountId);
    assert.equal(new Set(subs.map(s=>s.CidrBlock)).size,subs.length);
    for(const s of subs){
      has(vpcIds,s.VpcId,'subnet VPC');assert.equal(s.OwnerId,ctx.accountId);
      assert.ok(s.AvailabilityZone.startsWith(ctx.folderRegion));
    }
    for(const i of instances){
      has(vpcIds,i.VpcId,'instance VPC');
      const sub=subById.get(i.SubnetId);assert.equal(sub.VpcId,i.VpcId);
      assert.equal(i.PrivateIpAddress.split('.').slice(0,3).join('.'),sub.CidrBlock.split('.').slice(0,3).join('.'));
      i.BlockDeviceMappings.forEach(b=>has(volIds,b.Ebs.VolumeId,'instance block device'));
    }
    for(const eni of enis){
      assert.equal(subById.get(eni.SubnetId).VpcId,eni.VpcId);has(instanceIds,eni.Attachment.InstanceId,'ENI instance');
      eni.Groups.forEach(g=>has(sgIds,g.GroupId,'ENI group'));
    }
    for(const v of volumes)for(const a of v.Attachments)has(instanceIds,a.InstanceId,'volume attachment');
    for(const s of get('snaps','Snapshots'))has(volIds,s.VolumeId,'snapshot volume');
    for(const n of get('nats','NatGateways'))assert.equal(subById.get(n.SubnetId).VpcId,n.VpcId);
  });

  test(ctx.folderRegion+' routes, listeners, service endpoints, audits and IAM profiles refer to generated records',()=>{
    const endpoints=get('vpces','VpcEndpoints'),epIds=keySet(endpoints,'VpcEndpointId');
    const igwIds=keySet(get('igws','InternetGateways'),'InternetGatewayId'),natIds=keySet(get('nats','NatGateways'),'NatGatewayId');
    const tgwIds=keySet(get('tgwatt','TransitGatewayAttachments'),'TransitGatewayId');
    for(const rt of get('rts','RouteTables'))for(const r of rt.Routes){
      if(r.GatewayId && r.GatewayId!=='local')has(r.GatewayId.startsWith('vpce-')?epIds:igwIds,r.GatewayId,'gateway route');
      if(r.NatGatewayId)has(natIds,r.NatGatewayId,'NAT route');if(r.TransitGatewayId)has(tgwIds,r.TransitGatewayId,'TGW route');
    }
    const tgs=get('tgs','TargetGroups'),tgIds=keySet(tgs,'TargetGroupArn'),ips=keySet(instances,'PrivateIpAddress');
    for(const lb of get('albs','LoadBalancers'))for(const l of lb.Listeners)has(tgIds,l.DefaultActions[0].TargetGroupArn,'listener target group');
    for(const g of tgs)for(const t of g.Targets)has(g.TargetType==='ip'?ips:instanceIds,t.Id,'target');
    const key=get('kmskeys','Keys')[0],log=get('loggroups','logGroups')[0];
    const bucketNames=keySet(get('s3','Buckets'),'Name');
    for(const tr of get('cloudtrail','trailList')){
      assert.equal(tr.KmsKeyId,key.Arn);assert.equal(tr.CloudWatchLogsLogGroupArn,log.arn);has(bucketNames,tr.S3BucketName,'CloudTrail bucket');
    }
    const roles=get('iam','RoleDetailList'),arns=keySet(roles,'Arn');
    for(const fn of get('lambda','Functions')){has(arns,fn.Role,'function role');assert.equal(fn.KMSKeyArn,key.Arn);}
    for(const service of get('ecs','services'))has(arns,service.taskRoleArn,'task role');
    for(const recorder of get('configrecorders','ConfigurationRecorders'))has(arns,recorder.roleARN,'recorder role');
    for(const v of vpcs)assert.ok(get('flowlogs','FlowLogs').some(f=>f.ResourceId===v.VpcId&&f.AccountId===ctx.accountId));
    for(const api of get('apigw','items'))for(const id of api.endpointConfiguration.vpcEndpointIds||[])has(epIds,id,'private API endpoint');
  });
}

test('cross-scope peerings and private DNS associations retain actual VPC owners and regions',()=>{
  const owners=new Map(contexts.flatMap(c=>c.textareas.in_vpcs.Vpcs.map(v=>[v.VpcId,c])));
  for(const p of full.peer.VpcPeeringConnections){
    for(const endpoint of [p.RequesterVpcInfo,p.AccepterVpcInfo]){
      const c=owners.get(endpoint.VpcId);
      assert.equal(endpoint.OwnerId,c.accountId);assert.equal(endpoint.Region,c.folderRegion);
    }
  }
  const zones=keySet(full.r53.HostedZones.map(z=>({key:z.Id.replace('/hostedzone/','')})),'key');
  for(const z of full.r53.HostedZones)for(const v of z.VPCs||[])assert.equal(v.VPCRegion,owners.get(v.VPCId).folderRegion);
  for(const r of full.r53records.ResourceRecordSets)has(zones,r.HostedZoneId,'record zone');
  for(const list of [full.tgs.TargetGroups.map(g=>g.TargetGroupArn),full.s3.Buckets.map(b=>b.Name),
    full.cf.DistributionList.Items.map(d=>d.Id),full.peer.VpcPeeringConnections.map(p=>p.VpcPeeringConnectionId),
    full.iam.RoleDetailList.map(r=>r.Arn),full.iam.UserDetailList.map(r=>r.Arn)])assert.equal(new Set(list).size,list.length);
});

