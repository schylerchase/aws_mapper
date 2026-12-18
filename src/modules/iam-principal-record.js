import { esc } from './utils.js';

function plainValue(input) {
  if (Array.isArray(input)) return input.join(', ');
  return input && typeof input === 'object' ? JSON.stringify(input) : input;
}

function trustStatement(statement, ui) {
  const principal = statement.Principal ?? statement.NotPrincipal;
  const pairs = [['Effect',ui.value(statement.Effect)]];
  pairs.push([statement.NotAction ? 'Except actions' : 'Action',ui.value(plainValue(statement.Action ?? statement.NotAction))]);
  if (principal && typeof principal === 'object' && !Array.isArray(principal)) {
    Object.entries(principal).forEach(([type,value])=>pairs.push([(statement.NotPrincipal?'Except ':'')+type,ui.value(plainValue(value))]));
  } else pairs.push([statement.NotPrincipal ? 'Except principal' : 'Principal',ui.value(plainValue(principal))]);
  if (statement.Condition) pairs.push(['Condition',ui.value(plainValue(statement.Condition))]);
  return '<div class="record-group">'+ui.facts(pairs)+'</div>';
}

function permissionService(service,permissions,ui) {
  const rows = [];
  for (const action of permissions.allowed) rows.push(['Allow',action,plainValue(permissions.resources[action])]);
  for (const action of permissions.denied) rows.push(['Deny',action,null]);
  const html = rows.map(([effect,action,scope])=>'<tr><td>'+esc(effect)+'</td><td>'+ui.value(action)+'</td><td>'+ui.value(scope)+'</td></tr>').join('');
  return html ? '<div class="record-group"><h3>'+esc(service)+'</h3><table class="record-rules"><thead><tr><th scope="col">Effect</th>'+
    '<th scope="col">Action</th><th scope="col">Resource</th></tr></thead><tbody>'+html+'</tbody></table></div>' : '';
}

function permissionSection(permissions,ui) {
  const services = Object.entries(permissions.services).sort(([a],[b])=>a.localeCompare(b));
  const count = services.reduce((sum,[,p])=>sum+p.allowed.length+p.denied.length,0);
  let body = services.map(([name,data])=>permissionService(name,data,ui)).join('');
  if (permissions.isAdmin) body = '<strong>Full admin access (*:*)</strong>'+body;
  if (!body) body = '<p class="record-meta">No direct permissions found.</p>';
  body += '<p class="record-meta">Effective access also depends on service control policies, session policies, and resource-based policies.</p>';
  return ui.section('Effective Permissions',permissions.isAdmin ? 'Admin' : count,body,true);
}

function attachedResources(resources,ui) {
  if (!resources) return '';
  const groups = [
    ['EC2 instances',resources.ec2 || [],i=>[i.Tags?.find(t=>t.Key==='Name')?.Value || i.InstanceId,i.InstanceType]],
    ['Lambda functions',resources.lambda || [],f=>[f.FunctionName,f.Runtime]],
    ['ECS services',resources.ecs || [],s=>[s.serviceName,s.launchType]]
  ];
  const total = groups.reduce((n,[,items])=>n+items.length,0);
  const body = groups.filter(([,items])=>items.length).map(([name,items,getPair])=>'<div class="record-group"><h3>'+name+
    '</h3><ul class="record-relations">'+items.map(item=>{const [label,detail]=getPair(item);return '<li><strong>'+ui.value(label)+
      '</strong><span class="record-meta">'+esc(detail)+'</span></li>';}).join('')+'</ul></div>').join('');
  return total ? ui.section('Attached Resources',total,body,true) : '';
}

function metadata(principal,ui) {
  const pairs = [];
  for (const [label,date] of [['Created',principal.CreateDate],['Last used',principal.RoleLastUsed?.LastUsedDate]]) {
    if (!date) continue;
    const parsed = new Date(date);
    pairs.push([label,ui.value(Number.isNaN(parsed.valueOf()) ? date : parsed.toLocaleDateString())]);
  }
  pairs.push(['Inline policies',ui.value((principal.RolePolicyList ?? principal.UserPolicyList)?.length)]);
  pairs.push(['Managed policies',ui.value(principal.AttachedManagedPolicies?.length)]);
  if (!principal.RoleName) pairs.push(['MFA',ui.value(Array.isArray(principal.MFADevices) ?
    (principal.MFADevices.length ? 'Enabled' : 'Not configured') : null)]);
  return ui.section('Metadata','',ui.facts(pairs),false);
}

export function renderPrincipalRecord(principal,statements,permissions,resources,findings,ui) {
  const sections = [];
  if (principal.RoleName && principal.AssumeRolePolicyDocument) {
    const body = statements.map(statement=>trustStatement(statement,ui)).join('') || '<p class="record-meta">No trust statement listed.</p>';
    sections.push(ui.section('Trust Policy',statements.length,body,true));
  }
  sections.push(permissionSection(permissions,ui));
  const boundary = principal.PermissionsBoundary?.PermissionsBoundaryArn ??
    (typeof principal.PermissionsBoundary === 'string' ? principal.PermissionsBoundary : '');
  if (boundary) sections.push(ui.section('Permission Boundary','',ui.facts([['Boundary ARN',
    '<button type="button" class="record-link copyable" aria-label="Copy boundary ARN" data-copy="'+esc(boundary)+'">'+esc(boundary)+'</button>']]),true));
  sections.push(attachedResources(resources,ui));
  if (findings.length) {
    const list = findings.map(f=>'<li><span class="sev-badge sev-'+esc(f.severity)+'">'+esc(f.severity)+'</span> <strong>'+
      esc(f.control)+'</strong><span>'+esc(f.message)+'</span></li>').join('');
    sections.push(ui.section('Compliance Findings',findings.length,'<ul class="record-relations">'+list+'</ul>',true));
  }
  sections.push(metadata(principal,ui));
  return '<div class="resource-detail-sections iam-record">'+sections.join('')+'</div>';
}
