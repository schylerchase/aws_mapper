const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises; // OPTIMIZED: Use async file I/O to avoid blocking main process
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const os = require('os');
let autoUpdater;

function updateLimitation() {
  const { PORTABLE_EXECUTABLE_FILE, PORTABLE_EXECUTABLE_DIR } = process.env;
  if (process.platform === 'win32' && (PORTABLE_EXECUTABLE_FILE || PORTABLE_EXECUTABLE_DIR)) {
    return 'To update this portable copy, close AWS Mapper and replace the EXE with a newer copy.';
  }
  if (!app.isPackaged || !fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) {
    return 'Automatic updates are unavailable for this build. Get a newer copy from the person who provided it.';
  }
  return '';
}

app.setName('AWS Network Mapper');

// ── GPU Hardware Acceleration ────────────────────────────────────
// SVG/D3 rendering benefits heavily from GPU-accelerated compositing
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-features', 'CanvasOopRasterization,Vulkan');

let mainWindow = null;
let activeScan = null;
let scanRequestId = 0;
const PROFILE_NAME = /^[a-zA-Z0-9_.-]{1,64}$/;
const REGION_NAME = /^[a-zA-Z0-9-]{1,64}$/;
const MAX_JSON_FILE_SIZE = 100 * 1024 * 1024;
const MAX_IMPORT_BYTES = 250 * 1024 * 1024;
const MAX_IMPORT_FILES = 2000;
const ALLOWED_EXTERNAL_HOSTS = new Set([
  'aws.amazon.com',
  'docs.aws.amazon.com',
  'github.com',
  'vercel.com',
  'awsmapper.schylerryan.com',
  'schylerryan.com'
]);

// ── Window ────────────────────────────────────────────────────────

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 900,
    minHeight: 600,
    title: 'AWS Network Mapper',
    icon: path.join(__dirname, 'build', 'icon.png'),
    backgroundColor: '#0b1120',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.loadFile('index.html');

  mainWindow.webContents.on('did-finish-load', async () => {
    if (_pendingOpenFile) {
      try {
        const content = await fsp.readFile(_pendingOpenFile, 'utf8');
        mainWindow.webContents.send('file:opened', content);
      } catch (e) { console.warn('file:opened - deferred read failed:', e.message); }
      _pendingOpenFile = null;
    }
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

// ── Menus ─────────────────────────────────────────────────────────

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    }] : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Save Project',
          accelerator: 'CmdOrCtrl+S',
          click: () => mainWindow?.webContents.send('menu:save')
        },
        {
          label: 'Open Project',
          accelerator: 'CmdOrCtrl+O',
          click: () => mainWindow?.webContents.send('menu:open')
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { role: 'resetZoom' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { type: 'separator' },
        {
          label: 'Toggle Light Mode',
          accelerator: 'CmdOrCtrl+Shift+L',
          click: () => mainWindow?.webContents.send('menu:toggle-theme')
        },
        ...(!app.isPackaged ? [{ type: 'separator' }, { role: 'toggleDevTools' }] : [])
      ]
    },
    {
      label: 'Tools',
      submenu: [
        {
          label: 'Scan AWS Account...',
          accelerator: 'CmdOrCtrl+Shift+A',
          click: () => mainWindow?.webContents.send('menu:scan-aws')
        },
        { type: 'separator' },
        {
          label: 'Check for Updates...',
          click: () => checkForUpdates(true)
        }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ── IPC: File Operations ──────────────────────────────────────────

ipcMain.handle('file:save', async (event, { data, defaultName }) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Save Project',
    defaultPath: defaultName || 'aws-project.awsmap',
    filters: [
      { name: 'AWS Map Project', extensions: ['awsmap'] },
      { name: 'JSON', extensions: ['json'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  });
  if (result.canceled || !result.filePath) return null;
  await fsp.writeFile(result.filePath, data, 'utf8');
  return result.filePath;
});

ipcMain.handle('file:open', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Open Project',
    filters: [
      { name: 'AWS Map Project', extensions: ['awsmap', 'json'] },
      { name: 'All Files', extensions: ['*'] }
    ],
    properties: ['openFile']
  });
  if (result.canceled || !result.filePaths.length) return null;
  return await fsp.readFile(result.filePaths[0], 'utf8');
});

