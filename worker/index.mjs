// Cloudflare Worker 入口：
// - 静态页面（www/）由 Cloudflare Assets 直接提供；
// - GET /api/sub?c=<g|p><base64url> 内嵌长链接（兼容旧链接，无状态，g=gzip，p=明文）；
// - POST /api/sub 保存加密后的配置（AES-GCM + gzip，客户端加密），返回短 ID；
// - GET /s/<id>?k=<key> 用 Durable Object 中的密文 + 链接里的密钥还原 YAML（90 天有效）。
// 服务器只保存密文；密钥只在请求 URL 中传递、不落盘。
// 订阅响应可携带 subscription-userinfo（用量/到期）：
// - GET /api/sub-quota?url= 与 /s/<id> 响应时实时读取源订阅的用量头（不下载正文）；
//   短链的「余量来源 URL 列表」由客户端用链接密钥加密后随 POST 存入 DO，服务器静态只存密文；
// - 页面生成链接时另可把当时的余量快照放在 ?u=，动态读取失败时回退到快照。

const MAX_STORED_CHARS = 110000;
const RECORD_MAX_CHARS = 125000;
const TTL_MS = 90 * 24 * 60 * 60 * 1000;
const ID_RE = /^[A-Za-z0-9_-]{16,32}$/;
const USERINFO_KEYS = ['upload', 'download', 'total', 'expire'];
const QUOTA_MAX_SOURCES = 6;
const QUOTA_TIMEOUT_MS = 6000;
const QUOTA_UAS = ['Clash/1.18.0', 'clash-verge/2.0', 'v2rayN/6.0', ''];

function b64urlToBytes(s) {
  const norm = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(norm)) throw new Error('bad base64url');
  const pad = norm.length % 4 ? '='.repeat(4 - (norm.length % 4)) : '';
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64urlEncode(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function gunzipBytes(bytes) {
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return await new Response(stream).text();
}

async function decodePayload(payload) {
  if (!payload || payload.length < 2) throw new Error('missing payload');
  const mode = payload.charAt(0);
  const bytes = b64urlToBytes(payload.slice(1));
  if (mode === 'g') return await gunzipBytes(bytes);
  if (mode === 'p') return new TextDecoder().decode(bytes);
  throw new Error('unknown payload mode');
}

// 解密 + 解压：短链正文是 YAML，余量来源列表是 JSON 数组，两者格式相同（客户端加密）。
async function decryptToText(payload, keyText) {
  if (!payload || payload.charAt(0) !== 'e') throw new Error('unsupported payload');
  const raw = b64urlToBytes(payload.slice(1));
  if (raw.length < 12 + 16 + 1) throw new Error('payload too short');
  const keyBytes = b64urlToBytes(keyText || '');
  if (keyBytes.length !== 32) throw new Error('bad key');
  const iv = raw.slice(0, 12);
  const ct = raw.slice(12);
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return await gunzipBytes(new Uint8Array(plain));
}

function json(data, status) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

// 只保留四个非负整数字段，防止把任意文本注入响应头（响应头拆分 / 伪字段）。
function parseUserinfoRaw(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text || text.length > 512) return null;
  const out = {};
  let saw = false;
  text.split(';').forEach((part) => {
    const m = /^\s*([A-Za-z][A-Za-z0-9_-]*)\s*=\s*(\d+(?:\.\d+)?)\s*$/.exec(part);
    if (!m) return;
    const k = m[1].toLowerCase();
    if (!USERINFO_KEYS.includes(k)) return;
    const n = Number(m[2]);
    if (!Number.isFinite(n) || n < 0) return;
    out[k] = Math.floor(n);
    saw = true;
  });
  return saw ? out : null;
}
function formatUserinfoRaw(obj) {
  if (!obj) return '';
  return USERINFO_KEYS.filter((k) => typeof obj[k] === 'number').map((k) => k + '=' + obj[k]).join('; ');
}
function normalizeUserinfo(raw) {
  return formatUserinfoRaw(parseUserinfoRaw(raw));
}
// 多个源订阅：流量求和，到期时间取最早。
function mergeUserinfoTexts(list) {
  const out = {};
  (list || []).forEach((text) => {
    const o = parseUserinfoRaw(text);
    if (!o) return;
    USERINFO_KEYS.forEach((k) => {
      if (typeof o[k] !== 'number') return;
      if (k === 'expire') {
        if (typeof out.expire !== 'number' || o.expire < out.expire) out.expire = o.expire;
      } else out[k] = (out[k] || 0) + o[k];
    });
  });
  return formatUserinfoRaw(Object.keys(out).length ? out : null);
}

