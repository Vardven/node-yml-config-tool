// Electron 主进程：打开 www/index.html，数据由页面自己的 localStorage 保存
const { app, BrowserWindow, Menu, shell, ipcMain, net } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { normalizeDigest, verifyFileDigest } = require('./update-verify');

// 页面「解析订阅」拉取订阅链接用：主进程发请求不受浏览器跨域限制，也能带 User-Agent
ipcMain.handle('fetch-text', async (event, url, headers) => {
  const res = await net.fetch(url, { headers: headers || {} });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return await res.text();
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
// 是否提权，也完全不经过 PowerShell。v1.0.31 曾用 ps1 脚本启动，真机
// 日志（update.log）证明三次尝试脚本一次都没执行（只有主进程的
// scheduled 行、从来没有脚本的运行行），疑为执行策略或安全软件拦截，
// 在用户机器上无法排除，故 v1.0.35 起弃用。openPath 报错才退回 cmd
// 延迟启动。每一步都写 update.log，出问题仍可定位。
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

function createWindow() {
  const win = new BrowserWindow({
    width: 1100,
    height: 800,
    minWidth: 360,
    minHeight: 560,
    title: 'Clash YML 配置工具',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  Menu.setApplicationMenu(null);
  // 页面里的 GitHub 等外链用系统浏览器打开，不在软件窗口里跳转
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  win.loadFile(path.join(__dirname, '..', 'www', 'index.html'));
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
