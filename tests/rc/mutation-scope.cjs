const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const targets = {
  'src/modules/recovery-estimates.js': ['durationMinutes', 'recoveryEstimate'],
  'src/modules/budr-engine.js': ['_budrTierCompliance'],
  'src/modules/compliance-view.js': ['classifyTier', 'estimateTotalEffort', 'calcComplianceScore'],
  'src/modules/map-counts.js': ['resourceKey', 'uniqueMapInventory', 'mapCollectionState', 'reportCount'],
  'src/modules/report-html.js': ['_rptVisibleContexts', '_rptAccountLabel', '_rptFilterByAccount', '_rptScopedAppRows'],
  'src/exports/exports-docx.js': ['_docxAppSummary'],
  'src/exports/exports-xlsx.js': ['_rptBuildXlsxAppSummary'],
  'src/exports/exports-iac.js': ['_cfnSGRule', '_cfnSGRuleProps']
};

function source(file) {
  return fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8').replaceAll('\r\n', '\n');
}

function ranges(file, text = source(file)) {
  const {parse} = require('@babel/parser');
  const functions = parse(text, {sourceType:'module'}).program.body.map(node => node.declaration || node);
  return targets[file].map(name => {
    const fn = functions.find(node => node.type === 'FunctionDeclaration' && node.id?.name === name);
    assert.ok(fn, 'Missing mutation target ' + file + ' ' + name);
    return {name, start:fn.loc.start.line, end:fn.loc.end.line};
  });
}

function patterns() {
  return Object.keys(targets).flatMap(file => file === 'src/modules/recovery-estimates.js' ? [file] :
    ranges(file).map(({start, end}) => file + ':' + start + '-' + end));
}

module.exports = {targets, source, ranges, patterns};
