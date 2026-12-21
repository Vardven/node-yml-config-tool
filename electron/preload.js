// 预加载脚本：向页面暴露主进程的原生能力
// - nativeFetch：「解析订阅」拉订阅链接（绕过跨域限制），返回 { text, userinfo }
// - nativeProbeExit：桌面端通过本机 Clash/mihomo 内核实测节点出口国家
// - nativeUpdate / onUpdateProgress / nativePlatform：软件内更新
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nativeFetch', function (url, headers) {
  return ipcRenderer.invoke('fetch-text', url, headers);
});
contextBridge.exposeInMainWorld('nativeProbeExit', function (node) {
  return ipcRenderer.invoke('probe-exit', node);
});

contextBridge.exposeInMainWorld('nativeUpdate', function (url, filename, size, digest) {
  return ipcRenderer.invoke('download-update', url, filename, size, digest);
});
contextBridge.exposeInMainWorld('nativeUpdateDownloaded', function (filename, size, digest) {
  return ipcRenderer.invoke('update-downloaded', filename, size, digest);
});
contextBridge.exposeInMainWorld('nativeOpenUpdateFolder', function () {
  return ipcRenderer.invoke('open-update-folder');
});
contextBridge.exposeInMainWorld('onUpdateProgress', function (cb) {
  ipcRenderer.on('update-progress', function (event, pct) { cb(pct); });
});
contextBridge.exposeInMainWorld('nativePlatform', {
  platform: process.platform,
  arch: process.arch,
  isPortable: !!process.env.PORTABLE_EXECUTABLE_PATH
});
