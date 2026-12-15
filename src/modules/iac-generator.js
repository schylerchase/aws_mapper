import {buildTerraformInventory} from '../exports/terraform-inventory.js';
import {renderTerraformFiles} from '../exports/terraform-format.js';

// IAC Generator / Terraform, CloudFormation, CDK code generation
// DOM handlers (modal output, download, copy) remain inline in index.html.

import { rlCtx } from './state.js';
import { gn } from './utils.js';
import { sanitizeName } from './export-utils.js';

// === Module State ===
let _iacType = 'terraform'; // 'terraform' | 'cloudformation'
let _iacOutput = '';         // raw generated text
let _tfIdMap = {};           // resource ID -> TF name mapping

// === State Accessors ===
export function getIacType() { return _iacType; }
export function setIacType(v) { _iacType = v; }
export function getIacOutput() { return _iacOutput; }
export function setIacOutput(v) { _iacOutput = v; }
export function getTfIdMap() { return _tfIdMap; }
export function setTfIdMap(v) { _tfIdMap = v; }

// === Pure Logic ===

/**
 * Extract a TF resource name from a resource's Name tag or ID fields.
 */
export function _tfName(resource, prefix) {
  const n = resource.Tags && resource.Tags.find(t => t.Key === 'Name');
  const raw = n ? n.Value : (resource.VpcId || resource.SubnetId || resource.GroupId || resource.InstanceId || prefix || 'res');
  return sanitizeName(raw);
}

export function _hclString(s) {
  return JSON.stringify(String(s == null ? '' : s));
}

export function _hclMapKey(s) {
  const key = String(s == null ? '' : s);
  return key.match(/^[a-zA-Z_][a-zA-Z0-9_]*$/) ? key : _hclString(key);
}

export function _hclComment(s) {
  return String(s == null ? '' : s).replace(/[\r\n]+/g, ' ').trim();
}

/**
 * Build a Terraform reference string for a given resource ID.
 * Returns the mapped TF resource ref if known, otherwise a quoted literal.
 */
export function _tfRef(id, attr) {
  if (_tfIdMap[id]) return _tfIdMap[id] + '.' + attr;
  return _hclString(id);
}

/**
 * Detect circular references among security groups.
 * Returns an array of cycles (each cycle is an array of GroupIds).
 */
export function detectCircularSGs(sgs) {
  const graph = {};
  sgs.forEach(sg => {
    graph[sg.GroupId] = new Set();
    (sg.IpPermissions || []).concat(sg.IpPermissionsEgress || []).forEach(rule => {
      (rule.UserIdGroupPairs || []).forEach(pair => {
        if (pair.GroupId && pair.GroupId !== sg.GroupId) graph[sg.GroupId].add(pair.GroupId);
      });
    });
  });
  const cycles = [];
  const visited = new Set(), inStack = new Set();
  function dfs(node, path) {
    if (inStack.has(node)) {
      const ci = path.indexOf(node);
      if (ci >= 0) cycles.push(path.slice(ci));
      return;
    }
    if (visited.has(node)) return;
    visited.add(node); inStack.add(node); path.push(node);
    (graph[node] || new Set()).forEach(nb => dfs(nb, [...path]));
    inStack.delete(node);
  }
  Object.keys(graph).forEach(n => { if (!visited.has(n)) dfs(n, []); });
  return cycles;
}

// --- HCL tag block writer ---
export function _writeTags(lines, resource) {
  const tags = (resource.Tags || []).filter(t => t.Key !== 'aws:');
  if (!tags.length) return;
  lines.push('');
  lines.push('  tags = {');
  tags.forEach(t => {
    lines.push('    ' + _hclMapKey(t.Key) + ' = ' + _hclString(t.Value || ''));
  });
  lines.push('  }');
}

// --- HCL SG rule writer (inline block) ---
export function _writeSGRule(lines, rule) {
  const fromPort = rule.FromPort != null ? rule.FromPort : 0;
  const toPort = rule.ToPort != null ? rule.ToPort : 0;
  const proto = rule.IpProtocol || '-1';
  lines.push('    protocol    = ' + _hclString(proto));
  lines.push('    from_port   = ' + fromPort);
  lines.push('    to_port     = ' + toPort);
  const cidrs = (rule.IpRanges || []).map(r => r.CidrIp).filter(Boolean);
  const v6cidrs = (rule.Ipv6Ranges || []).map(r => r.CidrIpv6).filter(Boolean);
  const sgRefs = (rule.UserIdGroupPairs || []).map(p => p.GroupId).filter(Boolean);
  if (cidrs.length) lines.push('    cidr_blocks = ' + JSON.stringify(cidrs));
  if (v6cidrs.length) lines.push('    ipv6_cidr_blocks = ' + JSON.stringify(v6cidrs));
  if (sgRefs.length) lines.push('    security_groups = [' + sgRefs.map(s => _tfRef(s, 'id')).join(', ') + ']');
  const desc = (rule.IpRanges || []).find(r => r.Description);
  if (desc) lines.push('    description = ' + _hclString(desc.Description || ''));
}