ipcMain.handle('file:collection-kit', async () => {
  const name = 'aws-mapper-export-kit.zip';
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Save collection scripts', defaultPath: name,
    filters: [{name: 'ZIP archive', extensions: ['zip']}]
  });
  if (result.canceled || !result.filePath) return null;
  const bytes = await fsp.readFile(path.join(__dirname, 'dist', name));
  await fsp.writeFile(result.filePath, bytes);
  return result.filePath;
});

async function exportRoot(start, regionRe) {
  let dir = start;
  for (let depth = 0; depth <= 12; depth++) {
    const entries = await fsp.readdir(dir, {withFileTypes: true});
    const children = entries.filter(e => e.isDirectory() && !e.name.startsWith('.'));
    if (children.length !== 1 || entries.some(e => e.isFile() && /\.json$/i.test(e.name))) return {dir,entries};
    const name = children[0].name;
    if (regionRe.test(name)) return {dir,entries};
    const next = path.join(dir, name);
    const inside = await fsp.readdir(next, {withFileTypes: true});
    const nested = inside.some(e => e.isDirectory() && !e.name.startsWith('.') && !regionRe.test(e.name));
    if (!nested && !/^aws-export(?:-|$)/i.test(name)) return {dir,entries};
    dir = next;
  }
  throw new Error('Too many nested folders. Select the export folder containing profiles or regions.');
}

ipcMain.handle('file:open-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select AWS Export Folder',
    properties: ['openDirectory']
  });
  if (result.canceled || !result.filePaths.length) return null;
  const regionRe = /^[a-z]{2}(?:-[a-z0-9]+)+-\d+$/;
  const {dir, entries} = await exportRoot(result.filePaths[0], regionRe);
  const nestedError = 'Unsupported nested layout. Select the export folder containing profiles or regions.';
  const regions = Object.create(null);
  const flatFiles = Object.create(null);
  const profiles = Object.create(null);
  let importBytes = 0;
  let importFiles = 0;

  async function readJsonFile(filePath, fileName, target) {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) return;
    if (stat.size > MAX_JSON_FILE_SIZE || importFiles >= MAX_IMPORT_FILES || importBytes + stat.size > MAX_IMPORT_BYTES) {
      throw new Error('Inventory exceeds the supported import size or file count. The open project was preserved.');
    }

    const raw = await fsp.readFile(filePath, 'utf8');
    importFiles++;
    importBytes += stat.size;
    try { target[fileName] = JSON.parse(raw); } catch { target[fileName] = raw; }
  }

  // Helper: read JSON files in a directory with bounded memory usage.
  async function readJsonDir(dirPath) {
    const files = {};
    const ents = await fsp.readdir(dirPath, { withFileTypes: true });
    for (const f of ents) {
      if (f.isDirectory() && !f.name.startsWith('.')) throw new Error(nestedError);
      if (!f.isFile() || !f.name.endsWith('.json')) continue;
      await readJsonFile(path.join(dirPath, f.name), f.name, files);
    }
    return files;
  }

  for (const ent of entries) {
    if (ent.isDirectory()) {
      const subdir = path.join(dir, ent.name);
      const subs = await fsp.readdir(subdir, { withFileTypes: true });
      const hasRegionalChildren = subs.some(sub => sub.isDirectory() && regionRe.test(sub.name));

      if (regionRe.test(ent.name) && !hasRegionalChildren) {
        const regionFiles = await readJsonDir(subdir);
        if (Object.keys(regionFiles).length) regions[ent.name] = regionFiles;
      } else {
        const profRegions = {};
        const profFlat = {};
        for (const sub of subs) {
          if (sub.isDirectory() && regionRe.test(sub.name)) {
            const regDir = path.join(subdir, sub.name);
            const regFiles = await readJsonDir(regDir);
            if (Object.keys(regFiles).length) profRegions[sub.name] = regFiles;
          } else if (sub.isDirectory() && !sub.name.startsWith('.')) {
            throw new Error(nestedError);
          } else if (sub.isFile() && sub.name.endsWith('.json')) {
            await readJsonFile(path.join(subdir, sub.name), sub.name, profFlat);
          }
        }
        if (Object.keys(profRegions).length || Object.keys(profFlat).length) {
          profiles[ent.name] = { regions: profRegions, files: profFlat };
        }
      }
    } else if (ent.isFile() && ent.name.endsWith('.json')) {
      await readJsonFile(path.join(dir, ent.name), ent.name, flatFiles);
    }
  }

  if (Object.keys(profiles).length && Object.keys(regions).length) {
    throw new Error('Multiple export layouts found. Select a single profile or regional export folder.');
  }
  if (Object.keys(profiles).length) {
    return { _structure: 'multi-profile', profiles, files: flatFiles };
  }
  if (Object.keys(regions).length) {
    return { _structure: 'multi-region', regions, files: flatFiles };
  }
  return { _structure: 'flat', files: flatFiles };
});

