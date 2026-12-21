// 节点出口实测：桌面端用本机 Clash / mihomo 兼容内核（如 Clash Verge 自带的 verge-mihomo）
// 启动一个仅监听 127.0.0.1 的临时混合端口，只加载待测节点，经该节点请求 IP 归属地接口，
// 得到真实出口 IP 与国家/地区（能识别 Cloudflare 前置后面的 WARP / 中转出口）。
// 仅使用 Node 内置模块，便于在无 Electron 环境下做单元测试。
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const tls = require('tls');
const childProcess = require('child_process');

function isFile(p) {
  try { return !!p && fs.statSync(p).isFile(); } catch (e) { return false; }
}

function findCore(opts) {
  opts = opts || {};
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
  const pathApi = platform === 'win32' ? path.win32 : path.posix;
  const exe = platform === 'win32' ? '.exe' : '';
  const names = ['mihomo', 'verge-mihomo', 'verge-mihomo-alpha', 'clash-meta'];
  const candidates = [];
  ['MIHOMO_BIN', 'CLASH_META_BIN', 'CLASH_CORE_BIN'].forEach(function (k) { if (env[k]) candidates.push(String(env[k])); });
  const resDir = opts.resourcesPath || (typeof process.resourcesPath === 'string' ? process.resourcesPath : '');
  if (resDir) {
    names.forEach(function (n) {
      candidates.push(pathApi.join(resDir, 'bin', n + exe));
      candidates.push(pathApi.join(resDir, 'bin', n));
      candidates.push(pathApi.join(resDir, n + exe));
    });
  }
  if (platform === 'win32') {
    const dirs = [];
    ['ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)', 'LOCALAPPDATA'].forEach(function (k) {
      if (env[k]) dirs.push(env[k]);
    });
    const localApp = env.LOCALAPPDATA || '';
    if (localApp) dirs.push(path.win32.join(localApp, 'Programs'));
    ['C', 'D', 'E', 'F', 'G', 'H'].forEach(function (d) {
      const root = d + ':\\';
      try {
        if (!fs.existsSync(root)) return;
        dirs.push(path.win32.join(root, 'Program Files'));
        dirs.push(path.win32.join(root, 'Program Files (x86)'));
        dirs.push(root);
      } catch (e) { /* 忽略不可访问的盘符 */ }
    });
    const seen = {};
    dirs.forEach(function (d) {
      if (!d || seen[d]) return;
      seen[d] = true;
      ['Clash Verge', 'Clash Verge Rev', 'Mihomo Party'].forEach(function (appDir) {
        names.forEach(function (n) {
          candidates.push(path.win32.join(d, appDir, n + '.exe'));
          candidates.push(path.win32.join(d, appDir, 'resources', n + '.exe'));
          candidates.push(path.win32.join(d, appDir, 'resources', 'bin', n + '.exe'));
        });
      });
    });
  } else if (platform === 'darwin') {
    [
      '/Applications/Clash Verge.app/Contents/MacOS/verge-mihomo',
      '/Applications/Clash Verge.app/Contents/MacOS/verge-mihomo-alpha',
      '/Applications/Clash Verge.app/Contents/Resources/verge-mihomo',
      '/Applications/Clash Verge.app/Contents/Resources/bin/verge-mihomo',
      '/Applications/Mihomo Party.app/Contents/Resources/bin/mihomo',
      '/opt/homebrew/bin/mihomo',
      '/usr/local/bin/mihomo',
      '/opt/homebrew/bin/verge-mihomo',
      '/usr/local/bin/verge-mihomo'
    ].forEach(function (p) { candidates.push(p); });
  } else {
    ['/usr/bin/mihomo', '/usr/local/bin/mihomo', '/usr/bin/verge-mihomo', '/usr/local/bin/verge-mihomo',
      '/usr/bin/clash-meta', '/usr/local/bin/clash-meta', '/opt/clash-verge/verge-mihomo'].forEach(function (p) { candidates.push(p); });
  }
  String(env.PATH || env.Path || '').split(platform === 'win32' ? ';' : ':').forEach(function (dir) {
    if (!dir) return;
    names.forEach(function (n) {
      candidates.push(pathApi.join(dir, n + exe));
      if (platform === 'win32') candidates.push(pathApi.join(dir, n));
    });
  });
  for (let i = 0; i < candidates.length; i++) {
    if (isFile(candidates[i])) return candidates[i];
  }
  return '';
}

function getFreePort() {
  return new Promise(function (resolve, reject) {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', function () {
      const port = srv.address().port;
      srv.close(function () { resolve(port); });
    });
  });
}

