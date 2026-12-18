import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createRequire } from 'node:module';
import { generateDocx } from '../../src/exports/exports-docx.js';
import { FW_LABELS, SEV_ORDER } from '../../src/modules/constants.js';

globalThis.localStorage = { getItem: () => null };
const { _rptFilterByAccount, _rptSecurityPosture, _rptScopedAppRows } = await import('../../src/modules/report-html.js');
const require = createRequire(import.meta.url);
const { DOMParser } = require('@xmldom/xmldom');
const JSZip = require('../../libs/jszip.min.js');
const selected = '111111111111';
const foreign = '222222222222';
let downloaded;
let lastToast;

beforeEach(() => {
  downloaded = undefined;
  lastToast = '';
  Object.assign(globalThis, {
    window: globalThis, DOMParser, JSZip, _FW_LABELS: FW_LABELS, _SEV_ORDER: SEV_ORDER,
    document: { getElementById: id => id === 'rptAccountFilter' ? { value: selected } : null },
    _rlCtx: null, _importedReportData: null, _loadedContexts: [], _inventoryData: [],
    _complianceFindings: [], _budrAssessments: [], _iamReviewData: [],
    _rptState: { title: 'Ops & Data <West>', date: '2026-12-08' },
    _rptGetAccountFilter: () => selected, _rptFilterByAccount, _rptSlugify: () => 'test',
    _showToast: message => { lastToast = message; }, downloadBlob: blob => { downloaded = blob; }
  });
});

async function getDocument(tone, ...sections) {
  globalThis._rptEnabledModules = () => sections;
  globalThis._RPT_MODULES = sections.map(id => ({
    id, name: id, render: id === 'security-posture' ? _rptSecurityPosture : undefined
  }));
  await generateDocx(tone);
  assert.ok(downloaded, lastToast);
  const zip = await JSZip.loadAsync(await downloaded.arrayBuffer());
  const xml = await zip.file('word/document.xml').async('string');
  return new DOMParser().parseFromString(xml, 'application/xml');
}

function getTableRows(doc, header) {
  const tables = Array.from(doc.getElementsByTagName('w:tbl'));
  const table = tables.find(table => table.getElementsByTagName('w:tc')[0].textContent === header);
  assert.ok(table, 'expected a table starting with ' + header);
  return Array.from(table.getElementsByTagName('w:tr')).slice(1).map(row =>
    Array.from(row.getElementsByTagName('w:tc'), cell => cell.textContent));
}

function finding(severity, message) {
  return { severity, message, control: 'CTRL', framework: 'CIS', resource: 'fixture', _accountId: selected };
}

// Covers: src/exports/exports-docx.js src/modules/report-html.js
test('Word derives application criticality from scoped resources unless the application specifies it',async()=>{
  const resources=[
    {name:'edge',type:'VPC',id:'vpc-edge',tier:'medium',_accountId:selected},
    {name:'core',type:'VPC',id:'vpc-core',tier:'critical',_accountId:selected},
    {name:'hidden',type:'VPC',id:'vpc-hidden',tier:'critical',_accountId:foreign}
  ];
  Object.assign(globalThis,{
    _rptScopedAppRows,_appRegistry:[{name:'Ledger',type:'Service'},{name:'Fixed',type:'Service',tier:'low'}],
    _matchAppResources:()=>resources,
    _TIER_RPO_RTO:{critical:{rpo:'Hourly',rto:'2-4 hours'},low:{rpo:'Weekly',rto:'One week'}}
  });
  const doc=await getDocument('executive','app-summary');
  assert.deepEqual(getTableRows(doc,'Application'),[
    ['Ledger','Service','CRITICAL','2'],['Fixed','Service','LOW','2']
  ]);
  const details=await getDocument('technical','app-summary');
  const text=details.documentElement.textContent;
  assert.match(text,/Ledger \(CRITICAL\).*Hourly.*2-4 hours.*Fixed \(LOW\).*Weekly/s);
  assert.doesNotMatch(text,/vpc-hidden/);
  resources.splice(1,1);
  const revised=await getDocument('executive','app-summary');
  assert.deepEqual(getTableRows(revised,'Application')[0],['Ledger','Service','MEDIUM','1']);
});