// ── IPC: AWS CLI Scan ─────────────────────────────────────────────

// OPTIMIZED: Cache AWS CLI check result with 60s TTL, use async exec to avoid blocking main process
let _awsCliCached = null;
let _awsCliCacheTime = 0;
const AWS_CLI_CACHE_TTL = 60000;
async function checkAwsCli() {
  if (_awsCliCached !== null && (Date.now() - _awsCliCacheTime) < AWS_CLI_CACHE_TTL) return _awsCliCached;
  try {
    const locator = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'where.exe') : '/usr/bin/which';
    await execFileAsync(locator, ['aws'], { env: scanEnvironment(), windowsHide: true });
    _awsCliCached = true;
    _awsCliCacheTime = Date.now();
  } catch {
    _awsCliCached = false;
    _awsCliCacheTime = 0; // don't cache failures / retry next time
  }
  return _awsCliCached;
}

ipcMain.handle('aws:check-cli', async () => await checkAwsCli());

function safeSend(sender, channel, data) {
  if (sender && !sender.isDestroyed()) sender.send(channel, data);
}

function isAllowedExternalUrl(rawUrl) {
  try {
    if (rawUrl === 'https://awscli.amazonaws.com/AWSCLIV2-User.msi' ||
        rawUrl === 'https://learn.microsoft.com/en-us/powershell/scripting/install/install-powershell-on-windows') return true;
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_EXTERNAL_HOSTS.has(host) || [...ALLOWED_EXTERNAL_HOSTS].some((allowed) => host.endsWith('.' + allowed));
  } catch {
    return false;
  }
}

function scanEnvironment() {
  const env = { ...process.env, AWS_DEFAULT_OUTPUT: 'json', AWS_PAGER: '', AWS_CLI_AUTO_PROMPT: 'off' };
  if (process.platform !== 'win32') env.PATH = [env.PATH, '/usr/local/bin', '/opt/homebrew/bin'].filter(Boolean).join(path.delimiter);
  return env;
}

function scanCommand(profile, region, outDir) {
  const windows = process.platform === 'win32';
  const scriptName = windows ? 'export-aws-data.ps1' : 'export-aws-data.sh';
  const scriptRoot = app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked') : __dirname;
  const script = path.join(scriptRoot, 'scripts', scriptName);
  const args = windows ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', script, '-OutputDir', outDir]
    : ['bash', script, '-o', outDir];
  if (profile) args.push(windows ? '-AwsProfile' : '-p', profile);
  if (region) args.push(windows ? '-Region' : '-r', region);
  return { command: windows ? 'pwsh.exe' : '/usr/bin/env', args };
}

async function readScanFiles(outDir) {
  const files = {};
  let collectionLog;
  let bytes = 0;
  const entries = (await fsp.readdir(outDir, {withFileTypes: true})).filter(e => e.isFile() && e.name.endsWith('.json'));
  if (entries.length > MAX_IMPORT_FILES) throw new Error('Inventory exceeds the file count limit.');
  for (const entry of entries) {
    const file = path.join(outDir, entry.name);
    const stat = await fsp.stat(file);
    bytes += stat.size;
    if (stat.size > MAX_JSON_FILE_SIZE || bytes > MAX_IMPORT_BYTES) throw new Error('Inventory exceeds the import size limit.');
    const content = await fsp.readFile(file, 'utf8');
    const value = JSON.parse(content);
    if (entry.name === '_export-log.json') {
      const records = Array.isArray(value) ? value : [value];
      const failed = records.filter(record => !record || !['OK','EMPTY'].includes(record.status)).length;
      collectionLog = records;
      if (failed) throw new Error(failed + ' inventory call(s) failed. The current map was preserved.');
    } else files[entry.name] = content;
  }
  if (!Object.keys(files).length) throw new Error('No inventory files were collected. The current map was preserved.');
  if (!collectionLog?.length) throw new Error('No collection log was returned. The current map was preserved.');
  return {files, collectionLog};
}

