import {parseIAMData, runIAMChecks, _safePolicyParse} from './iam-engine.js';

const roleControls = [1,2,3,4,5,6,7,8];
const userControls = [1,2,3,4,7,9,10,11,12];
const policyControls = new Set([1,2,4,8]);
const charSettings = ['RequireUppercaseCharacters','RequireLowercaseCharacters','RequireNumbers','RequireSymbols'];
const hasOwn = (obj,key) => Object.prototype.hasOwnProperty.call(obj,key);

function validList(list) {
  return Array.isArray(list) && list.every(item => item && typeof item === 'object' && !Array.isArray(item));
}

function mergePages(raw) {
  if (!Array.isArray(raw)) return raw;
  if (!raw.length || !raw.every(page=>page && typeof page === 'object')) return null;
  const merged = {};
  for (const key of ['RoleDetailList','Roles','UserDetailList','Policies']) {
    if (raw.every(page=>validList(page[key]))) merged[key]=raw.flatMap(page=>page[key]);
  }
  const policy = raw.find(page=>page.PasswordPolicy || page.AccountPasswordPolicy);
  if (policy) merged.PasswordPolicy=policy.PasswordPolicy || policy.AccountPasswordPolicy;
  return merged;
}

const parsedSources=new WeakMap();
function getScopedIam(source) {
  if (!parsedSources.has(source)) parsedSources.set(source,parseSource(source));
  return parsedSources.get(source);
}

function parseSource(source) {
  if (source.collectionIssues?.in_iam) return null;
  const raw=mergePages(typeof source.iamRaw==='string'?_safePolicyParse(source.iamRaw):source.iamRaw);
  if (!raw || typeof raw!=='object') return null;
  const roleList=raw.RoleDetailList ?? raw.Roles;
  const rolesKnown=validList(roleList);
  const usersKnown=validList(raw.UserDetailList);
  const data=parseIAMData({...raw,RoleDetailList:rolesKnown?roleList.map(role=>({...role})):[],
    UserDetailList:usersKnown?raw.UserDetailList:[],Policies:validList(raw.Policies)?raw.Policies:[]});
  return {data,rolesKnown,usersKnown};
}

const scopeOf=source=>({_accountId:source.accountId || '',_region:source.region || ''});

export function getScopedIamFindings(sources) {
  return sources.flatMap(source=>{
    const iam=getScopedIam(source);
    return iam ? runIAMChecks(iam.data).map(row=>({...row,...scopeOf(source)})) : [];
  });
}

function getStatements(doc) {
  const statement=_safePolicyParse(doc).Statement;
  return Array.isArray(statement) ? statement : statement && typeof statement==='object' ? [statement] : null;
}

function hasKnownDocument(doc) {
  const statements=getStatements(doc);
  return statements && statements.every(s=>s && ['Allow','Deny'].includes(s.Effect) &&
    (s.Effect==='Deny' || (hasOwn(s,'Action') && hasOwn(s,'Resource'))));
}

function hasPolicyEvidence(entity,inlineKey,policies) {
  const inline=entity[inlineKey], attached=entity.AttachedManagedPolicies;
  if (!validList(inline) || !validList(attached)) return false;
  return inline.every(p=>hasKnownDocument(p.PolicyDocument || p.Document)) && attached.every(ref=>{
    const p=ref.PolicyArn ? policies.find(p=>p.Arn===ref.PolicyArn) : policies.find(p=>p.PolicyName===ref.PolicyName);
    const version=p?.PolicyVersionList?.find(v=>v.IsDefaultVersion===true);
    return version && hasKnownDocument(version.Document);
  });
}

function getTrustStatus(role) {
  const statements=getStatements(role.AssumeRolePolicyDocument);
  if (!statements || !statements.every(s=>s?.Effect && s.Principal && s.Action)) return 'UNKNOWN';
  const own=role.Arn?.split(':')[4];
  if (!own) return 'UNKNOWN';
  const grant=statements.some(s=>s.Effect==='Allow' && [s.Principal.AWS].flat().some(p=>
    typeof p==='string' && /^arn:aws:iam::\d+:root$/.test(p) && p.split(':')[4]!==own));
  return grant?'PASS':'N/A';
}