// --- HCL SG rule writer (flat/standalone) ---
export function _writeSGRuleFlat(lines, rule) {
  const fromPort = rule.FromPort != null ? rule.FromPort : 0;
  const toPort = rule.ToPort != null ? rule.ToPort : 0;
  const proto = rule.IpProtocol || '-1';
  lines.push('  protocol         = ' + _hclString(proto));
  lines.push('  from_port        = ' + fromPort);
  lines.push('  to_port          = ' + toPort);
  const cidrs = (rule.IpRanges || []).map(r => r.CidrIp).filter(Boolean);
  const sgRefs = (rule.UserIdGroupPairs || []).map(p => p.GroupId).filter(Boolean);
  if (cidrs.length) lines.push('  cidr_blocks      = ' + JSON.stringify(cidrs));
  if (sgRefs.length && sgRefs[0]) lines.push('  source_security_group_id = ' + _tfRef(sgRefs[0], 'id'));
}

/**
 * Main Terraform HCL generation engine.
 * Pure function: takes a context object and options, returns generated code + metadata.
 */
export function generateTerraform(ctx,opts={}){
  const inventory=buildTerraformInventory(ctx,opts,detectCircularSGs);
  _tfIdMap=inventory.addresses;
  const result=renderTerraformFiles(inventory,opts);
  _iacOutput=result.code;
  return result;
}

// === CloudFormation Generation ===

/** CFN tag formatter / filters out aws: prefixed tags */
export function _cfnTags(resource) {
  return (resource.Tags || []).filter(t => !t.Key.startsWith('aws:')).map(t => ({ Key: t.Key, Value: t.Value || '' }));
}

/** CFN inline SG rule (single CIDR) */
export function _cfnSGRule(rule) {
  const r = { IpProtocol: rule.IpProtocol || '-1' };
  if (rule.FromPort != null) r.FromPort = rule.FromPort;
  if (rule.ToPort != null) r.ToPort = rule.ToPort;
  const cidrs = (rule.IpRanges || []).map(c => c.CidrIp).filter(Boolean);
  if (cidrs.length) r.CidrIp = cidrs[0]; // CFN inline rule takes single CIDR
  const sgRefs = (rule.UserIdGroupPairs || []).map(p => p.GroupId).filter(Boolean);
  if (sgRefs.length) r.SourceSecurityGroupId = sgRefs[0];
  return r;
}

/** CFN standalone SG rule properties */
export function _cfnSGRuleProps(rule) {
  const r = {};
  if (rule.FromPort != null) r.FromPort = rule.FromPort;
  if (rule.ToPort != null) r.ToPort = rule.ToPort;
  const cidrs = (rule.IpRanges || []).map(c => c.CidrIp).filter(Boolean);
  if (cidrs.length) r.CidrIp = cidrs[0];
  const sgRefs = (rule.UserIdGroupPairs || []).map(p => p.GroupId).filter(Boolean);
  if (sgRefs.length) r.SourceSecurityGroupId = sgRefs[0];
  return r;
}

/**
 * Generate CloudFormation template from AWS resource context.
 * Pure function: returns { code, warnings, stats }.
 */
