const { defineConfig } = require('@playwright/test');
const testPort = Number(process.env.AWS_MAPPER_TEST_PORT || 30821);
process.env.AWS_MAPPER_TEST_URL = `http://127.0.0.1:${testPort}/index.html`;

module.exports = defineConfig({
  reporter: process.env.AWS_MAPPER_UI_COVERAGE === '1' ? [['dot'], ['./tests/support/control-coverage-reporter.cjs']] : undefined,
  testDir: './tests',
  testMatch: '*.spec.js',
  // The checked-in screenshot baselines are for Windows and macOS.
  testIgnore: process.env.CI && process.platform === 'linux' ? ['unit/**', '**/visual*'] : 'unit/**',
  timeout: 30000,
  expect: { timeout: process.platform === 'win32' && process.env.MAPPER_RELEASE === 'yes' ? 20000 : 5000 },
  workers: process.env.CI ? 2 : 3,
  retries: process.env.CI ? 1 : 0,
  use: {
    browserName: 'chromium',
    headless: true,
    screenshot: 'only-on-failure',
    trace: {mode:'retain-on-failure',snapshots:false,screenshots:false},
    viewport: { width: 1400, height: 900 },
  },
  webServer: process.env.MAPPER_EXE_UI ? undefined : {
    command: `node node_modules/serve/build/main.js ${process.env.AWS_MAPPER_REQUIRE_UI_COVERAGE === '1' ? 'out/web' : '.'} -l tcp://127.0.0.1:${testPort} --no-port-switching --no-clipboard`,
    url: process.env.AWS_MAPPER_TEST_URL,
    reuseExistingServer: false,
  },
});