function runAccessCommand(args, options) {
  if (process.platform !== 'win32') return execFileAsync('aws', args, options);
  const root = app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked') : __dirname;
  const helper = path.join(root, 'scripts', 'check-aws-access.ps1');
  return execFileAsync('pwsh.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', helper, ...args], options);
}

ipcMain.handle('aws:profiles', async () => {
  try {
    const {stdout} = await runAccessCommand(['configure','list-profiles'], {
      env: scanEnvironment(), timeout:10000, windowsHide:true
    });
    const {validProfile} = require('./scan-access.cjs');
    return stdout.split(/\r?\n/).filter(name => validProfile.test(name));
  } catch {
    return [];
  }
});
ipcMain.handle('aws:identity', async (event, input) => {
  if (!await checkAwsCli()) return {error:'AWS CLI not found. Install AWS CLI v2 and restart Mapper.'};
  return require('./scan-access.cjs').check(event.sender, input, scanEnvironment(), runAccessCommand);
});
ipcMain.on('aws:identity:discard', event => require('./scan-access.cjs').discard(event.sender));

ipcMain.handle('aws:scan', async (event, { profile, region, guided }) => {
  const scan = guided ? require('./scan-access.cjs').consume(event.sender, {profile, region}) : null;
  if (guided && !scan) {
    safeSend(event.sender, 'aws:scan:error', 'Account check expired. Check the account again.');
    return;
  }
  const requestId = ++scanRequestId;
  // Kill any existing scan before starting a new one
  if (activeScan) {
    activeScan.kill('SIGTERM');
    activeScan = null;
  }

  const hasCli = await checkAwsCli();
  if (requestId !== scanRequestId) return;
  if (!hasCli) {
    safeSend(event.sender, 'aws:scan:error', 'AWS CLI not found. Install it from https://aws.amazon.com/cli/');
    return;
  }

  // Validate inputs to prevent command injection
  if (profile && (typeof profile !== 'string' || !PROFILE_NAME.test(profile) || profile === '.' || profile === '..')) {
    safeSend(event.sender, 'aws:scan:error', 'Invalid profile name. Use letters, numbers, dots, hyphens, or underscores.');
    return;
  }
  if (region && (typeof region !== 'string' || !REGION_NAME.test(region))) {
    safeSend(event.sender, 'aws:scan:error', 'Invalid region name. Use letters, numbers, or hyphens.');
    return;
  }

  let outDir;
  try {
    outDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'aws-mapper-scan-'));
  } catch (error) {
    if (requestId === scanRequestId) safeSend(event.sender, 'aws:scan:error', 'Cannot create scan directory: ' + error.message);
    return;
  }
  if (requestId !== scanRequestId) return;
  const { command, args } = scanCommand(profile, region, outDir);
  const proc = spawn(command, args, { cwd: outDir, env: scan?.env || scanEnvironment(), windowsHide: true });

  activeScan = proc;

  proc.stdout.on('data', (data) => {
    if (requestId !== scanRequestId || activeScan !== proc) return;
    const text = data.toString();
    safeSend(event.sender, 'aws:scan:progress', text);
  });

  proc.stderr.on('data', (data) => {
    if (requestId !== scanRequestId || activeScan !== proc) return;
    safeSend(event.sender, 'aws:scan:progress', '[stderr] ' + data.toString());
  });

  proc.on('close', async (code) => {
    if (requestId !== scanRequestId || activeScan !== proc) return;
    activeScan = null;
    if (code === 0) {
      try {
        const inventory = await readScanFiles(outDir);
        if (requestId === scanRequestId) safeSend(event.sender, 'aws:scan:complete', { code, ...inventory });
      } catch (error) {
        if (requestId === scanRequestId) safeSend(event.sender, 'aws:scan:error', error.message + ' Output: ' + outDir);
      }
    } else {
      safeSend(event.sender, 'aws:scan:error', 'Scan exited with code ' + code);
    }
  });

  proc.on('error', (err) => {
    if (requestId !== scanRequestId || activeScan !== proc) return;
    scanRequestId++;
    activeScan = null;
    const message = process.platform === 'win32' && err.code === 'ENOENT'
      ? 'PowerShell 7 (pwsh.exe) was not found. Install PowerShell 7 and restart the app.' : err.message;
    safeSend(event.sender, 'aws:scan:error', message);
  });
});