export function generateCloudFormation(ctx, opts) {
  if (!ctx || !ctx.vpcs) return '# No data loaded';
  const scopeVpc = opts.scopeVpcId || null;
  const vpcs = scopeVpc ? ctx.vpcs.filter(v => v.VpcId === scopeVpc) : ctx.vpcs;
  const vpcIds = new Set(vpcs.map(v => v.VpcId));
  const subnets = (ctx.subnets || []).filter(s => vpcIds.has(s.VpcId));
  const subIds = new Set(subnets.map(s => s.SubnetId));
  const sgs = (ctx.sgs || []).filter(s => vpcIds.has(s.VpcId));
  const igws = (ctx.igws || []).filter(g => (g.Attachments || []).some(a => vpcIds.has(a.VpcId)));
  const nats = (ctx.nats || []).filter(n => vpcIds.has(n.VpcId));
  const instances = (ctx.instances || []).filter(i => subIds.has(i.SubnetId));
  const rts = (ctx.rts || []).filter(r => r.VpcId && vpcIds.has(r.VpcId));
  const rdsInstances = (ctx.rdsInstances || []).filter(r => {
    const sn = r.DBSubnetGroup;
    return sn && (sn.Subnets || []).some(s => subIds.has(s.SubnetIdentifier));
  });
  const albs = (ctx.albs || []).filter(a => (a.AvailabilityZones || []).some(az => subIds.has(az.SubnetId)));

  const warnings = [];
  const totalResources = vpcs.length + subnets.length + sgs.length + igws.length + nats.length + instances.length + rts.length + rdsInstances.length + albs.length;
  if (totalResources > 450) warnings.push('Resource count (' + totalResources + ') approaches CloudFormation 500-resource limit. Consider nested stacks.');

  const template = {
    AWSTemplateFormatVersion: '2010-09-09',
    Description: 'Generated by AWS Mapper on ' + new Date().toISOString().split('T')[0],
    Parameters: {},
    Resources: {},
    Outputs: {}
  };

  // ID to logical name map for Ref
  const cfnIdMap = {};
  function cfnName(resource, prefix) {
    const n = resource.Tags && resource.Tags.find(t => t.Key === 'Name');
    const raw = n ? n.Value : (prefix || 'Res');
    return raw.replace(/[^a-zA-Z0-9]/g, '');
  }
  function cfnRef(id) {
    if (cfnIdMap[id]) return { 'Ref': cfnIdMap[id] };
    return id;
  }

  // Parameters
  template.Parameters.AWSRegion = {
    Type: 'String',
    Default: subnets.length && subnets[0].AvailabilityZone ? subnets[0].AvailabilityZone.replace(/[a-z]$/, '') : 'us-east-1',
    Description: 'AWS Region'
  };

  // VPCs
  vpcs.forEach(vpc => {
    const ln = cfnName(vpc, 'VPC');
    cfnIdMap[vpc.VpcId] = ln;
    template.Resources[ln] = {
      Type: 'AWS::EC2::VPC',
      Properties: {
        CidrBlock: vpc.CidrBlock,
        EnableDnsSupport: vpc.EnableDnsSupport !== false,
        EnableDnsHostnames: vpc.EnableDnsHostnames === true,
        Tags: _cfnTags(vpc)
      }
    };
  });

  // IGWs
  igws.forEach(igw => {
    const ln = cfnName(igw, 'IGW');
    cfnIdMap[igw.InternetGatewayId] = ln;
    template.Resources[ln] = { Type: 'AWS::EC2::InternetGateway', Properties: { Tags: _cfnTags(igw) } };
    const att = (igw.Attachments || [])[0];
    if (att) {
      template.Resources[ln + 'Attach'] = {
        Type: 'AWS::EC2::VPCGatewayAttachment',
        Properties: { InternetGatewayId: { 'Ref': ln }, VpcId: cfnRef(att.VpcId) }
      };
    }
  });

  // Subnets
  subnets.forEach(sub => {
    const ln = cfnName(sub, 'Subnet');
    cfnIdMap[sub.SubnetId] = ln;
    const props = { VpcId: cfnRef(sub.VpcId), CidrBlock: sub.CidrBlock, Tags: _cfnTags(sub) };
    if (sub.AvailabilityZone) props.AvailabilityZone = sub.AvailabilityZone;
    if (sub.MapPublicIpOnLaunch) props.MapPublicIpOnLaunch = true;
    template.Resources[ln] = { Type: 'AWS::EC2::Subnet', Properties: props };
  });

  // Route Tables
  rts.forEach(rt => {
    const ln = cfnName(rt, 'RT');
    cfnIdMap[rt.RouteTableId] = ln;
    template.Resources[ln] = { Type: 'AWS::EC2::RouteTable', Properties: { VpcId: cfnRef(rt.VpcId), Tags: _cfnTags(rt) } };
    (rt.Routes || []).forEach((route, ri) => {
      if (route.GatewayId === 'local') return;
      const routeProps = { RouteTableId: { 'Ref': ln } };
      if (route.DestinationCidrBlock) routeProps.DestinationCidrBlock = route.DestinationCidrBlock;
      if (route.GatewayId && route.GatewayId !== 'local') routeProps.GatewayId = cfnRef(route.GatewayId);
      if (route.NatGatewayId) routeProps.NatGatewayId = cfnRef(route.NatGatewayId);
      if (route.TransitGatewayId) routeProps.TransitGatewayId = cfnRef(route.TransitGatewayId);
      if (route.VpcPeeringConnectionId) routeProps.VpcPeeringConnectionId = cfnRef(route.VpcPeeringConnectionId);
      template.Resources[ln + 'Route' + ri] = { Type: 'AWS::EC2::Route', Properties: routeProps };
    });
    (rt.Associations || []).forEach((assoc, ai) => {
      if (assoc.Main || !assoc.SubnetId) return;
      template.Resources[ln + 'Assoc' + ai] = {
        Type: 'AWS::EC2::SubnetRouteTableAssociation',
        Properties: { SubnetId: cfnRef(assoc.SubnetId), RouteTableId: { 'Ref': ln } }
      };
    });
  });

  // NAT Gateways
  nats.forEach(nat => {
    const ln = cfnName(nat, 'NAT');
    cfnIdMap[nat.NatGatewayId] = ln;
    const props = { SubnetId: cfnRef(nat.SubnetId), ConnectivityType: nat.ConnectivityType || 'public' };
    const eip = (nat.NatGatewayAddresses || [])[0];
    if (eip && eip.AllocationId) props.AllocationId = eip.AllocationId;
    template.Resources[ln] = {
      Type: 'AWS::EC2::NatGateway',
      Properties: props,
      DependsOn: Object.keys(template.Resources).filter(k => k.endsWith('Attach'))
    };
  });

  // Security Groups
  const sgCycles = detectCircularSGs(sgs);
  const cyclicSgIds = new Set();
  sgCycles.forEach(c => c.forEach(id => cyclicSgIds.add(id)));

  sgs.forEach(sg => {
    const ln = cfnName(sg, 'SG');
    cfnIdMap[sg.GroupId] = ln;
    const isCyclic = cyclicSgIds.has(sg.GroupId);
    const props = { GroupDescription: sg.Description || 'Managed by CloudFormation', VpcId: cfnRef(sg.VpcId), Tags: _cfnTags(sg) };
    if (!isCyclic) {
      if (sg.IpPermissions && sg.IpPermissions.length) props.SecurityGroupIngress = sg.IpPermissions.map(_cfnSGRule);
      if (sg.IpPermissionsEgress && sg.IpPermissionsEgress.length) props.SecurityGroupEgress = sg.IpPermissionsEgress.map(_cfnSGRule);
    }
    template.Resources[ln] = { Type: 'AWS::EC2::SecurityGroup', Properties: props };
    // Standalone rules for cyclic
    if (isCyclic) {
      (sg.IpPermissions || []).forEach((rule, ri) => {
        const rProps = Object.assign({ GroupId: { 'Ref': ln }, IpProtocol: rule.IpProtocol || '-1' }, _cfnSGRuleProps(rule));
        template.Resources[ln + 'Ingress' + ri] = { Type: 'AWS::EC2::SecurityGroupIngress', Properties: rProps };
      });
      (sg.IpPermissionsEgress || []).forEach((rule, ri) => {
        const rProps = Object.assign({ GroupId: { 'Ref': ln }, IpProtocol: rule.IpProtocol || '-1' }, _cfnSGRuleProps(rule));
        template.Resources[ln + 'Egress' + ri] = { Type: 'AWS::EC2::SecurityGroupEgress', Properties: rProps };
      });
    }
  });

  // EC2 Instances
  instances.forEach(inst => {
    const ln = cfnName(inst, 'EC2');
    cfnIdMap[inst.InstanceId] = ln;
    const props = {};
    if (inst.ImageId) props.ImageId = inst.ImageId;
    if (inst.InstanceType) props.InstanceType = inst.InstanceType;
    if (inst.SubnetId) props.SubnetId = cfnRef(inst.SubnetId);
    if (inst.KeyName) props.KeyName = inst.KeyName;
    const sgIds = (inst.SecurityGroups || inst.NetworkInterfaces && inst.NetworkInterfaces[0] && inst.NetworkInterfaces[0].Groups || []).map(g => g.GroupId).filter(Boolean);
    if (sgIds.length) props.SecurityGroupIds = sgIds.map(s => cfnRef(s));
    props.Tags = _cfnTags(inst);
    template.Resources[ln] = { Type: 'AWS::EC2::Instance', Properties: props };
  });

  // ALBs
  albs.forEach(alb => {
    const ln = cfnName(alb, 'ALB');
    cfnIdMap[alb.LoadBalancerArn] = ln;
    const props = { Type: alb.Type || 'application', Scheme: alb.Scheme || 'internet-facing' };
    if (alb.LoadBalancerName) props.Name = alb.LoadBalancerName;
    const albSubs = (alb.AvailabilityZones || []).map(az => az.SubnetId).filter(Boolean);
    if (albSubs.length) props.Subnets = albSubs.map(s => cfnRef(s));
    const albSgs = (alb.SecurityGroups || []);
    if (albSgs.length) props.SecurityGroups = albSgs.map(s => cfnRef(s));
    template.Resources[ln] = { Type: 'AWS::ElasticLoadBalancingV2::LoadBalancer', Properties: props };
  });

  // RDS
  rdsInstances.forEach(rds => {
    const ln = cfnName({ Tags: [{ Key: 'Name', Value: rds.DBInstanceIdentifier }] }, 'RDS');
    cfnIdMap[rds.DBInstanceIdentifier] = ln;
    const props = { DBInstanceIdentifier: rds.DBInstanceIdentifier };
    if (rds.Engine) props.Engine = rds.Engine;
    if (rds.EngineVersion) props.EngineVersion = rds.EngineVersion;
    if (rds.DBInstanceClass) props.DBInstanceClass = rds.DBInstanceClass;
    if (rds.AllocatedStorage) props.AllocatedStorage = String(rds.AllocatedStorage);
    if (rds.MultiAZ) props.MultiAZ = true;
    props.MasterUsername = 'admin';
    props.MasterUserPassword = 'CHANGE_ME';
    template.Resources[ln] = { Type: 'AWS::RDS::DBInstance', Properties: props };
  });

  // Outputs
  vpcs.forEach(vpc => {
    const ln = cfnIdMap[vpc.VpcId];
    if (ln) {
      template.Outputs[ln + 'Id'] = { Value: { 'Ref': ln }, Description: 'VPC ID for ' + ln };
    }
  });

  // Serialize
  const format = opts.format || 'yaml';
  let code;
  if (format === 'json') {
    code = JSON.stringify(template, null, 2);
  } else {
    code = _serializeCfnYaml(template);
  }

  if (sgCycles.length) warnings.push(sgCycles.length + ' circular SG reference(s) detected. Rules split into standalone resources.');

  _iacOutput = code;
  return { code: code, warnings: warnings, stats: { resources: Object.keys(template.Resources).length } };
}