test('technical DOCX limits details after sorting 501 findings and preserves the input', async () => {
  const findings = Array.from({ length: 500 }, (_, i) => finding('LOW', 'low ' + i));
  findings.push(finding('CRITICAL', 'late critical'));
  globalThis._complianceFindings = findings;
  const doc = await getDocument('technical', 'compliance');
  const rows = getTableRows(doc, 'Severity');
  assert.equal(rows.length, 500);
  assert.equal(rows[0][4], 'late critical');
  assert.equal(rows.at(-1)[4], 'low 498');
  assert.match(doc.documentElement.textContent, /Showing 500 of 501/);
  assert.equal(findings.at(-1).severity, 'CRITICAL');
});

test('executive DOCX prioritizes a late critical finding before its 15-row cutoff', async () => {
  const findings = Array.from({ length: 15 }, (_, i) => finding('HIGH', 'high ' + i));
  findings.push(finding('CRITICAL', 'late critical'));
  globalThis._complianceFindings = findings;
  const doc = await getDocument('executive', 'compliance');
  const rows = getTableRows(doc, 'Severity');
  assert.equal(rows.length, 15);
  assert.equal(rows[0][2], 'late critical');
  assert.equal(rows.at(-1)[2], 'high 13');
  assert.match(doc.documentElement.textContent, /and 1 more/);
  assert.equal(findings.at(-1).severity, 'CRITICAL');
});

test('selected Security Posture contributes real status and evidence rows to the DOCX body', async () => {
  globalThis._rlCtx = { vpcs: [{ VpcId: 'vpc-one', _accountId: selected }], flowLogs: [] };
  const doc = await getDocument('technical', 'security-posture');
  const rows = getTableRows(doc, 'Service');
  const flow = rows.find(([service]) => service === 'VPC Flow Logs');
  assert.ok(flow, 'expected the same flow-log row as the HTML report');
  assert.equal(flow[1], 'FAIL');
  assert.match(flow[2], /0 of 1 VPCs/);
});

for (const imported of [false, true]) {
  test((imported ? 'imported' : 'live') + ' technical DOCX preserves scoped inventory beyond the core types', async () => {
    globalThis._rlCtx = imported ? null : { natGws: [{ NatGatewayId: 'nat-one', _accountId: selected }] };
    globalThis._importedReportData = imported ? { date: '2026-10-10' } : null;
    globalThis._inventoryData = [
      { type: 'NAT Gateway', id: 'nat-one', name: 'NAT <West> & Ops', account: selected, config: 'public', region: 'us-east-1', vpcId: 'vpc-test' },
      { type: 'NAT Gateway', id: 'nat-other', name: 'foreign', account: foreign, config: 'private' }
    ];
    const doc = await getDocument('technical', 'inventory');
    assert.deepEqual(getTableRows(doc, 'Type'), [['NAT Gateway', 'nat-one', 'NAT <West> & Ops', 'public', selected, 'us-east-1', 'vpc-test']]);
    assert.doesNotMatch(doc.documentElement.textContent, /nat-other/);
    assert.match(doc.documentElement.textContent, /Ops & Data <West>/);
  });
}

test('imported executive summary reports scoped dataset totals without live infrastructure', async () => {
  globalThis._importedReportData = { date: '2026-10-10' };
  globalThis._inventoryData = [{ account: selected }, { account: foreign }];
  globalThis._complianceFindings = [finding('LOW', 'one'), finding('HIGH', 'two')];
  const doc = await getDocument('executive', 'exec-summary');
  const rows = getTableRows(doc, 'Dataset');
  assert.deepEqual(rows, [['Findings', '2'], ['BUDR Assessments', '0'], ['Inventory Resources', '1']]);
});

test('executive IAM report distinguishes invalid, missing, and known last-used dates', async () => {
  globalThis._iamReviewData = [new Date('invalid'), null, new Date('2026-10-01T12:00:00Z')].map((lastUsed, i) => ({
    name: 'admin-' + i, type: 'Role', lastUsed, isAdmin: true, crossAccounts: [], _accountId: selected
  }));
  const doc = await getDocument('executive', 'iam-review');
  assert.deepEqual(getTableRows(doc, 'Name').map(row => row[2]), ['Unknown', 'Unknown', '2026-10-01']);
});

test('technical IAM report distinguishes role, unknown and confirmed user MFA states', async () => {
  globalThis._iamReviewData = [undefined, null, false, true].map((hasMFA, i) => ({
    name: 'entity-' + i, type: i === 0 ? 'Role' : 'User', hasMFA, policies: 0,
    findings: [], crossAccounts: [], _accountId: selected
  }));
  const doc = await getDocument('technical', 'iam-review');
  assert.deepEqual(getTableRows(doc, 'Name').map(row => row[3]), ['N/A', 'Unknown', 'No', 'Yes']);
});
