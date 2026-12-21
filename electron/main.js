// Electron 主进程：打开 www/index.html，数据由页面自己的 localStorage 保存
const { app, BrowserWindow, Menu, shell, ipcMain, net, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { normalizeDigest, verifyFileDigest } = require('./update-verify');
const Core = require('../www/js/core.js');
const exitProbe = require('./exit-probe.js');

// 旧版本（≤ 1.0.0）的 userData 目录按 package name 名为 node-yml-config-tool；
// 1.1.0 增加 app.setName('Clash YML 配置工具') 后目录变成「Clash YML 配置工具」，
// 导致升级后 localStorage 路径变化、旧版本地数据「丢失」。这里固定回旧目录，
// 并在旧目录没有存储数据时把 1.1.0 新目录的数据（若有）复制过来，避免新用户数据丢失。
(function ensureStableUserData() {
  let appData = '';
  try { appData = app.getPath('appData'); } catch (e) { return; }
  if (!appData) return;
  const legacyDir = path.join(appData, 'node-yml-config-tool');
  const renamedDir = path.join(appData, 'Clash YML 配置工具');
  const hasStorage = (dir) => {
    try { return fs.existsSync(path.join(dir, 'Local Storage', 'leveldb')); } catch (e) { return false; }
  };
  let userDataDir = legacyDir;
  if (!hasStorage(legacyDir) && hasStorage(renamedDir)) {
    try {
      fs.mkdirSync(legacyDir, { recursive: true });
      fs.cpSync(renamedDir, legacyDir, { recursive: true });
    } catch (e) {
      // 复制失败时退回使用 1.1.0 的目录，至少不丢当前数据
      userDataDir = renamedDir;
    }
  }
  app.setName('Clash YML 配置工具');
  app.setPath('userData', userDataDir);
})();
if (process.platform === 'win32') app.setAppUserModelId('com.nodeyml.configtool');

// 节点出口实测：用本机 Clash/mihomo 内核临时加载该节点，实际访问 IP 归属地接口，
// 解决 Cloudflare 前置（WARP / 中转）节点仅凭域名解析无法判断真实出口国家的问题。
function sanitizeProbeNode(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const type = String(raw.type || '').toLowerCase();
  const server = String(raw.server || '').trim();
  const port = Number(raw.port);
  if (['vless', 'vmess', 'trojan', 'ss', 'hysteria2', 'tuic', 'anytls'].indexOf(type) === -1) return null;
  if (!server || !(port > 0 && port <= 65535)) return null;
  const details = {};
  const d = raw.details && typeof raw.details === 'object' ? raw.details : {};
  Object.keys(d).forEach(function (k) {
    const v = d[k];
    if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ||
      (Array.isArray(v) && v.every(function (x) { return typeof x === 'string' || typeof x === 'number'; }))) {
      details[k] = v;
    }
  });
  return {
    groupName: String(raw.groupName || 'PROBE').slice(0, 80),
    location: String(raw.location || '').slice(0, 80),
    type: type, server: server, port: port, details: details
  };
}
ipcMain.handle('probe-exit', async (event, raw) => {
  try {
    const node = sanitizeProbeNode(raw);
    if (!node) return { ok: false, code: 'BAD_NODE', error: '节点信息不完整' };
    const nodeName = Core.buildNodeName(node);
    const nodeYaml = Core.nodeYaml(node);
    return await exitProbe.probeExit({ nodeYaml: nodeYaml, nodeName: nodeName });
  } catch (e) {
    return { ok: false, code: 'PROBE_FAIL', error: (e && e.message) || String(e) };
  }
});
// 页面「解析订阅 / 检测订阅」拉取订阅链接用：主进程发请求不受浏览器跨域限制。
// 先按传入 UA 拉取；失败时依次换 Clash / v2rayN UA 重试（部分订阅站屏蔽 clash.meta 或按 UA 返回不同格式）。
ipcMain.handle('fetch-text', async (event, url, headers) => {
  const baseHeaders = Object.assign({}, headers || {});
  const given = baseHeaders['User-Agent'] || baseHeaders['user-agent'];
  delete baseHeaders['User-Agent'];
  delete baseHeaders['user-agent'];
  const uas = [];
  if (given) uas.push(given);
  ['Clash/1.18.0', 'v2rayN/6.0'].forEach(function (ua) { if (uas.indexOf(ua) === -1) uas.push(ua); });
  uas.push('');
  let lastErr = null;
  for (const ua of uas) {
    try {
      const h = Object.assign({}, baseHeaders);
      if (ua) h['User-Agent'] = ua;
      const res = await net.fetch(String(url), { headers: h });
      // 订阅站的流量余量在响应头里；正文之外一并返回给页面，用于生成订阅链接时透传
      if (res.ok) return { text: await res.text(), userinfo: res.headers.get('subscription-userinfo') || '' };
      lastErr = new Error('HTTP ' + res.status);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('fetch failed');
});

// ---------------------------------------------------------------------------
// 软件内更新：下载新版安装包并打开安装程序（exe 打开后退出本应用让安装继续）。
// 安装包保存到系统默认下载目录（app.getPath('downloads')，与浏览器下载位置一致）：
// 同名、大小一致且 SHA-256 与发布页 asset.digest 一致的已存在文件跳过重复下载；
// 下载先写 .part，校验通过后才改名为正式文件并启动安装，缺失/不匹配的 digest
// 一律拒绝启动安装（由页面回退到 Releases 下载页）；日志写 userData/updates/update.log。
// ---------------------------------------------------------------------------
function downloadsDir() {
  let dir;
  try { dir = app.getPath('downloads'); } catch (e) { dir = ''; }
  if (!dir) dir = path.join(app.getPath('home'), 'Downloads');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
  return dir;
}
function updateLogDir() {
  const dir = path.join(app.getPath('userData'), 'updates');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
  return dir;
}
function updateLog(line) {
  try { fs.appendFileSync(path.join(updateLogDir(), 'update.log'), new Date().toISOString() + ' ' + line + '\n'); } catch (e) {}
}
function downloadedFile(filename, size, digest) {
  const safe = path.basename(String(filename || ''));
  const expected = normalizeDigest(digest);
  if (!safe || !(Number(size) > 0) || !expected) return null;
  const dest = path.join(downloadsDir(), safe);
  try {
    const st = fs.statSync(dest);
    if (!st.isFile() || st.size !== Number(size)) return null;
    const v = verifyFileDigest(dest, digest);
    if (v.ok) return dest;
    updateLog('existing file sha256 mismatch ' + safe + ' expected=' + v.expected + ' actual=' + v.actual);
  } catch (e) {}
  return null;
}

ipcMain.handle('update-downloaded', async (event, filename, size, digest) => {
  return { downloaded: !!downloadedFile(filename, size, digest), dir: downloadsDir() };
});

ipcMain.handle('open-update-folder', async () => {
  await shell.openPath(downloadsDir());
  return { ok: true };
});

ipcMain.handle('download-update', async (event, url, filename, size, digest) => {
  const safe = path.basename(String(filename || 'update.bin'));
  const expected = normalizeDigest(digest);
  if (!expected) {
    updateLog('update rejected: missing or invalid sha256 digest for ' + safe);
    throw new Error('missing or invalid sha256 digest');
  }
  const dest = path.join(downloadsDir(), safe);
  const part = dest + '.part';
  let reused = false;
  if (downloadedFile(safe, size, digest)) {
    reused = true;
    updateLog('reuse existing ' + safe + ' (sha256 verified, ' + Number(size) + ' bytes), skip download');
    event.sender.send('update-progress', 100);
  } else {
    updateLog('download start ' + safe + ' (expect sha256:' + expected + ')');
    const res = await net.fetch(String(url));
    if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
    const total = Number(res.headers.get('content-length') || 0);
    try { fs.unlinkSync(part); } catch (e) {}
    const file = fs.createWriteStream(part);
    const reader = res.body.getReader();
    let got = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        got += chunk.value.length;
        file.write(Buffer.from(chunk.value));
        event.sender.send('update-progress', total > 0 ? Math.floor((got / total) * 100) : -1);
      }
    } catch (e) {
      file.destroy();
      try { fs.unlinkSync(part); } catch (e2) {}
      throw e;
    }
    await new Promise((resolve, reject) => { file.end((err) => (err ? reject(err) : resolve())); });
    const verified = verifyFileDigest(part, digest);
    if (!verified.ok) {
      try { fs.unlinkSync(part); } catch (e) {}
      updateLog('download sha256 mismatch ' + safe + ' expected=' + verified.expected + ' actual=' + verified.actual);
      throw new Error('update sha256 mismatch');
    }
    try { fs.unlinkSync(dest); } catch (e) {}
    fs.renameSync(part, dest);
    updateLog('download done ' + safe + ' (' + got + ' bytes), sha256 verified');
  }
  if (process.platform === 'win32' && safe.endsWith('.exe')) {
    // 启动安装程序后本应用稍候退出：安装程序要替换本应用的文件，
    // 本应用先退干净才不会弹「无法关闭本应用」；UAC 确认框出现的
    // 间隔正好让本应用有时间退出。
    launchInstaller(dest, /setup\.exe$/i.test(safe));
    setTimeout(() => app.quit(), 1500);
  } else {
    await shell.openPath(dest);
    if (safe.endsWith('.exe')) setTimeout(() => app.quit(), 1500);
  }
  return { ok: true, reused: reused };
});