function tryConnect(port, timeoutMs) {
  return new Promise(function (resolve) {
    let done = false;
    const sock = net.connect({ host: '127.0.0.1', port: port });
    const finish = function (ok) {
      if (done) return;
      done = true;
      try { sock.destroy(); } catch (e) { /* 忽略 */ }
      resolve(ok);
    };
    sock.setTimeout(timeoutMs, function () { finish(false); });
    sock.on('connect', function () { finish(true); });
    sock.on('error', function () { finish(false); });
  });
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

function httpProxyJson(proxyPort, url, timeoutMs) {
  return new Promise(function (resolve, reject) {
    let done = false;
    const req = http.request({
      host: '127.0.0.1', port: proxyPort, method: 'GET', path: url,
      headers: {
        Host: new URL(url).host,
        'User-Agent': 'node-yml-config-tool',
        Accept: 'application/json',
        Connection: 'close'
      }
    }, function (res) {
      const chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () {
        if (done) return;
        done = true;
        if (res.statusCode !== 200) return reject(new Error('HTTP ' + res.statusCode));
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch (e) { reject(new Error('invalid JSON')); }
      });
      res.on('error', function (e) { if (!done) { done = true; reject(e); } });
    });
    req.setTimeout(timeoutMs, function () { req.destroy(new Error('timeout')); });
    req.on('error', function (e) { if (!done) { done = true; reject(e); } });
    req.end();
  });
}

function decodeChunked(buf) {
  let out = '';
  let pos = 0;
  while (true) {
    const nl = buf.indexOf('\r\n', pos);
    if (nl === -1) return null;
    const size = parseInt(buf.slice(pos, nl).toString('ascii').split(';')[0].trim(), 16);
    if (!isFinite(size) || size < 0) return null;
    pos = nl + 2;
    if (size === 0) return out;
    if (buf.length < pos + size + 2) return null;
    out += buf.slice(pos, pos + size).toString('utf8');
    pos += size + 2;
  }
}

// 通过本地混合端口的 HTTP CONNECT 建立 TLS 隧道并读取一个 JSON 响应（用于 ipwho.is 兜底）
function httpsProxyJson(proxyPort, host, targetPath, timeoutMs) {
  return new Promise(function (resolve, reject) {
    let done = false;
    let socket = null;
    let tlsSock = null;
    let connectReq = null;
    let timer = null;
    function finish(err, val) {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      try { tlsSock && tlsSock.destroy(); } catch (e) { /* 忽略 */ }
      try { socket && socket.destroy(); } catch (e) { /* 忽略 */ }
      try { connectReq && connectReq.destroy(); } catch (e) { /* 忽略 */ }
      if (err) reject(err); else resolve(val);
    }
    timer = setTimeout(function () { finish(new Error('timeout')); }, timeoutMs);
    connectReq = http.request({
      host: '127.0.0.1', port: proxyPort, method: 'CONNECT',
      path: host + ':443',
      headers: { Host: host + ':443', 'User-Agent': 'node-yml-config-tool' }
    });
    connectReq.on('connect', function (res, sock) {
      if (res.statusCode !== 200) { try { sock.destroy(); } catch (e) {} return finish(new Error('CONNECT HTTP ' + res.statusCode)); }
      socket = sock;
      tlsSock = tls.connect({ socket: socket, servername: host });
      const chunks = [];
      let headerText = '';
      let headerDone = false;
      function parse() {
        const lm = /^HTTP\/1\.[01]\s+(\d+)/.exec(headerText);
        if (!lm) return finish(new Error('bad response'));
        if (lm[1] !== '200') return finish(new Error('HTTP ' + lm[1]));
        const all = Buffer.concat(chunks);
        const chunked = /transfer-encoding:\s*chunked/i.test(headerText);
        let text = null;
        if (chunked) text = decodeChunked(all);
        else {
          const cm = /content-length:\s*(\d+)/i.exec(headerText);
          if (cm) { if (all.length >= Number(cm[1])) text = all.slice(0, Number(cm[1])).toString('utf8'); }
          else text = all.toString('utf8');
        }
        if (text === null) return;
        try { finish(null, JSON.parse(text)); } catch (e) { finish(new Error('invalid JSON')); }
      }
      tlsSock.on('secureConnect', function () {
        tlsSock.write('GET ' + targetPath + ' HTTP/1.1\r\nHost: ' + host + '\r\nUser-Agent: node-yml-config-tool\r\nAccept: application/json\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n');
      });
      tlsSock.on('data', function (buf) {
        if (done) return;
        chunks.push(buf);
        if (!headerDone) {
          const all = Buffer.concat(chunks);
          const idx = all.indexOf('\r\n\r\n');
          if (idx === -1) return;
          headerDone = true;
          headerText = all.slice(0, idx).toString('utf8');
          chunks.length = 0;
          chunks.push(all.slice(idx + 4));
        }
        parse();
      });
      tlsSock.on('end', function () { if (!done) parse(); });
      tlsSock.on('error', function (e) { finish(e); });
    });
    connectReq.on('error', function (e) { finish(e); });
    connectReq.end();
  });
}