function yamlHeaders(userinfo) {
  const h = {
    'Content-Type': 'text/yaml; charset=utf-8',
    'Content-Disposition': 'attachment; filename="clash.yaml"',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'X-Content-Type-Options': 'nosniff'
  };
  const u = normalizeUserinfo(userinfo);
  if (u) h['Subscription-Userinfo'] = u;
  return h;
}

function doStub(env, id) {
  return env.SUB_DO.get(env.SUB_DO.idFromName('sub:' + id));
}

// GET /api/fetch-sub?url=<订阅链接>：同源 Worker 代理拉取订阅内容。
// 网页版浏览器直接 fetch 订阅会被 CORS 拦截、且不能自定义 UA（部分订阅站屏蔽 clash.meta / 仅按 UA 返回格式）；
// 这里由 Worker 代拉（仅 http/https、拒绝内网/本地地址、限 5MB / 15s、仅接受带自定义头 X-Requested-With 的页面调用）。
const SUB_FETCH_HEADER = 'node-yml-config-tool';
const SUB_FETCH_MAX_BYTES = 5 * 1024 * 1024;
const SUB_FETCH_TIMEOUT_MS = 15000;

function isPrivateHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h) || /^0\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (h === '::1' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h)) return true;
  return false;
}

// 只读取源订阅的 subscription-userinfo 响应头（不下载正文），供页面/短链动态刷新余量。
// 部分订阅站按 UA 返回不同内容或只在特定 UA 带头，因此多个 UA 依次尝试直到拿到余量头。
async function probeQuota(target) {
  let parsed;
  try { parsed = new URL(target); } catch (e) { return ''; }
  if (!/^https?:$/.test(parsed.protocol) || isPrivateHost(parsed.hostname)) return '';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), QUOTA_TIMEOUT_MS);
  try {
    for (const ua of QUOTA_UAS) {
      try {
        const h = { Accept: '*/*' };
        if (ua) h['User-Agent'] = ua;
        const r = await fetch(parsed.toString(), { headers: h, redirect: 'follow', signal: ctrl.signal });
        const u = normalizeUserinfo(r.headers.get('subscription-userinfo'));
        try { if (r.body) await r.body.cancel(); } catch (e) { /* 不读正文 */ }
        if (u) return u;
      } catch (e) { /* 换下一个 UA 重试 */ }
    }
    return '';
  } finally { clearTimeout(timer); }
}

// GET /api/sub-quota?url=<订阅链接>：网页版轻量读取单个源订阅的用量统计。
async function handleSubQuota(request, url) {
  const noStore = { 'Cache-Control': 'no-store' };
  if (request.method !== 'GET') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET', ...noStore } });
  if (request.headers.get('X-Requested-With') !== SUB_FETCH_HEADER) return new Response('Forbidden', { status: 403, headers: noStore });
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return new Response('Forbidden', { status: 403, headers: noStore });
  return json({ userinfo: await probeQuota(url.searchParams.get('url') || '') }, 200);
}

// 短链响应时实时读取源订阅余量：来源列表是客户端用链接密钥加密后的密文，
// 服务器静态仍只存密文，密钥只在 /s/<id>?k= 中出现；探测失败回退生成链接时的快照。
async function dynamicQuota(rec, keyText) {
  if (!rec || !rec.f || !keyText) return '';
  let srcs;
  try {
    const arr = JSON.parse(await decryptToText(rec.f, keyText));
    if (!Array.isArray(arr)) return '';
    srcs = arr.filter((x) => typeof x === 'string' && x.length < 2048).slice(0, QUOTA_MAX_SOURCES);
  } catch (e) { return ''; }
  if (!srcs.length) return '';
  const results = await Promise.all(srcs.map(probeQuota));
  return mergeUserinfoTexts(results);
}

