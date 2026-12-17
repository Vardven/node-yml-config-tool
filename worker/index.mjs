// Cloudflare Worker 入口：
// - 静态页面（www/）由 Cloudflare Assets 直接提供；
// - /api/sub 无状态生成 Clash / mihomo 订阅内容：配置压缩后编码在链接参数里，
//   服务端不保存任何用户数据，也不需要 KV / R2 等额外资源。
// 链接格式：/api/sub?c=<g|p><base64url>（g = gzip 压缩，p = 未压缩）

function b64urlToBytes(s) {
  const norm = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 ? '='.repeat(4 - (norm.length % 4)) : '';
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function decodePayload(payload) {
  if (!payload || payload.length < 2) throw new Error('missing payload');
  const mode = payload.charAt(0);
  const bytes = b64urlToBytes(payload.slice(1));
  if (mode === 'g') {
    const ds = new DecompressionStream('gzip');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return await new Response(stream).text();
  }
  if (mode === 'p') return new TextDecoder().decode(bytes);
  throw new Error('unknown payload mode');
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/api/sub') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
      }
      try {
        const text = await decodePayload(url.searchParams.get('c') || '');
        const headers = {
          'Content-Type': 'text/yaml; charset=utf-8',
          'Content-Disposition': 'attachment; filename="clash.yaml"',
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
          'X-Content-Type-Options': 'nosniff'
        };
        return new Response(request.method === 'HEAD' ? null : text, { status: 200, headers });
      } catch (e) {
        return new Response('Invalid subscription payload', {
          status: 400,
          headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
        });
      }
    }
    return new Response('Not Found', { status: 404 });
  }
};