function normalizeExit(obj) {
  const code = String(obj.country_code || obj.countryCode || '').toUpperCase();
  if (!code) return null;
  return {
    ok: true,
    ip: String(obj.ip || obj.query || ''),
    countryCode: code,
    country: String(obj.country || ''),
    city: String(obj.city || '')
  };
}

function buildConfig(port, nodeYaml, nodeName) {
  return [
    'mixed-port: ' + port,
    'allow-lan: false',
    'bind-address: 127.0.0.1',
    'mode: rule',
    'log-level: silent',
    'ipv6: true',
    'proxies:',
    String(nodeYaml).replace(/\r\n/g, '\n').replace(/\n+$/, ''),
    'proxy-groups:',
    '  - name: PROBE-OUT',
    '    type: select',
    '    proxies:',
    '      - ' + JSON.stringify(String(nodeName)),
    'rules:',
    '  - MATCH,PROBE-OUT',
    ''
  ].join('\n');
}

async function probeWithCore(opts) {
  opts = opts || {};
  const corePath = opts.corePath;
  if (!isFile(corePath)) throw new Error('内核文件不存在');
  if (!opts.nodeYaml || !opts.nodeName) throw new Error('节点信息不完整');
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 15000;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yml-exit-probe-'));
  let child = null;
  let stderr = '';
  let spawnErr = '';
  try {
    const port = await getFreePort();
    const cfgPath = path.join(dir, 'config.yaml');
    fs.writeFileSync(cfgPath, buildConfig(port, opts.nodeYaml, opts.nodeName), 'utf8');
    child = childProcess.spawn(corePath, ['-d', dir, '-f', cfgPath], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.on('data', function (d) { stderr = (stderr + String(d)).slice(-1500); });
    child.on('error', function (e) { spawnErr = (e && e.message) || String(e); });
    const deadline = Date.now() + Math.min(7000, timeoutMs);
    let ready = false;
    while (Date.now() < deadline) {
      if (spawnErr) throw new Error('内核启动失败：' + spawnErr);
      if (child.exitCode !== null) throw new Error('内核启动失败' + (stderr ? '：' + stderr.trim().split(/\r?\n/).slice(-2).join(' ') : ''));
      if (await tryConnect(port, 350)) { ready = true; break; }
      await sleep(80);
    }
    if (!ready) throw new Error('内核启动超时' + (stderr ? '：' + stderr.trim().split(/\r?\n/).slice(-2).join(' ') : ''));
    let lastErr = null;
    try {
      const api = await httpProxyJson(port, 'http://ip-api.com/json/?fields=status,country,countryCode,city,query&lang=en', Math.min(6000, timeoutMs));
      const norm = api && api.status === 'success' ? normalizeExit(api) : null;
      if (norm) return norm;
      lastErr = new Error('ip-api 未返回国家');
    } catch (e) { lastErr = e; }
    try {
      const who = await httpsProxyJson(port, 'ipwho.is', '/', Math.min(7000, timeoutMs));
      const norm2 = who && who.success ? normalizeExit(who) : null;
      if (norm2) return norm2;
      lastErr = new Error('ipwho.is 未返回国家');
    } catch (e2) { lastErr = e2 || lastErr; }
    throw new Error('出口 IP 查询失败：' + ((lastErr && lastErr.message) || 'unknown'));
  } finally {
    if (child) {
      try { child.kill('SIGKILL'); } catch (e) { /* 忽略 */ }
      await sleep(120);
    }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
  }
}

let cachedCore = '';
let cachedCoreKnown = false;
function resolveCore(explicit, opts) {
  if (explicit) return explicit;
  if (cachedCoreKnown && (cachedCore === '' || isFile(cachedCore))) return cachedCore;
  cachedCore = findCore(opts) || '';
  cachedCoreKnown = true;
  return cachedCore;
}

async function probeExit(opts) {
  opts = opts || {};
  const corePath = resolveCore(opts.corePath, { env: opts.env || process.env, platform: opts.platform || process.platform, resourcesPath: opts.resourcesPath !== undefined ? opts.resourcesPath : process.resourcesPath });
  if (!corePath) return { ok: false, code: 'NO_CORE', error: '未找到本机 Clash / mihomo 内核' };
  if (!opts.nodeYaml || !opts.nodeName) return { ok: false, code: 'BAD_NODE', error: '节点信息不完整' };
  try {
    return await probeWithCore({ corePath: corePath, nodeYaml: opts.nodeYaml, nodeName: opts.nodeName, timeoutMs: opts.timeoutMs });
  } catch (e) {
    return { ok: false, code: 'PROBE_FAIL', error: (e && e.message) || String(e) };
  }
}

module.exports = {
  findCore: findCore,
  probeExit: probeExit,
  probeWithCore: probeWithCore,
  buildConfig: buildConfig
};