function getRoleStatus(n,r,knownPolicies) {
  if (policyControls.has(n)) {
    if (!knownPolicies) return 'UNKNOWN';
    return (n===8 && !r._isAdmin && !r._hasWildcard) || (n===2 && r._isAdmin) ? 'N/A' : 'PASS';
  }
  if (n===3 || n===6) return getTrustStatus(r);
  if (n===7) return validList(r.RolePolicyList)?'PASS':'UNKNOWN';
  return Number.isFinite(Date.parse(r.RoleLastUsed?.LastUsedDate))?'PASS':'UNKNOWN';
}

function getUserStatus(n,u,knownPolicies) {
  if (policyControls.has(n)) return knownPolicies?'PASS':'UNKNOWN';
  if (n===3) return validList(u.MFADevices)?'PASS':'UNKNOWN';
  if (n===7 || n===12) return validList(n===7 ? u.UserPolicyList : u.AttachedManagedPolicies)?'PASS':'UNKNOWN';
  if (n===11) {
    if (!hasOwn(u,'LoginProfile')) return 'UNKNOWN';
    return u.LoginProfile===null ? 'N/A' : validList(u.MFADevices)?'PASS':'UNKNOWN';
  }
  if (!validList(u.AccessKeys) || !u.AccessKeys.every(k=>['Active','Inactive'].includes(k.Status))) return 'UNKNOWN';
  const active=u.AccessKeys.filter(k=>k.Status==='Active');
  if (n===9 && !active.length) return 'N/A';
  return n===10 || active.every(k=>Number.isFinite(Date.parse(k.CreateDate)))?'PASS':'UNKNOWN';
}

function getPasswordStatus(pp) {
  return pp && charSettings.every(key=>typeof pp[key]==='boolean') &&
    Number.isInteger(pp.MinimumPasswordLength) && Number.isInteger(pp.MaxPasswordAge) ? 'PASS' : 'UNKNOWN';
}

function getPrincipalRows(iam,role) {
  const controls=role?roleControls:userControls;
  const entities=role?iam?.data.roles:iam?.data.users;
  const known=role?iam?.rolesKnown:iam?.usersKnown;
  if (!entities?.length) return controls.map(n=>[n,'',known?'N/A':'UNKNOWN']);
  return entities.flatMap(entity=>{
    const id=(role?entity.RoleName:entity.UserName) || entity.Arn || '';
    const policies=hasPolicyEvidence(entity,role?'RolePolicyList':'UserPolicyList',iam.data.policies);
    return controls.map(n=>[n,id,role?getRoleStatus(n,entity,policies):getUserStatus(n,entity,policies),role?'Role':'User']);
  });
}

export function assessIamSource(source,findings) {
  const iam=getScopedIam(source), scope=scopeOf(source);
  const states=[...getPrincipalRows(iam,true),...getPrincipalRows(iam,false),
    [13,'AccountPasswordPolicy',getPasswordStatus(iam?.data.passwordPolicy)]];
  const rows=new Map(), failIndex=new Map();
  for(const f of findings)failIndex.set(JSON.stringify([f.control,f.resource,f.resourceType||'']),f);
  const users=new Set((iam?.data.users||[]).map(u=>u.UserName));
  const shared=new Set((iam?.data.roles||[]).map(r=>r.RoleName).filter(id=>id&&users.has(id)));
  for (const [n,id,assessed,type] of states) {
    const resource=shared.has(id)?type+': '+id:id;
    const control='IAM-'+n, key=control+'\n'+resource;
    const fail=failIndex.get(JSON.stringify([control,id,type||''])) ||
      (!shared.has(id)&&failIndex.get(JSON.stringify([control,id,''])));
    const status=fail?'FAIL':assessed;
    if (rows.get(key)?.status==='UNKNOWN' && status==='N/A') continue;
    rows.set(key,{...scope,control,framework:'IAM',resource,status,...(fail?{message:fail.message}:{})});
  }
  return [...rows.values()];
}