// === Checkov CFN Generator ===

/** Generate unique logical ID for Checkov template */
export function _ckId(name, prefix, seen) {
  let base = (name || prefix || 'Res').replace(/[^a-zA-Z0-9]/g, '');
  if (!base || /^\d/.test(base)) base = (prefix || 'R') + base;
  let id = base, i = 2;
  while (seen.has(id)) { id = base + i; i++; }
  seen.add(id);
  return id;
}

export function _ckVpcs(vpcs, res, seen) {
  vpcs.forEach(function(v) {
    const id = _ckId(gn(v, v.VpcId), 'VPC', seen);
    res[id] = { Type: 'AWS::EC2::VPC', Properties: {
      CidrBlock: v.CidrBlock || '10.0.0.0/16',
      EnableDnsSupport: v.EnableDnsSupport !== false,
      EnableDnsHostnames: v.EnableDnsHostnames === true,
      Tags: _cfnTags(v)
    }};
  });
}

export function _ckSubnets(subnets, res, seen) {
  subnets.forEach(function(s) {
    const id = _ckId(gn(s, s.SubnetId), 'Subnet', seen);
    res[id] = { Type: 'AWS::EC2::Subnet', Properties: {
      VpcId: s.VpcId, CidrBlock: s.CidrBlock,
      AvailabilityZone: s.AvailabilityZone || '',
      MapPublicIpOnLaunch: s.MapPublicIpOnLaunch === true,
      Tags: _cfnTags(s)
    }};
  });
}

