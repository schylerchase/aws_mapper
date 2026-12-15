#!/usr/bin/env node
// esbuild configuration for AWS Network Mapper
// Bundles ES modules into single IIFE for Electron app

const esbuild = require('esbuild');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const isProd = process.argv.includes('--production') || process.env.NODE_ENV === 'production';
const isDev = !isProd;
const watch = process.argv.includes('--watch');
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
const VERSION = pkg.version;
require('./scripts/sync-collector-catalog.cjs').syncCollectorCatalog(__dirname);

// Telemetry build constants. Dormant by default; flip TELEMETRY_ENABLED=true
// (and set TELEMETRY_ENDPOINT) when ready to ship analytics. See
// .telemetry/integration.md for the full rollout checklist, including the
// required CSP connect-src widening in index.html.
const TELEMETRY_ENABLED  = process.env.TELEMETRY_ENABLED === 'true' ? 'true' : 'false';
const TELEMETRY_ENDPOINT = process.env.TELEMETRY_ENDPOINT || '';
const BUILD_CHANNEL      = process.env.BUILD_CHANNEL || (isProd ? 'browser_vercel' : 'dev');

const buildConfig = {
  entryPoints: ['src/main.js'],
  bundle: true,
  outfile: 'dist/app.bundle.js',
  format: 'iife',
  globalName: 'AppBundle',
  minify: !isDev,
  sourcemap: isDev,
  target: 'es2020',
  platform: 'browser',
  define: {
    'process.env.NODE_ENV':    JSON.stringify(process.env.NODE_ENV || 'development'),
    '__TELEMETRY_ENABLED__':   JSON.stringify(TELEMETRY_ENABLED),
    '__TELEMETRY_ENDPOINT__':  JSON.stringify(TELEMETRY_ENDPOINT),
    '__APP_VERSION__':         JSON.stringify(VERSION),
    '__BUILD_CHANNEL__':       JSON.stringify(BUILD_CHANNEL),
  },
  logLevel: 'info'
};

// Build custom D3 bundle (5 modules vs full 30+ module d3.min.js)
async function buildD3() {
  await esbuild.build({
    entryPoints: ['src/d3-custom.js'],
    bundle: true,
    outfile: 'libs/d3.custom.min.js',
    format: 'iife',
    globalName: 'd3',
    minify: true,
    target: 'es2020',
    platform: 'browser',
    logLevel: 'silent'
  });
  const size = (fs.statSync('libs/d3.custom.min.js').size / 1024).toFixed(1);
  console.log(`  libs/d3.custom.min.js  ${size}kb`);
}

// Bundle src/exports/ ES modules → dist/core.bundle.js (extracted modules from app-core.js)
const coreBuildConfig = {
    entryPoints: ['src/exports/index.js'],
    loader: { '.sh': 'text', '.ps1': 'text' },
    bundle: true,
    outfile: 'dist/core.bundle.js',
    format: 'iife',
    minify: isProd,
    target: 'es2020',
    platform: 'browser',
    logLevel: 'silent'
};
async function buildCoreModules() {
  await esbuild.build(coreBuildConfig);
}

function bundleHashes(html) {
  for (const name of ['app.bundle.js', 'core.bundle.js', 'app-core.js']) {
    const hash = crypto.createHash('md5').update(fs.readFileSync(path.join('dist', name))).digest('hex').slice(0, 8);
    html = html.replace(new RegExp(name.replace(/\./g, '\\.') + '\\?v=[^"\\s]+'), `${name}?v=${hash}`);
  }
  return html;
}