// 启动安装程序：用 shell.openPath（等同于在资源管理器里双击，走系统
// ShellExecute）——安装包清单要求管理员时系统自动弹 UAC，不需要区分
// 是否提权，也完全不经过 PowerShell。openPath 报错才退回 cmd 延迟启动；
// 每一步都写 update.log，出问题仍可定位。
function launchInstaller(filePath, elevate) {
  updateLog('installer launch via openPath ' + path.basename(filePath));
  shell.openPath(filePath).then((err) => {
    if (err) {
      updateLog('openPath failed: ' + err + ', fallback to cmd launch');
      launchDelayedPlain(filePath);
    } else {
      updateLog('openPath ok ' + path.basename(filePath));
    }
  }).catch((e) => {
    updateLog('openPath error: ' + (e && e.message) + ', fallback to cmd launch');
    launchDelayedPlain(filePath);
  });
}

// 用 cmd + ping 做约 2 秒延迟后普通启动（timeout 命令在输入被重定向时会报错，故用 ping 计时）
function launchDelayedPlain(filePath) {
  try {
    const { spawn } = require('child_process');
    const child = spawn('cmd.exe', ['/c', 'ping -n 3 127.0.0.1 >nul & start "" "' + String(filePath) + '"'], { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => { shell.openPath(filePath); });
    child.unref();
  } catch (e) {
    shell.openPath(filePath);
  }
}

// ---------------------------------------------------------------------------
// 桌面窗口：记忆大小/位置/最大化；单实例；保持自定义顶栏简洁（隐藏原生菜单栏，
// 但保留编辑/视图快捷键菜单）；外链系统浏览器打开；禁止页面内跳转与打包后的调试快捷键。
// ---------------------------------------------------------------------------
function windowStateFile() {
  return path.join(app.getPath('userData'), 'window-state.json');
}
function loadWindowState() {
  const def = { width: 1360, height: 900, maximized: false };
  try {
    const s = JSON.parse(fs.readFileSync(windowStateFile(), 'utf8'));
    if (!s || typeof s !== 'object') return def;
    return {
      width: Math.max(960, Math.min(Number(s.width) || def.width, 4096)),
      height: Math.max(640, Math.min(Number(s.height) || def.height, 2400)),
      x: typeof s.x === 'number' && isFinite(s.x) ? s.x : undefined,
      y: typeof s.y === 'number' && isFinite(s.y) ? s.y : undefined,
      maximized: !!s.maximized
    };
  } catch (e) { return def; }
}
function saveWindowState(win) {
  try {
    if (!win || win.isDestroyed()) return;
    const b = win.getNormalBounds();
    fs.writeFileSync(windowStateFile(), JSON.stringify({
      width: b.width, height: b.height, x: b.x, y: b.y, maximized: win.isMaximized()
    }));
  } catch (e) { /* 忽略写入失败 */ }
}
function stateIsVisible(saved, width, height) {
  if (typeof saved.x !== 'number' || typeof saved.y !== 'number') return false;
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return saved.x < a.x + a.width - 80 && saved.x + width > a.x + 80 && saved.y >= a.y - 20 && saved.y < a.y + a.height - 80;
  });
}
function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [];
  if (isMac) {
    template.push({
      label: app.name,
      submenu: [
        { role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' }, { role: 'quit' }
      ]
    });
  }
  template.push({
    label: '编辑',
    submenu: [
      { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }
    ]
  });
  const viewMenu = [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }];
  if (!app.isPackaged) {
    viewMenu.push({ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' });
  }
  template.push({ label: '视图', submenu: viewMenu });
  template.push({
    label: '窗口',
    submenu: isMac
      ? [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }]
      : [{ role: 'minimize' }, { role: 'close' }]
  });
  template.push({
    label: '帮助',
    submenu: [
      { label: 'GitHub 仓库', click: () => shell.openExternal('https://github.com/Vardven/node-yml-config-tool') },
      { label: '发布页 / 检查更新', click: () => shell.openExternal('https://github.com/Vardven/node-yml-config-tool/releases/latest') }
    ]
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const saved = loadWindowState();
  const winOpts = {
    width: saved.width,
    height: saved.height,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#eef3fa',
    title: 'Clash YML 配置工具',
    icon: path.join(__dirname, '..', 'www', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  };
  if (stateIsVisible(saved, saved.width, saved.height)) { winOpts.x = saved.x; winOpts.y = saved.y; }
  const win = new BrowserWindow(winOpts);
  // Windows / Linux 隐藏原生菜单栏，保持顶部自定义栏简洁；快捷键仍由菜单加速键提供
  if (process.platform !== 'darwin') win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => {
    win.show();
    if (saved.maximized) win.maximize();
  });
  win.on('close', () => saveWindowState(win));
  // 页面里的 GitHub 等外链用系统浏览器打开，不在软件窗口里跳转
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // 阻止页面被导航到其它地址（外链交给系统浏览器）
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });
  // 打包后禁用调试快捷键（F12 / Ctrl+Shift+I / Cmd+Opt+I）
  win.webContents.on('before-input-event', (event, input) => {
    if (!app.isPackaged) return;
    const key = String(input.key || '').toLowerCase();
    if (key === 'f12' || (input.control && input.shift && key === 'i') || (input.meta && input.alt && key === 'i')) {
      event.preventDefault();
    }
  });
  win.loadFile(path.join(__dirname, '..', 'www', 'index.html'));
  return win;
}

// 单实例：重复启动时聚焦已有窗口，避免多窗口写同一份本地数据
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });
  app.whenReady().then(() => {
    buildMenu();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