export function _ckExpandRules(perms) {
  const rules = [];
  (perms || []).forEach(function(p) {
    const base = { IpProtocol: p.IpProtocol || '-1' };
    if (p.FromPort != null) base.FromPort = p.FromPort;
    if (p.ToPort != null) base.ToPort = p.ToPort;
    (p.IpRanges || []).forEach(function(r) { rules.push(Object.assign({}, base, { CidrIp: r.CidrIp })); });
    (p.Ipv6Ranges || []).forEach(function(r) { rules.push(Object.assign({}, base, { CidrIpv6: r.CidrIpv6 })); });
    (p.UserIdGroupPairs || []).forEach(function(pair) { rules.push(Object.assign({}, base, { SourceSecurityGroupId: pair.GroupId })); });
    if (!(p.IpRanges || []).length && !(p.Ipv6Ranges || []).length && !(p.UserIdGroupPairs || []).length) rules.push(base);
  });
  return rules;
}

export function _ckSgs(sgs, res, seen) {
  sgs.forEach(function(sg) {
    const id = _ckId(sg.GroupName || sg.GroupId, 'SG', seen);
    res[id] = { Type: 'AWS::EC2::SecurityGroup', Properties: {
      GroupDescription: sg.Description || sg.GroupName || '',
      VpcId: sg.VpcId,
      SecurityGroupIngress: _ckExpandRules(sg.IpPermissions),
      SecurityGroupEgress: _ckExpandRules(sg.IpPermissionsEgress),
      Tags: _cfnTags(sg)
    }};
  });
}

export function _ckNacls(nacls, res, seen) {
  nacls.forEach(function(nacl) {
    const nId = _ckId(gn(nacl, nacl.NetworkAclId), 'NACL', seen);
    res[nId] = { Type: 'AWS::EC2::NetworkAcl', Properties: { VpcId: nacl.VpcId, Tags: _cfnTags(nacl) } };
    (nacl.Entries || []).forEach(function(e) {
      const eId = _ckId(nId + 'Rule' + e.RuleNumber + (e.Egress ? 'E' : 'I'), 'NACLEntry', seen);
      const props = { NetworkAclId: nacl.NetworkAclId, RuleNumber: e.RuleNumber,
        Protocol: String(e.Protocol), RuleAction: e.RuleAction, Egress: e.Egress === true };
      if (e.CidrBlock) props.CidrBlock = e.CidrBlock;
      if (e.Ipv6CidrBlock) props.Ipv6CidrBlock = e.Ipv6CidrBlock;
      if (e.PortRange) props.PortRange = { From: e.PortRange.From, To: e.PortRange.To };
      res[eId] = { Type: 'AWS::EC2::NetworkAclEntry', Properties: props };
    });
  });
}

export function _ckRts(rts, res, seen) {
  rts.forEach(function(rt) {
    const rtId = _ckId(gn(rt, rt.RouteTableId), 'RT', seen);
    res[rtId] = { Type: 'AWS::EC2::RouteTable', Properties: { VpcId: rt.VpcId, Tags: _cfnTags(rt) } };
    (rt.Routes || []).forEach(function(r) {
      if (r.GatewayId === 'local') return;
      const rId = _ckId(rtId + (r.DestinationCidrBlock || '').replace(/[^a-zA-Z0-9]/g, ''), 'Route', seen);
      const props = { RouteTableId: rt.RouteTableId };
      if (r.DestinationCidrBlock) props.DestinationCidrBlock = r.DestinationCidrBlock;
      if (r.GatewayId) props.GatewayId = r.GatewayId;
      if (r.NatGatewayId) props.NatGatewayId = r.NatGatewayId;
      if (r.TransitGatewayId) props.TransitGatewayId = r.TransitGatewayId;
      if (r.VpcPeeringConnectionId) props.VpcPeeringConnectionId = r.VpcPeeringConnectionId;
      if (r.VpcEndpointId) props.VpcEndpointId = r.VpcEndpointId;
      res[rId] = { Type: 'AWS::EC2::Route', Properties: props };
    });
  });
}

