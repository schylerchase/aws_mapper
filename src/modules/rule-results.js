import { assessNetworkRules } from './network-rule-assessments.js';
import { assessIdentityGovernanceRules } from './identity-governance-rule-results.js';
import { assessRecoveryRules } from './budr-engine.js';
import { esc, resourceOverrideKey } from './utils.js';

export const ruleResultHeaders = ['Framework','Rule','Result','Account','Region','Resource'];
const keys = ['framework','control','status','_accountId','_region','resource'];
const statuses = ['PASS','FAIL','UNKNOWN','N/A'];

export function validRuleResults(rows) {
  return Array.isArray(rows) && rows.every(row => row && keys.every(key => typeof row[key] === 'string') &&
    row.control && row.framework && statuses.includes(row.status));
}

export function collectRuleResults(ctx, findings, withIdentity = false) {
  const results = [assessNetworkRules,assessIdentityGovernanceRules,assessRecoveryRules]
    .flatMap(assess => assess(ctx,findings));
  const unique = new Map();
  for (const result of results) {
    const row = Object.fromEntries(keys.map(key => [key,String(result[key] ?? '')]));
    const identity = result.inventoryKey || (row.control === 'CIS-2.7' && row.resource ?
      resourceOverrideKey(row,'VPC',row.resource) : '');
    if (withIdentity && identity) row.inventoryKey = identity;
    unique.set(JSON.stringify([...ruleResultCells(row),identity]),row);
  }
  return [...unique.values()].sort((a,b) => a.framework.localeCompare(b.framework) ||
    a.control.localeCompare(b.control,undefined,{numeric:true}) || a.resource.localeCompare(b.resource));
}

export function ruleResultCells(row) {
  return keys.map(key => row[key]);
}

// Compact repeated rule/scope columns in long documents. Each ID remains distinct.
export function groupRuleResults(rows) {
  const groups = new Map();
  for (const row of rows) {
    const cells = ruleResultCells(row), resource = cells.pop(), key = JSON.stringify(cells);
    if (!groups.has(key)) groups.set(key,{cells,resources:[]});
    groups.get(key).resources.push(resource);
  }
  return [...groups.values()];
}

export function ruleResultTable(rows, isReport = false) {
  const headers = ruleResultHeaders.map(h => '<th scope="col">'+h+'</th>').join('');
  let body;
  if (isReport) {
    body = groupRuleResults(rows).map(({cells,resources}) => {
      const ids = resources.map(id => '<span data-rule-resource="'+esc(id)+'">'+esc(id || 'Collection scope')+'</span>').join('<br>');
      return '<tr>'+cells.map(value => '<td>'+esc(value)+'</td>').join('')+'<td>'+ids+'</td></tr>';
    }).join('');
  } else {
    body = rows.map(row => '<tr>'+ruleResultCells(row).map((cell,i) =>
      '<td>'+esc(cell || (i===5?'Collection scope':''))+'</td>').join('')+'</tr>').join('');
  }
  return '<table class="'+(isReport?'rpt-table':'comp-table')+' rule-results"><thead><tr>'+headers+
    '</tr></thead><tbody>'+body+'</tbody></table>';
}

export function showRuleResults(body,footer,rows,search,framework,onCsv) {
  const term = search.trim().toLowerCase();
  const selected = rows.filter(row => (framework==='all'||row.framework===framework) &&
    (!term||ruleResultCells(row).some(value => value.toLowerCase().includes(term))));
  let offset = 0;
  const pageSize = 100;
  function render() {
    body.innerHTML = selected.length ? ruleResultTable(selected.slice(offset,offset+pageSize)) :
      '<p>No rule results available for this selection.</p>';
    footer.replaceChildren();
    const number = document.createElement('span');
    number.textContent = selected.length ? (offset+1)+'–'+Math.min(offset+pageSize,selected.length)+' of '+selected.length+' results' : '0 results';
    footer.append(number);
    function button(label,disabled,action) {
      const el=document.createElement('button');el.type='button';el.textContent=label;el.disabled=disabled;
      el.addEventListener('click',action);footer.append(el);
    }
    button('Previous',offset===0,()=>{ offset-=pageSize;render(); });
    button('Next',offset+pageSize>=selected.length,()=>{ offset+=pageSize;render(); });
    button('Download rule results CSV',!selected.length,()=>onCsv(selected));
  }
  render();
}