function stageWebRelease() {
  const files = [
    'dist/aws-mapper-export-kit.zip', 'index.html', 'logo.png', 'src/styles/main.css', 'src/styles/dashboard.css',
    'dist/app.bundle.js', 'dist/core.bundle.js', 'dist/app-core.js', 'dist/edge-tests.js',
    'libs/d3.custom.min.js', 'libs/jszip.min.js', 'libs/xlsx.bundle.min.js',
    ...fs.readdirSync('libs/fonts').filter(file => file.endsWith('.woff2')).map(file => 'libs/fonts/' + file)
  ];
  for (const file of files) {
    const destination = path.join('out/web', file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(file, destination);
  }
}

function refreshWatchHashes() {
  if (!['app.bundle.js', 'core.bundle.js', 'app-core.js'].every(name => fs.existsSync(path.join('dist', name)))) return;
  const htmlPath = path.join(__dirname, 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const updated = bundleHashes(html);
  if (updated !== html) fs.writeFileSync(htmlPath, updated, 'utf8');
}

// Process app-core.js (plain script, not an ES module / minify only)
async function buildCore() {
  const src = fs.readFileSync('src/app-core.js', 'utf8');
  if (isProd) {
    const result = await esbuild.transform(src, { minify: true, target: 'es2020' });
    fs.writeFileSync('dist/app-core.js', result.code);
    // Production: keep a noop placeholder so the dev-only script tag does not 404.
    fs.writeFileSync('dist/edge-tests.js', '/* production noop */\n');
  } else {
    fs.copyFileSync('src/app-core.js', 'dist/app-core.js');
    // Dev: copy edge case tests for console debugging
    if (fs.existsSync('src/dev/edge-tests.js')) {
      fs.copyFileSync('src/dev/edge-tests.js', 'dist/edge-tests.js');
    }
  }
}

if (watch) {
  const cachePlugin = { name: 'watch-cache-hashes', setup(build) {
    build.onEnd(result => { if (!result.errors.length) refreshWatchHashes(); });
  }};
  for (const config of [buildConfig, coreBuildConfig]) {
    esbuild.context({ ...config, plugins: [cachePlugin] }).then(ctx => {
      ctx.watch();
      console.log('Watching ' + config.entryPoints[0] + '...');
    }).catch(() => process.exit(1));
  }

  // Also watch app-core.js, core modules, and dev files
  buildCore();
  fs.watch('src/app-core.js', () => {
    buildCore().then(() => {
      refreshWatchHashes();
      console.log('  Updated app-core.js');
    }).catch(err => console.error('  app-core.js build failed:', err.message));
  });
  if (fs.existsSync('src/dev/edge-tests.js')) {
    fs.watch('src/dev/edge-tests.js', () => {
      fs.copyFileSync('src/dev/edge-tests.js', 'dist/edge-tests.js');
      console.log('  Copied edge-tests.js');
    });
  }
} else {
  esbuild.build(buildConfig).then(async () => {
    await buildCoreModules();
    await buildCore();
    await buildD3();

    // Inject version from package.json into index.html and README.md
    // Matches both the __VERSION__ placeholder and any previously injected semver
    const htmlPath = path.join(__dirname, 'index.html');
    let html = fs.readFileSync(htmlPath, 'utf8');
    html = html.replace(/brand-ver">v[^<]+</, `brand-ver">v${VERSION}<`);
    html = html.replace(/landing-footer">v[\d.]+/, `landing-footer">v${VERSION}`);
    const readmePath = path.join(__dirname, 'README.md');
    if (fs.existsSync(readmePath)) {
      let readme = fs.readFileSync(readmePath, 'utf8');
      readme = readme.replace(/badge\/version-[^-]+-blue/g, `badge/version-${VERSION}-blue`);
      fs.writeFileSync(readmePath, readme, 'utf8');
    }
    console.log(`Version: ${VERSION}`);

    if (isProd) {
      // Auto-inject content hashes into index.html for cache busting
      html = bundleHashes(html);
      console.log('Cache bust: ' + ['app.bundle.js', 'core.bundle.js', 'app-core.js'].map(name => html.match(new RegExp(name.replace(/\./g, '\\.') + '\\?v=[^"\\s]+'))?.[0]).join(', '));
    }
    fs.writeFileSync(htmlPath, html, 'utf8');
    await require('./build-export-kit')(html);
    if (process.argv.includes('--stage-web')) stageWebRelease();
  }).catch(error => {
    console.error('Build failed:', error);
    process.exitCode = 1;
  });
}