export function _ckEc2(instances, ctx, res, seen) {
  instances.forEach(function(inst) {
    const id = _ckId(gn(inst, inst.InstanceId), 'EC2', seen);
    const props = { InstanceType: inst.InstanceType || 't3.micro', SubnetId: inst.SubnetId || '',
      SecurityGroupIds: (inst.SecurityGroups || []).map(function(s) { return s.GroupId; }),
      ImageId: inst.ImageId || '', Tags: _cfnTags(inst) };
    // IMDSv2 / Checkov CKV_AWS_79
    const mo = inst.MetadataOptions || {};
    props.MetadataOptions = { HttpTokens: mo.HttpTokens || 'optional', HttpEndpoint: mo.HttpEndpoint || 'enabled' };
    // IAM profile
    if (inst.IamInstanceProfile) props.IamInstanceProfile = inst.IamInstanceProfile.Arn || '';
    // EBS encryption
    if (inst.BlockDeviceMappings && inst.BlockDeviceMappings.length) {
      props.BlockDeviceMappings = inst.BlockDeviceMappings.map(function(b) {
        const r = { DeviceName: b.DeviceName || '/dev/xvda' };
        if (b.Ebs) r.Ebs = { Encrypted: b.Ebs.Encrypted === true, VolumeSize: b.Ebs.VolumeSize || 8, VolumeType: b.Ebs.VolumeType || 'gp3' };
        return r;
      });
    }
    res[id] = { Type: 'AWS::EC2::Instance', Properties: props };
  });
}

export function _ckRds(rdsInstances, res, seen) {
  rdsInstances.forEach(function(db) {
    const id = _ckId(db.DBInstanceIdentifier, 'RDS', seen);
    res[id] = { Type: 'AWS::RDS::DBInstance', Properties: {
      DBInstanceIdentifier: db.DBInstanceIdentifier,
      Engine: db.Engine || '', EngineVersion: db.EngineVersion || '',
      DBInstanceClass: db.DBInstanceClass || 'db.t3.micro',
      StorageEncrypted: db.StorageEncrypted === true,
      PubliclyAccessible: db.PubliclyAccessible === true,
      MultiAZ: db.MultiAZ === true,
      BackupRetentionPeriod: db.BackupRetentionPeriod || 0,
      StorageType: db.StorageType || 'gp2',
      AllocatedStorage: db.AllocatedStorage || 20,
      MasterUsername: 'admin'
    }};
  });
}

export function _ckS3(buckets, res, seen) {
  buckets.forEach(function(bk) {
    const id = _ckId(bk.Name, 'S3', seen);
    const props = { BucketName: bk.Name };
    // Omit encryption/versioning / Checkov flags their absence, which is correct
    if (bk.BucketEncryption) props.BucketEncryption = bk.BucketEncryption;
    if (bk.VersioningConfiguration) props.VersioningConfiguration = bk.VersioningConfiguration;
    res[id] = { Type: 'AWS::S3::Bucket', Properties: props };
  });
}

export function _ckAlbs(albs, res, seen) {
  albs.forEach(function(alb) {
    const id = _ckId(alb.LoadBalancerName || alb.LoadBalancerArn, 'ALB', seen);
    const props = { Type: alb.Type || 'application', Scheme: alb.Scheme || 'internet-facing' };
    if (alb.SecurityGroups) props.SecurityGroups = alb.SecurityGroups;
    if (alb.Subnets) props.Subnets = alb.Subnets;
    else if (alb.AvailabilityZones) props.Subnets = alb.AvailabilityZones.map(function(az) { return az.SubnetId; }).filter(Boolean);
    res[id] = { Type: 'AWS::ElasticLoadBalancingV2::LoadBalancer', Properties: props };
  });
}

export function _ckLambda(fns, res, seen) {
  fns.forEach(function(fn) {
    const id = _ckId(fn.FunctionName, 'Lambda', seen);
    const props = { FunctionName: fn.FunctionName, Runtime: fn.Runtime || '', Handler: fn.Handler || 'index.handler',
      MemorySize: fn.MemorySize || 128, Timeout: fn.Timeout || 3,
      Role: fn.Role || 'arn:aws:iam::111222333444:role/LambdaRole',
      Code: { ZipFile: 'exports.handler=async()=>({})' } };
    if (fn.VpcConfig && fn.VpcConfig.SubnetIds && fn.VpcConfig.SubnetIds.length) {
      props.VpcConfig = { SubnetIds: fn.VpcConfig.SubnetIds, SecurityGroupIds: fn.VpcConfig.SecurityGroupIds || [] };
    }
    res[id] = { Type: 'AWS::Lambda::Function', Properties: props };
  });
}

