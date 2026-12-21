// Cloudflare Worker 入口：
// - 静态页面（www/）由 Cloudflare Assets 直接提供；
// - GET /api/sub?c=<g|p><base64url> 内嵌长链接（兼容旧链接，无状态，g=gzip，p=明文）；
// - POST /api/sub 保存加密后的配置（AES-GCM + gzip，客户端加密），返回短 ID；
// - GET /s/<id>?k=<key> 用 Durable Object 中的密文 + 链接里的密钥还原 YAML（90 天有效）。
// 服务器只保存密文；密钥只在请求 URL 中传递、不落盘。
// 订阅响应可携带 subscription-userinfo（余量/到期），由页面从源订阅采集后
// 通过 ?u= 传入（长链）或随 POST 存入记录（短链），此处只做严格校验后回写响应头。

const MAX_STORED_CHARS = 110000;
const RECORD_MAX_CHARS = 125000;
const TTL_MS = 90 * 24 * 60 * 60 * 1000;
const ID_RE = /^[A-Za-z0-9_-]{16,32}$/;
const USERINFO_KEYS = ['upload', 'download', 'total', 'expire'];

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

async function decryptToYaml(payload, keyText) {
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
function normalizeUserinfo(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text || text.length > 512) return '';
  const out = {};
  text.split(';').forEach((part) => {
    const m = /^\s*([A-Za-z][A-Za-z0-9_-]*)\s*=\s*(\d+(?:\.\d+)?)\s*$/.exec(part);
    if (!m) return;
    const k = m[1].toLowerCase();
    if (!USERINFO_KEYS.includes(k)) return;
    const n = Number(m[2]);
    if (!Number.isFinite(n) || n < 0) return;
    out[k] = Math.floor(n);
  });
  return USERINFO_KEYS.filter((k) => typeof out[k] === 'number').map((k) => k + '=' + out[k]).join('; ');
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
        upstream = await fetch(parsed.toString(), { headers, redirect: 'follow', signal: ctrl.signal });
        if (upstream.ok) break;
        lastErr = 'HTTP ' + upstream.status;
      } catch (e) {
        lastErr = String((e && e.message) || e);
        upstream = null;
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
    const yaml = await decryptToYaml(rec.p, url.searchParams.get('k'));
    return new Response(request.method === 'HEAD' ? null : yaml, { status: 200, headers: yamlHeaders(rec.u) });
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
    if (url.pathname.indexOf('/s/') === 0) return await handleShort(request, env, url);
    return new Response('Not Found', { status: 404 });
  }
};
