// Electron 主进程：打开 www/index.html，数据由页面自己的 localStorage 保存
const { app, BrowserWindow, Menu, shell, ipcMain, net } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

// 页面「解析订阅」拉取订阅链接用：主进程发请求不受浏览器跨域限制，也能带 User-Agent
ipcMain.handle('fetch-text', async (event, url, headers) => {
  const res = await net.fetch(url, { headers: headers || {} });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return await res.text();
});

// ---------------------------------------------------------------------------
// 软件内更新：下载新版安装包并打开安装程序（exe 打开后退出本应用让安装继续）。
// 安装包放在 userData/updates 持久目录（不用临时目录）：同名且大小一致的
// 文件已存在时跳过重复下载、直接安装。下载与启动都写 update.log，更新出
// 问题时能查到卡在哪一步，而不是像旧版那样静默失败、无迹可寻。
// ---------------------------------------------------------------------------
function updatesDir() {
  const dir = path.join(app.getPath('userData'), 'updates');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
  return dir;
}
function updateLog(line) {
  try { fs.appendFileSync(path.join(updatesDir(), 'update.log'), new Date().toISOString() + ' ' + line + '\n'); } catch (e) {}
}
function downloadedFile(filename, size) {
  const safe = path.basename(String(filename || ''));
  if (!safe || !(Number(size) > 0)) return null;
  const dest = path.join(updatesDir(), safe);
  try {
    const st = fs.statSync(dest);
    if (st.isFile() && st.size === Number(size)) return dest;
  } catch (e) {}
  return null;
}

ipcMain.handle('update-downloaded', async (event, filename, size) => {
  return { downloaded: !!downloadedFile(filename, size), dir: updatesDir() };
});

ipcMain.handle('open-update-folder', async () => {
  await shell.openPath(updatesDir());
  return { ok: true };
});

ipcMain.handle('download-update', async (event, url, filename, size) => {
  const safe = path.basename(String(filename || 'update.bin'));
  const dest = path.join(updatesDir(), safe);
  let reused = false;
  if (downloadedFile(safe, size)) {
    reused = true;
    updateLog('reuse existing ' + safe + ' (' + Number(size) + ' bytes), skip download');
    event.sender.send('update-progress', 100);
  } else {
    updateLog('download start ' + safe);
    const res = await net.fetch(String(url));
    if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
    const total = Number(res.headers.get('content-length') || 0);
    const file = fs.createWriteStream(dest);
    const reader = res.body.getReader();
    let got = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      got += chunk.value.length;
      file.write(Buffer.from(chunk.value));
      event.sender.send('update-progress', total > 0 ? Math.floor((got / total) * 100) : -1);
    }
    await new Promise((resolve, reject) => { file.end((err) => (err ? reject(err) : resolve())); });
    updateLog('download done ' + safe + ' (' + got + ' bytes)');
  }
  if (process.platform === 'win32' && safe.endsWith('.exe')) {
    // 安装程序延迟约 2 秒再启动、本应用先退出：否则安装程序启动太快、
    // 本应用还没退干净时它去结束进程会失败，弹「无法关闭本应用」让用户手动关。
    // 安装版（setup）同时提权启动（弹 UAC），保证有权限写入安装目录。
    launchInstaller(dest, /setup\.exe$/i.test(safe));
    setTimeout(() => app.quit(), 800);
  } else {
    await shell.openPath(dest);
    if (safe.endsWith('.exe')) setTimeout(() => app.quit(), 1500);
  }
  return { ok: true, reused: reused };
});

// 延迟启动安装程序（与本应用进程脱离，本应用退出后它仍会执行）。
// 写成 PowerShell 脚本文件执行，避免命令行拼引号出错；提权启动失败
// （如 UAC 提示被取消）时脚本内自动退回普通启动——安装程序自身需要
// 权限时会再弹自己的提权。脚本会往 update.log 留一行痕迹，事后能区分
// 「启动器根本没跑」与「启动器跑了但安装没起来」。脚本带 BOM 写出，
// 防止路径含中文时 PowerShell 5.1 按 ANSI 误读。
function launchInstaller(filePath, elevate) {
  const dir = updatesDir();
  const esc = (s) => String(s).replace(/'/g, "''");
  const lines = [
    'Start-Sleep -Seconds 2',
    "Add-Content -LiteralPath '" + esc(path.join(dir, 'update.log')) + "' -Value ((Get-Date).ToString('s') + ' launcher ran for " + esc(path.basename(filePath)) + "')"
  ];
  if (elevate) {
    lines.push("try { Start-Process -FilePath '" + esc(filePath) + "' -Verb RunAs -ErrorAction Stop } catch { try { Start-Process -FilePath '" + esc(filePath) + "' -ErrorAction Stop } catch { } }");
  } else {
    lines.push("try { Start-Process -FilePath '" + esc(filePath) + "' -ErrorAction Stop } catch { }");
  }
  try {
    const script = path.join(dir, 'launch-update.ps1');
    fs.writeFileSync(script, '﻿' + lines.join('\r\n') + '\r\n', 'utf8');
    const { spawn } = require('child_process');
    const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => { updateLog('powershell spawn failed, fallback to plain launch'); launchDelayedPlain(filePath); });
    child.unref();
    updateLog('installer launch scheduled (' + (elevate ? 'elevated' : 'plain') + ') ' + path.basename(filePath));
  } catch (e) {
    updateLog('launchInstaller error: ' + (e && e.message));
    launchDelayedPlain(filePath);
  }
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