export function _ckIamRoles(roles, res, seen) {
  roles.forEach(function(role) {
    const id = _ckId(role.RoleName, 'Role', seen);
    const props = { RoleName: role.RoleName,
      AssumeRolePolicyDocument: role.AssumeRolePolicyDocument || { Version: '2012-10-17', Statement: [] } };
    const managed = (role.AttachedManagedPolicies || []).map(function(p) { return p.PolicyArn; }).filter(Boolean);
    if (managed.length) props.ManagedPolicyArns = managed;
    if (role.RolePolicyList && role.RolePolicyList.length) {
      props.Policies = role.RolePolicyList.map(function(p) {
        return { PolicyName: p.PolicyName, PolicyDocument: p.PolicyDocument || {} };
      });
    }
    res[id] = { Type: 'AWS::IAM::Role', Properties: props };
  });
}

export function _ckIamUsers(users, res, seen) {
  users.forEach(function(user) {
    const id = _ckId(user.UserName, 'User', seen);
    const props = { UserName: user.UserName };
    const managed = (user.AttachedManagedPolicies || []).map(function(p) { return p.PolicyArn; }).filter(Boolean);
    if (managed.length) props.ManagedPolicyArns = managed;
    if (user.UserPolicyList && user.UserPolicyList.length) {
      props.Policies = user.UserPolicyList.map(function(p) {
        return { PolicyName: p.PolicyName, PolicyDocument: p.PolicyDocument || {} };
      });
    }
    res[id] = { Type: 'AWS::IAM::User', Properties: props };
  });
}

export function _ckElastiCache(clusters, res, seen) {
  clusters.forEach(function(c) {
    const id = _ckId(c.CacheClusterId, 'Cache', seen);
    res[id] = { Type: 'AWS::ElastiCache::CacheCluster', Properties: {
      Engine: c.Engine || 'redis', CacheNodeType: c.CacheNodeType || 'cache.t3.micro',
      NumCacheNodes: c.NumCacheNodes || 1,
      AtRestEncryptionEnabled: c.AtRestEncryptionEnabled === true,
      TransitEncryptionEnabled: c.TransitEncryptionEnabled === true
    }};
  });
}

export function _ckRedshift(clusters, res, seen) {
  clusters.forEach(function(c) {
    const id = _ckId(c.ClusterIdentifier, 'Redshift', seen);
    res[id] = { Type: 'AWS::Redshift::Cluster', Properties: {
      ClusterIdentifier: c.ClusterIdentifier,
      NodeType: c.NodeType || 'dc2.large', NumberOfNodes: c.NumberOfNodes || 1,
      Encrypted: c.Encrypted === true, PubliclyAccessible: c.PubliclyAccessible === true,
      MasterUsername: 'admin', MasterUserPassword: 'placeholder',
      DBName: c.DBName || 'dev'
    }};
  });
}

/**
 * Generate a security-property-rich CloudFormation template for Checkov scanning.
 * Pure function: returns JSON string or null.
 */
export function generateCheckovCfn(ctx, iamData) {
  if (!ctx || !ctx.vpcs) return null;
  const template = { AWSTemplateFormatVersion: '2010-09-09',
    Description: 'Generated by AWS Mapper for Checkov scanning on ' + new Date().toISOString().split('T')[0],
    Resources: {} };
  const res = template.Resources, seen = new Set();
  _ckVpcs(ctx.vpcs || [], res, seen);
  _ckSubnets(ctx.subnets || [], res, seen);
  _ckSgs(ctx.sgs || [], res, seen);
  _ckNacls(ctx.nacls || [], res, seen);
  _ckRts(ctx.rts || [], res, seen);
  _ckEc2(ctx.instances || [], ctx, res, seen);
  _ckRds(ctx.rdsInstances || [], res, seen);
  _ckS3(ctx.s3bk || [], res, seen);
  _ckAlbs(ctx.albs || [], res, seen);
  _ckLambda(ctx.lambdaFns || [], res, seen);
  _ckElastiCache(ctx.ecacheClusters || [], res, seen);
  _ckRedshift(ctx.redshiftClusters || [], res, seen);
  if (iamData) {
    _ckIamRoles(iamData.roles || [], res, seen);
    _ckIamUsers(iamData.users || [], res, seen);
  }
  return JSON.stringify(template, null, 2);
}

// === Simple YAML serializer for CFN ===

