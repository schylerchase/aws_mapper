const {patterns} = require('./tests/rc/mutation-scope.cjs');

module.exports = {
  mutate: patterns(),
  ignorePatterns: ['**', '!package.json', '!src/**/*.js', '!libs/jszip.min.js', '!libs/xlsx.bundle.min.js',
    '!tests/unit/recovery-estimates.test.mjs', '!tests/unit/mutation-outcomes.test.mjs',
    '!tests/unit/mutation-exports.test.mjs', '!tests/unit/export-rule-integrity.test.mjs'],
  testRunner: 'command',
  commandRunner: {command: 'node --test tests/unit/recovery-estimates.test.mjs tests/unit/mutation-outcomes.test.mjs tests/unit/mutation-exports.test.mjs tests/unit/export-rule-integrity.test.mjs'},
  coverageAnalysis: 'off',
  concurrency: 24,
  tempDirName: 'test-results/stryker-tmp',
  reporters: ['clear-text', 'html', 'json', 'event-recorder'],
  eventReporter: {baseDir:'test-results/mutation/events'},
  htmlReporter: {fileName:'test-results/mutation/index.html'},
  jsonReporter: {fileName:'test-results/mutation/results.json'}
};
