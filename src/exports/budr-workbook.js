import { loadSheetJS, _xlsxAddSheet } from './exports-xlsx.js';
import effortMap from '../data/effort-map.json';

const tiers = { protected: 'Protected', partial: 'Partial', at_risk: 'At Risk', unknown: 'Unknown' };
const severityOrder = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
const effortLabels = { low: 'Quick', med: 'Moderate', high: 'Project' };

function addSummary(book, data) {
  const count = data.assessments.length;
  const breakdown = Object.entries(tiers).filter(([tier])=>tier!=='unknown'||data.summary.unknown).map(([key, label]) => {
    const resources = data.summary[key] || 0;
    return [label, resources, count ? (resources * 100 / count).toFixed(1) + '%' : '0%'];
  });
  let posture = 'No assessed resources';
  if (data.summary.at_risk) posture = 'At risk: ' + data.summary.at_risk + ' resource(s) unprotected';
  else if (data.summary.partial) posture = 'Partially protected: ' + data.summary.partial + ' resource(s) need attention';
  else if (count && data.summary.protected === count) posture = 'All assessed resources have recovery coverage.';
  else if (count) posture = 'Unknown. Recovery evidence is incomplete.';
  _xlsxAddSheet(book, 'Summary', ['BUDR Assessment Report'], [
    ['Generated', data.timestamp], ['Total Resources', count], [], ['Tier', 'Count', 'Percentage'],
    ...breakdown, [], ['Overall Posture', posture]
  ]);
}

function addAssessments(book, assessments) {
  const rows = assessments.map(resource => {
    const profile = resource.profile || {};
    const signals = Object.entries(resource.signals || {}).map(([key, value]) => key + '=' + (value ?? 'Unknown')).join(', ');
    return [resource.type, resource.id, resource.name || '', tiers[profile.tier] || 'Unknown',
      profile.rto ?? '', profile.rpo ?? '', signals, resource._accountId || resource.account || '',
      resource._region || resource.region || ''];
  });
  _xlsxAddSheet(book, 'Assessments', ['Type','Resource ID','Name','Tier','RTO','RPO','Signals','Account','Region'],
    rows, { tierCol: 3 });
}

function addFindings(book, findings) {
  const sorted = findings.slice().sort((a, b) => (severityOrder[a.severity] ?? 99) - (severityOrder[b.severity] ?? 99));
  const identity = f => [f.control, f.message, ['CRITICAL','HIGH','MEDIUM'].includes(f.severity) ? 'Fail' : 'Warning', f.severity];
  const ids = f => [f.resource, f.resourceName || ''];
  _xlsxAddSheet(book, 'Findings', ['Control ID','Requirement','Result','Criticality','Details','Resource ID',
    'Resource Name','Framework','Remediation','Account','Region'], sorted.map(f => [
    ...identity(f), f.message, ...ids(f), f.framework || '', f.remediation || '', f._accountId || f.account || '', f._region || f.region || ''
  ]), { sevCol: 3 });
  _xlsxAddSheet(book, 'Action Plan', ['Control ID','Requirement','Result','Criticality','Estimated Effort','Resource ID',
    'Resource Name','Remediation','Non-Compliance Reason','Remediation Owner','Target Date','Status','Justification','Account','Region'],
  sorted.map(f => [...identity(f), effortLabels[effortMap[f.control]] || 'Moderate', ...ids(f), f.remediation || '',
    f.message, '', '', 'Open', '', f._accountId || f.account || '', f._region || f.region || '']), { sevCol: 3 });
}

export async function exportBudrWorkbook(data) {
  const xlsx = await loadSheetJS();
  const book = xlsx.utils.book_new();
  addSummary(book, data);
  addAssessments(book, data.assessments);
  addFindings(book, data.findings);
  const bytes = new Uint8Array(xlsx.write(book, { type: 'array', bookType: 'xlsx' }));
  return window.electronAPI.exportFile(bytes, 'budr-assessment-' + data.timestamp.slice(0, 10) + '.xlsx',
    [{ name: 'Excel Workbook', extensions: ['xlsx'] }]);
}