export function _serializeCfnYaml(obj, indent) {
  indent = indent || 0;
  const pad = '  '.repeat(indent);
  const lines = [];
  if (obj === null || obj === undefined) return 'null';
  if (typeof obj === 'boolean') return obj ? 'true' : 'false';
  if (typeof obj === 'number') return String(obj);
  if (typeof obj === 'string') {
    if (obj.includes('\n')) return '|\n' + obj.split('\n').map(l => pad + '  ' + l).join('\n');
    if (obj.match(/[:{}\[\],&*?|>!%@`#'"]/)||obj===''||obj==='true'||obj==='false'||!isNaN(obj)) return "'" + obj.replace(/'/g, "''") + "'";
    return obj;
  }
  if (Array.isArray(obj)) {
    if (obj.length === 0) return '[]';
    // Check if array of simple values
    if (obj.every(v => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) {
      return '[' + obj.map(v => {
        if (typeof v === 'string') return "'" + v.replace(/'/g, "''") + "'";
        return String(v);
      }).join(', ') + ']';
    }
    obj.forEach(item => {
      if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
        const keys = Object.keys(item);
        if (keys.length) {
          lines.push(pad + '- ' + keys[0] + ': ' + _serializeCfnYaml(item[keys[0]], indent + 2));
          keys.slice(1).forEach(k => {
            lines.push(pad + '  ' + k + ': ' + _serializeCfnYaml(item[k], indent + 2));
          });
        } else {
          lines.push(pad + '- {}');
        }
      } else {
        lines.push(pad + '- ' + _serializeCfnYaml(item, indent + 1));
      }
    });
    return '\n' + lines.join('\n');
  }
  if (typeof obj === 'object') {
    // Handle CFN intrinsic functions
    const keys = Object.keys(obj);
    if (keys.length === 1 && keys[0] === 'Ref') return '!Ref ' + obj.Ref;
    if (keys.length === 1 && keys[0] === 'Fn::GetAtt') return '!GetAtt ' + obj['Fn::GetAtt'].join('.');
    if (keys.length === 1 && keys[0] === 'Fn::Sub') return '!Sub ' + _serializeCfnYaml(obj['Fn::Sub'], indent);

    if (keys.length === 0) return '{}';
    keys.forEach(k => {
      const val = obj[k];
      if (val === null || val === undefined) return;
      if (typeof val === 'object' && !Array.isArray(val) && Object.keys(val).length > 0) {
        // Check for intrinsic
        const vkeys = Object.keys(val);
        if (vkeys.length === 1 && vkeys[0] === 'Ref') {
          lines.push(pad + k + ': !Ref ' + val.Ref);
        } else if (vkeys.length === 1 && vkeys[0] === 'Fn::GetAtt') {
          lines.push(pad + k + ': !GetAtt ' + val['Fn::GetAtt'].join('.'));
        } else {
          lines.push(pad + k + ':');
          lines.push(_serializeCfnYaml(val, indent + 1));
        }
      } else if (Array.isArray(val)) {
        const ser = _serializeCfnYaml(val, indent + 1);
        if (ser.startsWith('\n')) {
          lines.push(pad + k + ':' + ser);
        } else {
          lines.push(pad + k + ': ' + ser);
        }
      } else {
        lines.push(pad + k + ': ' + _serializeCfnYaml(val, indent + 1));
      }
    });
    return lines.join('\n');
  }
  return String(obj);
}

// === Syntax Highlighting ===

/**
 * Basic HCL syntax highlighter.
 * Produces markup strings with span tags for color-coding.
 */
export function highlightHCL(code) {
  // Escape HTML first
  code = code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // Process line-by-line to avoid cross-match issues
  return code.split('\n').map(line => {
    // Comments take precedence
    if (line.match(/^\s*#/)) return '<span class="hcl-cmt">' + line + '</span>';
    // Strings: replace "..." with colored spans
    line = line.replace(/"([^"]*)"/g, function(_, s) { return '"<span class="hcl-str">' + s + '</span>"'; });
    // Keywords
    line = line.replace(/\b(resource|variable|data|module|provider|output|terraform|required_providers|import|locals|dynamic)\b/g, '<span class="hcl-kw">$1</span>');
    // Types
    line = line.replace(/\b(string|number|bool|list|map|set|object|any)\b/g, '<span class="hcl-type">$1</span>');
    // Numbers (standalone, not inside strings)
    line = line.replace(/= (\d+)$/g, '= <span class="hcl-num">$1</span>');
    // Booleans
    line = line.replace(/\b(true|false|null)\b/g, '<span class="hcl-num">$1</span>');
    // Resource refs
    line = line.replace(/(aws_[a-z_]+\.[a-z_0-9]+\.[a-z_]+)/g, '<span class="hcl-ref">$1</span>');
    return line;
  }).join('\n');
}

/**
 * Basic YAML/CloudFormation syntax highlighter.
 * Produces markup strings with span tags for color-coding.
 */
export function highlightYAML(code) {
  code = code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return code.split('\n').map(line => {
    if (line.match(/^\s*#/)) return '<span class="hcl-cmt">' + line + '</span>';
    line = line.replace(/(!Ref|!GetAtt|!Sub|!Select|!Join|!If)\b/g, '<span class="hcl-kw">$1</span>');
    line = line.replace(/(AWS::[A-Za-z0-9:]+)/g, '<span class="hcl-type">$1</span>');
    line = line.replace(/'([^']*)'/g, "'<span class=\"hcl-str\">$1</span>'");
    line = line.replace(/\b(true|false|null)\b/g, '<span class="hcl-num">$1</span>');
    return line;
  }).join('\n');
}

// Window bridge removed / all exports are on window via AppModules spread in main.js
