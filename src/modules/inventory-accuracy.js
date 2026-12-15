import {getZoneRecordLabel} from './map-counts.js';
import {resourceOverrideKey,gn,getEcsSubnetIds} from './utils.js';
import {sameResourceScope} from './posture-evidence.js';

function scopedLookup(rows,field) {
  const index=new Map();
  for(const row of rows||[]){
    const id=row[field];
    if(!id)continue;
    if(!index.has(id))index.set(id,[]);
    index.get(id).push(row);
  }
  return (owner,id)=>{
    const matches=(index.get(id)||[]).filter(r=>sameResourceScope(owner,r));
    return matches.length===1?matches[0]:null;
  };
}

function singleVpc(ids){
  const values=new Set(ids.filter(Boolean));
  return values.size===1?[...values][0]:'';
}

export function buildVpcIndex(ctx){
  const subnet=scopedLookup(ctx.subnets,'SubnetId');
  const instance=scopedLookup(ctx.instances,'InstanceId');
  const vpc=scopedLookup(ctx.vpcs,'VpcId');
  function resolve(row){
    if(!row)return '';
    const direct=row.VpcId||row.DBSubnetGroup?.VpcId||row.VpcConfig?.VpcId;
    if(direct)return direct;
    const ids=[row.SubnetId,...getEcsSubnetIds(row),...(row.VpcConfig?.SubnetIds||[]),
      ...(row.CacheNodes||[]).map(n=>n.SubnetId)];
    return singleVpc(ids.filter(Boolean).map(id=>subnet(row,id)?.VpcId));
  }
  function volume(row){
    return singleVpc((row.Attachments||[]).map(a=>resolve(instance(row,a.InstanceId))));
  }
  function name(row,id){
    const match=vpc(row,id);
    return match?gn(match,id):'';
  }
  return {resolve,volume,name};
}

const types = {'S3 Bucket':'S3','EBS Volume':'EBS'};
export const inventorySize = rows => Array.isArray(rows) ? rows.length : 'Unknown';

export function zoneInventory(ctx,zone) {
  const id=zone.Id?.replace(/^\/hostedzone\//,'');
  const loaded=ctx.recsByZone?.[id] ?? ctx.recsByZone?.[zone.Id];
  const total=zone.ResourceRecordSetCount;
  const records=Array.isArray(loaded) ? getZoneRecordLabel(zone,loaded.length) :
    Number.isInteger(total) ? total+' record sets reported' : 'Unknown record count';
  const visibility=zone.Config?.PrivateZone;
  return {records,visibility:visibility===true?'private':visibility===false?'public':'Unknown'};
}

const failed = new WeakMap();
const keyFor = row => resourceOverrideKey(row._raw || row,types[row.type] || row.type,row.id);

export function enrichInventory(rows,classes,assessments,rules) {
  const tiers = new Map(classes.map(c=>[keyFor(c),c.tier]));
  const profiles = new Map(assessments.map(a=>[keyFor(a),a.profile]));
  const byKey = new Map();
  for (const rule of rules) {
    if (!rule.inventoryKey || !['PASS','FAIL'].includes(rule.status)) continue;
    if (!byKey.has(rule.inventoryKey)) byKey.set(rule.inventoryKey,new Map());
    byKey.get(rule.inventoryKey).set(rule.framework+'|'+rule.control,rule);
  }
  for (const row of rows) {
    const key=keyFor(row), profile=profiles.get(key);
    row.classificationTier=tiers.get(key) ?? null;
    row.budrTier=profile?.tier ?? null;
    row.budrStrategy=profile?.strategy ?? null;
    row.rto=profile?.rto ?? null;
    row.rpo=profile?.rpo ?? null;
    const results=[...(byKey.get(key)?.values() || [])];
    const failures=results.filter(r=>r.status==='FAIL');
    failed.set(row,failures);
    row.complianceFail=failures.length;
    row.compliancePass=results.length-failures.length;
  }
}

export function inventoryFindings(row,findings) {
  const failures=failed.get(row) || [];
  return findings.filter(f=>sameResourceScope(row._raw || row,f) &&
    failures.some(r=>r.control===f.control && r.framework===f.framework && r.resource===f.resource));
}