async function handleFetchSub(request, url) {
  const noStore = { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' };
  if (request.method !== 'GET') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET', ...noStore } });
  if (request.headers.get('X-Requested-With') !== SUB_FETCH_HEADER) return new Response('Forbidden', { status: 403, headers: noStore });
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return new Response('Forbidden', { status: 403, headers: noStore });
  const target = url.searchParams.get('url') || '';
  let parsed;
  try { parsed = new URL(target); } catch (e) { return new Response('Invalid url', { status: 400, headers: noStore }); }
  if (!/^https?:$/.test(parsed.protocol) || isPrivateHost(parsed.hostname)) return new Response('Invalid url', { status: 400, headers: noStore });

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SUB_FETCH_TIMEOUT_MS);
  try {
    let upstream = null;
    let lastErr = '';
    const attempts = [{ 'User-Agent': 'Clash/1.18.0', Accept: '*/*' }, { 'User-Agent': 'v2rayN/6.0', Accept: '*/*' }, { Accept: '*/*' }];
    for (const headers of attempts) {
      try {
        const r = await fetch(parsed.toString(), { headers, redirect: 'follow', signal: ctrl.signal });
        if (!r.ok) {
          lastErr = 'HTTP ' + r.status;
          try { if (r.body) await r.body.cancel(); } catch (e) { /* 忽略 */ }
          continue;
        }
        const hasQuota = !!normalizeUserinfo(r.headers.get('subscription-userinfo'));
        if (!upstream) upstream = r;
        else if (hasQuota && !normalizeUserinfo(upstream.headers.get('subscription-userinfo'))) {
          // 保留带余量头的响应（不同 UA 返回的头可能不同）
          try { if (upstream.body) await upstream.body.cancel(); } catch (e) { /* 忽略 */ }
          upstream = r;
        } else {
          try { if (r.body) await r.body.cancel(); } catch (e) { /* 忽略 */ }
        }
        if (hasQuota) break;
      } catch (e) {
        lastErr = String((e && e.message) || e);
      }
    }
    if (!upstream || !upstream.ok) return new Response('Upstream fetch failed: ' + lastErr, { status: 502, headers: noStore });
    const len = Number(upstream.headers.get('content-length') || 0);
    if (len > SUB_FETCH_MAX_BYTES) return new Response('Upstream response too large', { status: 413, headers: noStore });
    const buf = await upstream.arrayBuffer();
    if (buf.byteLength > SUB_FETCH_MAX_BYTES) return new Response('Upstream response too large', { status: 413, headers: noStore });
    // 源订阅的余量信息在响应头里，正文代理会丢掉；用自定义头带回给同源页面采集。
    const outHeaders = { ...noStore };
    const u = normalizeUserinfo(upstream.headers.get('subscription-userinfo'));
    if (u) outHeaders['X-Sub-Userinfo'] = u;
    return new Response(new TextDecoder().decode(buf), { status: 200, headers: outHeaders });
  } finally {
    clearTimeout(timer);
  }
}