ipcMain.on('aws:scan:abort', () => {
  scanRequestId++;
  if (activeScan) {
    activeScan.kill('SIGTERM');
    activeScan = null;
  }
});

// ── IPC: Export with native dialog ────────────────────────────────

ipcMain.handle('file:export', async (event, { data, defaultName, filters }) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Export',
    defaultPath: defaultName,
    filters: filters || [{ name: 'All Files', extensions: ['*'] }]
  });
  if (result.canceled || !result.filePath) return null;
  if (Buffer.isBuffer(data) || ArrayBuffer.isView(data)) {
    await fsp.writeFile(result.filePath, Buffer.from(data));
  } else {
    await fsp.writeFile(result.filePath, data, 'utf8');
  }
  return result.filePath;
});

// ── Auto-Update ───────────────────────────────────────────────────

let _updateNotified = false;

function setupAutoUpdater() {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('update-available', (info) => {
    if (!_updateNotified) {
      _updateNotified = true;
      mainWindow?.webContents.send('update:available', {
        version: info.version,
        currentVersion: app.getVersion()
      });
    }
  });

  autoUpdater.on('download-progress', (progress) => {
    mainWindow?.webContents.send('update:download-progress', {
      percent: Math.round(progress.percent)
    });
  });

  autoUpdater.on('update-downloaded', () => {
    mainWindow?.webContents.send('update:downloaded');
  });

  autoUpdater.on('error', () => {
    _updateNotified = false;
    mainWindow?.webContents.send('update:error');
  });
}

async function checkForUpdates(manual = false) {
  if (!autoUpdater) {
    if (manual && mainWindow) return dialog.showMessageBox(mainWindow, {
      type: 'info', title: 'Updating AWS Mapper', message: updateLimitation()
    });
    return;
  }
  try {
    const result = await autoUpdater.checkForUpdates();
    if (manual && mainWindow && result?.isUpdateAvailable === false) {
      return dialog.showMessageBox(mainWindow, {
        type: 'info', title: 'No Updates',
        message: `You're on the latest version (v${app.getVersion()}).`
      });
    }
  } catch (error) {
    console.warn('Update check failed:', error.message);
  }
}

ipcMain.on('update:download', () => {
  autoUpdater?.downloadUpdate().catch(error => console.warn('Update download failed:', error.message));
});

ipcMain.on('update:install', () => {
  autoUpdater?.quitAndInstall(false, true);
});

// ── Navigation Guards ─────────────────────────────────────────────

const appOrigin = 'file://' + __dirname + '/';
app.on('web-contents-created', (event, contents) => {
  contents.on('will-navigate', (ev, url) => {
    if (!url.startsWith(appOrigin)) ev.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) shell.openExternal(url);
    else console.warn('Blocked external navigation:', url);
    return { action: 'deny' };
  });
});

// ── App Lifecycle ─────────────────────────────────────────────────

app.whenReady().then(() => {
  if (process.platform === 'darwin') {
    app.dock.setIcon(path.join(__dirname, 'build', 'icon.png'));
  }
  buildMenu();
  createWindow();
  if (!updateLimitation()) {
    autoUpdater = require('electron-updater').autoUpdater;
    setupAutoUpdater();
    setTimeout(checkForUpdates, 5000);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Handle .awsmap file open (macOS: double-click file, drag to dock icon)
let _pendingOpenFile = null;
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (mainWindow && !mainWindow.webContents.isLoading()) {
    fsp.readFile(filePath, 'utf8').then(content => {
      mainWindow.webContents.send('file:opened', content);
    }).catch(e => { console.warn('file:opened - failed to read:', e.message); });
  } else {
    _pendingOpenFile = filePath;
  }
});
