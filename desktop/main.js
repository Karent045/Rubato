/**
 * Rubato for Windows: the web app in its own window (no browser UI), same account as in Telegram.
 * Media keys work through the page's Media Session. External links (Telegram, original tracks) open in the system.
 */
const { app, BrowserWindow, shell, Menu, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');

const APP_URL = process.env.RUBATO_URL || 'https://my-tg-bot-hblz.onrender.com';
const APP_HOST = new URL(APP_URL).host;
const stateFile = () => path.join(app.getPath('userData'), 'window.json');

app.setAppUserModelId('app.rubato.desktop');
nativeTheme.themeSource = 'dark';
// one Rubato at a time: a second launch focuses the existing window
if (!app.requestSingleInstanceLock()) app.quit();

let win = null;

function loadBounds() { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return { width: 1280, height: 820 }; } }
function saveBounds() { try { if (win && !win.isMinimized()) fs.writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch { /* */ } }

function isInternal(url) { try { return new URL(url).host === APP_HOST; } catch { return false; } }

function create() {
  const b = loadBounds();
  win = new BrowserWindow({
    ...b, minWidth: 380, minHeight: 600, show: false, title: 'Rubato', backgroundColor: '#0a0507',
    icon: path.join(__dirname, 'build', 'icon.png'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, partition: 'persist:rubato', backgroundThrottling: false },
  });
  Menu.setApplicationMenu(null);
  if (b.maximized) win.maximize();
  // identify the desktop app to the site (it hides the browser-only login widget)
  win.webContents.setUserAgent(win.webContents.getUserAgent().replace(/Electron\/\S+\s?/, '') + ' RubatoDesktop/' + app.getVersion());
  win.once('ready-to-show', () => win.show());
  ['resize', 'move', 'close'].forEach((e) => win.on(e, saveBounds));

  // links: the app stays inside, everything else (t.me, soundcloud.com…) goes to the system / Telegram app
  win.webContents.setWindowOpenHandler(({ url }) => { if (isInternal(url)) { win.loadURL(url); } else shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!isInternal(url) && !url.startsWith('file:')) { e.preventDefault(); shell.openExternal(url); } });

  // no connection / server waking up (free Render instances sleep): friendly screen that retries by itself
  win.webContents.on('did-fail-load', (_e, code, _desc, url, isMain) => {
    if (!isMain || code === -3) return;     // -3 = aborted (normal during redirects)
    win.loadFile(path.join(__dirname, 'offline.html'), { query: { url: url || APP_URL } });
  });
  win.loadURL(APP_URL);
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(create);
app.on('window-all-closed', () => app.quit());