async function handleCreateShort(request, env, url) {
  if (!env || !env.SUB_DO) return json({ error: 'short link storage unavailable' }, 503);
  // 页面同源 POST 才允许写入，拒绝其它网站跨站滥用存储
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'forbidden' }, 403);
  let payload = '';
  try { payload = (await request.text()).trim(); } catch (e) { return json({ error: 'invalid body' }, 400); }
  if (!payload) return json({ error: 'empty payload' }, 400);
  if (payload.length > MAX_STORED_CHARS) return json({ error: 'payload too large' }, 413);
  if (!/^e[A-Za-z0-9_-]+$/.test(payload)) return json({ error: 'invalid payload' }, 400);
  try {
    const raw = b64urlToBytes(payload.slice(1));
    if (raw.length < 12 + 16 + 1) return json({ error: 'invalid payload' }, 400);
  } catch (e) { return json({ error: 'invalid payload' }, 400); }
  const id = b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
  const rec = { p: payload, t: Date.now() };
  const u = normalizeUserinfo(url.searchParams.get('u'));
  if (u) rec.u = u;
  // f = 用链接密钥加密的「余量来源订阅 URL 列表」，仅密文落盘；
  // 短链被客户端更新时 Worker 实时读取这些订阅的用量统计，避免快照过期。
  const f = url.searchParams.get('f') || '';
  if (f) {
    if (f.length > 4096 || !/^e[A-Za-z0-9_-]+$/.test(f)) return json({ error: 'invalid quota payload' }, 400);
    try { if (b64urlToBytes(f.slice(1)).length < 12 + 16 + 1) return json({ error: 'invalid quota payload' }, 400); }
    catch (e) { return json({ error: 'invalid quota payload' }, 400); }
    rec.f = f;
  }
  try {
    const r = await doStub(env, id).fetch(new Request('https://do/record', { method: 'PUT', body: JSON.stringify(rec) }));
    if (!r.ok) return json({ error: 'storage failed' }, 502);
  } catch (e) { return json({ error: 'storage failed' }, 502); }
  return json({ id }, 201);
}

async function handleShort(request, env, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  const id = url.pathname.slice(3);
  if (!ID_RE.test(id)) return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  if (!env || !env.SUB_DO) return new Response('Short link storage unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  let rec = null;
  try {
    const r = await doStub(env, id).fetch(new Request('https://do/record'));
    if (!r.ok) return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    rec = JSON.parse(await r.text());
  } catch (e) { return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } }); }
  if (!rec || typeof rec.p !== 'string' || typeof rec.t !== 'number') {
    return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  if (Date.now() - rec.t > TTL_MS) {
    try { await doStub(env, id).fetch(new Request('https://do/record', { method: 'DELETE' })); } catch (e) { /* 忽略清理失败 */ }
    return new Response('Expired', { status: 410, headers: { 'Cache-Control': 'no-store' } });
  }
  try {
    const yaml = await decryptToText(rec.p, url.searchParams.get('k'));
    const live = await dynamicQuota(rec, url.searchParams.get('k'));
    return new Response(request.method === 'HEAD' ? null : yaml, {
      status: 200, headers: yamlHeaders(live || normalizeUserinfo(rec.u))
    });
  } catch (e) {
    return new Response('Invalid link', { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
}

export class SubStore {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }
  async fetch(request) {
    const method = request.method;
    if (method === 'PUT') {
      const body = await request.text();
      if (body.length > RECORD_MAX_CHARS) return new Response('too large', { status: 413 });
      await this.state.storage.put('record', body);
      // 到期由 Durable Object 闹钟清理，未访问的过期密文也不会长期留存
      try { await this.state.storage.setAlarm(Date.now() + TTL_MS); } catch (e) { /* 忽略闹钟失败 */ }
      return new Response('ok', { status: 200 });
    }
    if (method === 'GET') {
      const rec = await this.state.storage.get('record');
      if (!rec) return new Response('', { status: 404 });
      return new Response(rec, { status: 200 });
    }
    if (method === 'DELETE') {
      await this.state.storage.deleteAll();
      return new Response('ok', { status: 200 });
    }
    return new Response('', { status: 405 });
  }
  async alarm() {
    await this.state.storage.deleteAll();
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/sub') {
      if (request.method === 'POST') return await handleCreateShort(request, env, url);
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
      }
      try {
        const text = await decodePayload(url.searchParams.get('c') || '');
        return new Response(request.method === 'HEAD' ? null : text, {
          status: 200, headers: yamlHeaders(url.searchParams.get('u'))
        });
      } catch (e) {
        return new Response('Invalid subscription payload', {
          status: 400,
          headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
        });
      }
    }
    if (url.pathname === '/api/fetch-sub') return await handleFetchSub(request, url);
    if (url.pathname === '/api/sub-quota') return await handleSubQuota(request, url);
    if (url.pathname.indexOf('/s/') === 0) return await handleShort(request, env, url);
    return new Response('Not Found', { status: 404 });
  }
};
