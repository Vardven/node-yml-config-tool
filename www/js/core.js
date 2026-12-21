/*
 * core.js — Clash YML 配置工具的核心逻辑（无 DOM 依赖，可在浏览器和 Node 中运行）
 * 包含：分享链接解析、国家检测、节点命名、分组/订阅的纯数据操作、YAML 生成。
 * 初始状态不含任何预置节点或订阅；新节点默认归入内置策略组「全部节点」。
 */
(function (global) {
  'use strict';

  // ---------------------------------------------------------------------------
  // 工具函数
  // ---------------------------------------------------------------------------
  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  // 界面文案本地化：浏览器里有 i18n.js 的 window.t 时用它翻译，否则用中文原文（Node 测试环境）
  function ct(zh, a0, a1, a2, a3) {
    if (typeof window !== 'undefined' && typeof window.t === 'function') return window.t(zh, a0, a1, a2, a3);
    var s = zh;
    if (a0 !== undefined) s = s.split('{0}').join(String(a0));
    if (a1 !== undefined) s = s.split('{1}').join(String(a1));
    if (a2 !== undefined) s = s.split('{2}').join(String(a2));
    if (a3 !== undefined) s = s.split('{3}').join(String(a3));
    return s;
  }

  function isIp(host) {
    if (!host) return false;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
    if (host.indexOf(':') !== -1) return true; // IPv6
    return false;
  }

  function yamlQuote(s) {
    return '"' + String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  }

  function yamlScalar(v) {
    if (typeof v === 'boolean' || typeof v === 'number') return String(v);
    var s = String(v == null ? '' : v);
    // 简单值直接输出，含特殊字符时加引号
    if (/^[A-Za-z0-9._\-/]+$/.test(s)) return s;
    return yamlQuote(s);
  }

  function decodeBase64(str) {
    var s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    if (typeof atob === 'function') {
      var bin = atob(s);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      if (typeof TextDecoder === 'function') return new TextDecoder('utf-8').decode(bytes);
      return bin;
    }
    return Buffer.from(s, 'base64').toString('utf-8');
  }


  function emptyState() {
    return { nodes: [], groups: [], subscriptions: [], rules: defaultRules(), rulesScheme: 'bettbox1', settings: {} };
  }

  // 读取本地存储中的状态：损坏数据返回 issue 并另存备份，绝不静默清空原数据
  function parseStoredState(raw) {
    if (!raw) return { ok: true, state: emptyState(), empty: true };
    try {
      var s = JSON.parse(raw);
      if (!s || !Array.isArray(s.nodes) || !Array.isArray(s.groups) || !Array.isArray(s.subscriptions)) {
        return { ok: false, error: 'invalid state shape' };
      }
      return { ok: true, state: s };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }
  function loadStateFromStorage(storage, key) {
    var raw = null;
    try {
      raw = storage.getItem(key);
    } catch (e) {
      return { state: emptyState(), issue: { kind: 'read', error: String((e && e.message) || e) } };
    }
    if (!raw) return { state: emptyState(), issue: null };
    var parsed = parseStoredState(raw);
    if (parsed.ok) return { state: parsed.state, issue: null };
    var backupKey = '';
    try {
      backupKey = key + '.corrupt.' + Date.now();
      storage.setItem(backupKey, raw);
    } catch (e2) {
      backupKey = '';
    }
    return { state: emptyState(), issue: { kind: 'corrupt', backupKey: backupKey, error: parsed.error } };
  }

  // 字段规范化：统一同一语义的字段名（兼容旧数据里的别名，避免导入/表单/导出之间丢字段）
  function pickSni(d) {
    d = d || {};
    return String(d.servername || d.sni || '').trim();
  }
  function pickFingerprint(d) {
    d = d || {};
    return String(d.clientFingerprint || d.fingerprint || '').trim();
  }
  function pickServiceName(d) {
    d = d || {};
    return String(d.transportServiceName || d.serviceName || '').trim();
  }
  function pickXhttpMode(d) {
    d = d || {};
    return String(d.transportMode || d.xhttpMode || '').trim();
  }
  function pickCongestion(d) {
    d = d || {};
    return String(d.congestionController || d.congestionControl || '').trim();
  }
  function pickCipher(d) {
    d = d || {};
    return String(d.cipher || d.method || '').trim();
  }
  function alpnList(d) {
    d = d || {};
    var raw = d.alpn;
    var arr = [];
    if (Array.isArray(raw)) arr = raw.map(function (s) { return String(s); });
    else if (typeof raw === 'string' && raw) arr = raw.split(',');
    return arr.map(function (s) { return s.trim(); }).filter(function (s) { return s && s !== '[object Object]'; });
  }
  function normalizeDetails(d) {
    if (!d || typeof d !== 'object') return d;
    var sni = pickSni(d);
    if (sni) d.servername = sni; else delete d.servername;
    delete d.sni;
    var fp = pickFingerprint(d);
    if (fp) d.clientFingerprint = fp; else delete d.clientFingerprint;
    delete d.fingerprint;
    var svc = pickServiceName(d);
    if (svc) d.transportServiceName = svc; else delete d.transportServiceName;
    delete d.serviceName;
    var xm = pickXhttpMode(d);
    if (xm) d.transportMode = xm; else delete d.transportMode;
    delete d.xhttpMode;
    var cc = pickCongestion(d);
    if (cc) d.congestionController = cc; else delete d.congestionController;
    delete d.congestionControl;
    if (d.alpn !== undefined) {
      var al = alpnList(d);
      if (al.length) d.alpn = al; else delete d.alpn;
    }
    if (d.network !== undefined && d.network !== null) d.network = String(d.network);
    return d;
  }

  // ---------------------------------------------------------------------------
  // 国家检测：备注 > 域名后缀；CDN 前置 / 纯 IP 一律「无法确定」，不猜
  // ---------------------------------------------------------------------------
  var COUNTRY_PATTERNS = [
    { loc: '日本', codes: ['JP', 'JPN'], words: ['日本', 'Japan', 'Tokyo', 'Osaka', '东京', '大阪'] },
    { loc: '美国', codes: ['US', 'USA'], words: ['美国', 'United States', 'America', 'Los Angeles', 'New York', 'Chicago', 'Seattle', 'Dallas', '洛杉矶', '纽约', '西雅图'] },
    { loc: '香港', codes: ['HK', 'HKG'], words: ['香港', 'Hong Kong', 'HongKong'] },
    { loc: '台湾', codes: ['TW', 'TWN'], words: ['台湾', '台灣', 'Taiwan', 'Taipei', '台北'] },
    { loc: '新加坡', codes: ['SG', 'SGP'], words: ['新加坡', 'Singapore', '狮城'] },
    { loc: '韩国', codes: ['KR', 'KOR'], words: ['韩国', '韓國', 'Korea', 'Seoul', '首尔', '首爾'] },
    { loc: '英国', codes: ['GB', 'UK', 'GBR'], words: ['英国', '英國', 'United Kingdom', 'Britain', 'London', '伦敦'] },
    { loc: '德国', codes: ['DE', 'DEU'], words: ['德国', '德國', 'Germany', 'Frankfurt', '法兰克福'] },
    { loc: '法国', codes: ['FR', 'FRA'], words: ['法国', '法國', 'France', 'Paris', '巴黎'] },
    { loc: '加拿大', codes: ['CA', 'CAN'], words: ['加拿大', 'Canada', 'Toronto', '多伦多'] },
    { loc: '澳大利亚', codes: ['AU', 'AUS'], words: ['澳大利亚', '澳洲', 'Australia', 'Sydney', '悉尼'] },
    { loc: '荷兰', codes: ['NL', 'NLD'], words: ['荷兰', 'Netherlands', 'Amsterdam'] },
    { loc: '印度', codes: ['IN', 'IND'], words: ['印度', 'India', 'Mumbai'] },
    { loc: '俄罗斯', codes: ['RU', 'RUS'], words: ['俄罗斯', 'Russia', 'Moscow'] },
    { loc: '巴西', codes: ['BR', 'BRA'], words: ['巴西', 'Brazil'] },
    { loc: '中国', codes: ['CN', 'CHN'], words: ['中国', 'China'] }
  ];

  var TLD_MAP = {
    jp: '日本', de: '德国', uk: '英国', gb: '英国', tw: '台湾', hk: '香港',
    sg: '新加坡', kr: '韩国', us: '美国', fr: '法国', ca: '加拿大',
    au: '澳大利亚', nl: '荷兰', in: '印度', br: '巴西', ru: '俄罗斯',
    ch: '瑞士', se: '瑞典', it: '意大利', es: '西班牙', cn: '中国'
  };

  // 常见 CDN / 前置入口的主机名特征：命中时无法判断真实出口国家
  var CDN_MARKERS = ['cloudflare', 'cloudfront', 'akamai', 'fastly', 'bunnycdn', 'gcore', 'cdn.', '.cdn', 'cdn-', 'edge.', 'edgesuite'];

  function detectCountry(input) {
    var remark = (input && input.remark) || '';
    var server = ((input && input.server) || '').toLowerCase();

    // 1) 备注里的国家代码 / 国家名优先
    if (remark) {
      var up = remark.toUpperCase();
      for (var i = 0; i < COUNTRY_PATTERNS.length; i++) {
        var c = COUNTRY_PATTERNS[i];
        var hit = c.codes.some(function (code) {
          return new RegExp('(^|[^A-Z])' + code + '([^A-Z]|$)').test(up);
        }) || c.words.some(function (w) { return remark.indexOf(w) !== -1; });
        if (hit) return { location: ct(c.loc), source: 'remark', note: ct('按链接备注检测为「{0}」', ct(c.loc)) };
      }
    }

    // 2) CDN 前置入口：无法确定
    for (var j = 0; j < CDN_MARKERS.length; j++) {
      if (server.indexOf(CDN_MARKERS[j]) !== -1) {
        return { location: null, source: 'cdn', note: ct('服务器像是 CDN 前置入口，无法确定真实出口国家，请手动填写地点') };
      }
    }

    // 3) 纯 IP：无法确定（不做 IP 地理猜测）
    if (isIp(server)) {
      return { location: null, source: 'unknown', note: ct('服务器是纯 IP，无法自动确定国家，请手动填写地点') };
    }

    // 4) 域名后缀
    var m = server.match(/\.([a-z]{2})$/);
    if (m && TLD_MAP[m[1]]) {
      return { location: ct(TLD_MAP[m[1]]), source: 'tld', note: ct('按域名后缀 .{0} 检测为「{1}」', m[1], ct(TLD_MAP[m[1]])) };
    }

    return { location: null, source: 'unknown', note: ct('无法自动确定国家，请手动填写地点') };
  }

  // ---------------------------------------------------------------------------
  // 分享链接解析
  // ---------------------------------------------------------------------------
  function parseShareLink(raw) {
    // 分享链接里不会有合法的空白字符；来源页面常把 IP/域名写成「18. 118. 164. 154」这种带空格的形式，
    // 复制时还会断行，先把所有空白（空格、换行、制表符）去掉再解析。
    var link = String(raw || '').replace(/\s+/g, '');
    if (!link) return { ok: false, error: ct('链接为空') };
    var scheme = (link.match(/^([a-zA-Z0-9]+):\/\//) || [])[1];
    if (!scheme) return { ok: false, error: ct('无法识别协议') };
    scheme = scheme.toLowerCase();
    try {
      if (scheme === 'vmess') return parseVmess(link);
      if (scheme === 'ss') return parseSs(link);
      return parseUrlStyle(link, scheme);
    } catch (e) {
      return { ok: false, error: ct('解析失败：{0}', e.message) };
    }
  }

  function finishParse(node) {
    if (node && node.details) normalizeDetails(node.details);
    var det = detectCountry({ remark: node.remark, server: node.server });
    node.suggestedLocation = det.location;
    node.locationSource = det.source;
    node.locationNote = det.note;
    node.ok = true;
    return node;
  }

  function parseUrlStyle(link, scheme) {
    var typeMap = { vless: 'vless', trojan: 'trojan', hysteria2: 'hysteria2', hy2: 'hysteria2', tuic: 'tuic', anytls: 'anytls' };
    var type = typeMap[scheme];
    if (!type) return { ok: false, error: ct('暂不支持的协议：{0}', scheme) };
    // 不依赖 new URL()：部分浏览器/桌面壳（旧版 Chromium 等）对 vless/tuic/anytls 这类
    // 非标准协议只解析出 query 参数，hostname/port/userinfo 一律返回空、端口回落 443。
    // 这里按 scheme://userinfo@host:port?query#remark 结构全部手动拆解，任何环境结果一致。
    function safeDecode(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }
    var rest = link.slice(link.indexOf('://') + 3);
    var remark = '';
    var hashIdx = rest.indexOf('#');
    if (hashIdx !== -1) { remark = safeDecode(rest.slice(hashIdx + 1)); rest = rest.slice(0, hashIdx); }
    var queryStr = '';
    var qIdx = rest.indexOf('?');
    if (qIdx !== -1) { queryStr = rest.slice(qIdx + 1); rest = rest.slice(0, qIdx); }
    var slashIdx = rest.indexOf('/');
    if (slashIdx !== -1) rest = rest.slice(0, slashIdx);
    var q = new URLSearchParams(queryStr);
    var userinfo = '';
    var hostport = rest;
    var atIdx = rest.lastIndexOf('@');
    if (atIdx !== -1) { userinfo = rest.slice(0, atIdx); hostport = rest.slice(atIdx + 1); }
    var host = '', port = NaN;
    if (hostport.charAt(0) === '[') {
      var rb = hostport.indexOf(']');
      host = hostport.slice(1, rb);
      var tail = hostport.slice(rb + 1);
      if (tail.charAt(0) === ':') port = parseInt(tail.slice(1), 10);
    } else {
      var cIdx = hostport.lastIndexOf(':');
      if (cIdx !== -1 && /^\d+$/.test(hostport.slice(cIdx + 1))) { host = hostport.slice(0, cIdx); port = parseInt(hostport.slice(cIdx + 1), 10); }
      else host = hostport;
    }
    host = host.toLowerCase();
    var cred = safeDecode(userinfo);
    var urlPw = '';
    var rawColon = userinfo.indexOf(':');
    if (rawColon !== -1) { cred = safeDecode(userinfo.slice(0, rawColon)); urlPw = safeDecode(userinfo.slice(rawColon + 1)); }
    var details = {};
    if (type === 'vless') details.uuid = cred;
    else if (type === 'tuic') {
      // tuic 的凭据是 uuid:password，冒号可能被编码成 %3A 混在 username 里，也可能明文分隔
      if (urlPw) { details.uuid = cred; details.password = urlPw; }
      else {
        var ci = cred.indexOf(':');
        if (ci !== -1) { details.uuid = cred.slice(0, ci); details.password = cred.slice(ci + 1); }
        else details.uuid = cred;
      }
    } else details.password = urlPw ? cred + ':' + urlPw : cred;

    var network = q.get('type') || q.get('network') || 'tcp';
    details.network = network;
    var security = q.get('security') || '';
    if (security === 'tls' || security === 'reality' || q.get('tls') === '1') details.tls = true;
    var sni = q.get('sni') || q.get('peer') || q.get('servername') || '';
    if (sni) details.servername = sni;
    var fp = q.get('fp') || q.get('fingerprint') || '';
    if (fp) details.clientFingerprint = fp;
    var flow = q.get('flow') || '';
    if (flow) details.flow = flow;
    var alpn = q.get('alpn') || '';
    if (alpn) details.alpn = alpn.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if (q.get('allowInsecure') === '1' || q.get('insecure') === '1' || q.get('allow_insecure') === '1') details.skipCertVerify = true;

    // 传输层参数（ws / grpc / h2 / xhttp 等通用保存）
    var tHost = q.get('host') || '';
    var tPath = q.get('path') || '';
    var tMode = q.get('mode') || '';
    var tService = q.get('serviceName') || '';
    if (tHost) details.transportHost = tHost;
    if (tPath) { try { details.transportPath = decodeURIComponent(tPath); } catch (e) { details.transportPath = tPath; } }
    if (tMode) details.transportMode = tMode;
    if (tService) details.transportServiceName = tService;

    // Reality
    var pbk = q.get('pbk') || q.get('publicKey') || '';
    var sid = q.get('sid') || q.get('shortId') || '';
    if (pbk) details.realityPublicKey = pbk;
    if (sid) details.realityShortId = sid;

    // tuic 额外参数
    if (type === 'tuic') {
      var cc = q.get('congestion_control') || q.get('congestionController') || '';
      if (cc) details.congestionController = cc;
      var urm = q.get('udp_relay_mode') || '';
      if (urm) details.udpRelayMode = urm;
    }
    // hysteria2 额外参数
    if (type === 'hysteria2') {
      var obfs = q.get('obfs') || '';
      var obfsPw = q.get('obfs-password') || q.get('obfsParam') || '';
      if (obfs) details.obfs = obfs;
      if (obfsPw) details.obfsPassword = obfsPw;
    }

    return finishParse({
      type: type,
      server: host,
      port: port || 443,
      details: details,
      remark: remark
    });
  }

  function parseVmess(link) {
    var body = link.replace(/^vmess:\/\//, '').split('#')[0].split('?')[0];
    var json = JSON.parse(decodeBase64(body));
    var details = {
      uuid: json.id || '',
      alterId: parseInt(json.aid || '0', 10) || 0,
      cipher: json.scy || 'auto',
      network: json.net || 'tcp'
    };
    if (json.tls === 'tls' || json.tls === true) details.tls = true;
    if (json.sni || json.host) details.servername = json.sni || json.host;
    if (json.host) details.transportHost = json.host;
    if (json.path) details.transportPath = json.path;
    if (json.fp) details.clientFingerprint = json.fp;
    return finishParse({
      type: 'vmess',
      server: json.add || '',
      port: parseInt(json.port, 10) || 443,
      details: details,
      remark: json.ps || ''
    });
  }

  function parseSs(link) {
    var rest = link.replace(/^ss:\/\//, '');
    var remark = '';
    var hashIdx = rest.indexOf('#');
    if (hashIdx !== -1) { remark = decodeURIComponent(rest.slice(hashIdx + 1)); rest = rest.slice(0, hashIdx); }
    rest = rest.split('?')[0];
    var method = '', password = '', hostport = '';
    if (rest.indexOf('@') !== -1) {
      var at = rest.lastIndexOf('@');
      var userinfo = rest.slice(0, at);
      hostport = rest.slice(at + 1);
      try { userinfo = decodeBase64(userinfo); } catch (e) { userinfo = decodeURIComponent(userinfo); }
      var colon = userinfo.indexOf(':');
      method = userinfo.slice(0, colon);
      password = userinfo.slice(colon + 1);
    } else {
      var decoded = decodeBase64(rest);
      var m = decoded.match(/^([^:]+):(.+)@(.+)$/);
      if (!m) return { ok: false, error: ct('ss 链接格式无法解析') };
      method = m[1]; password = m[2]; hostport = m[3];
    }
    var hp = hostport.match(/^(.+):(\d+)$/);
    if (!hp) return { ok: false, error: ct('ss 链接缺少地址或端口') };
    return finishParse({
      type: 'ss',
      server: hp[1].replace(/^\[|\]$/g, ''),
      port: parseInt(hp[2], 10),
      details: normalizeDetails({ method: method, cipher: method, password: password }),
      remark: remark
    });
  }

  // ---------------------------------------------------------------------------
  // 节点命名与 YAML
  // ---------------------------------------------------------------------------
  function buildNodeName(node) {
    var parts = [node.groupName, node.location, node.server, String(node.port)];
    if (node.suffix) parts.push(node.suffix);
    return parts.join('|');
  }

  function nodeYaml(node) {
    var d = node.details || {};
    var lines = [];
    lines.push('  - name: ' + yamlQuote(buildNodeName(node)));
    lines.push('    type: ' + node.type);
    lines.push('    server: ' + (isIp(node.server) && node.server.indexOf(':') !== -1 ? yamlQuote(node.server) : yamlScalar(node.server)));
    lines.push('    port: ' + node.port);

    function put(key, val) {
      if (val === undefined || val === null || val === '') return;
      lines.push('    ' + key + ': ' + yamlScalar(val));
    }
    function putBool(key, val) { if (val) lines.push('    ' + key + ': true'); }

    if (node.type === 'vless' || node.type === 'vmess' || node.type === 'tuic') put('uuid', d.uuid);
    if (node.type === 'vmess') {
      lines.push('    alterId: ' + (d.alterId || 0));
      put('cipher', pickCipher(d) || 'auto');
    }
    if (['trojan', 'hysteria2', 'anytls', 'ss'].indexOf(node.type) !== -1) put('password', d.password);
    if (node.type === 'ss') put('cipher', d.method || d.cipher);
    if (node.type === 'tuic') put('password', d.password || d.uuid);

    if (d.network && node.type !== 'hysteria2' && node.type !== 'anytls' && node.type !== 'ss') put('network', d.network);
    putBool('tls', d.tls);
    var sni = pickSni(d);
    if (sni && node.type !== 'ss') {
      // vless/vmess 用 servername；trojan/hysteria2/tuic/anytls 用 sni（mihomo 对这几类认 sni）
      put(['vless', 'vmess'].indexOf(node.type) !== -1 ? 'servername' : 'sni', sni);
    }
    if (d.flow) put('flow', d.flow);
    var fp = pickFingerprint(d);
    if (fp) put('client-fingerprint', fp);
    var alpn = alpnList(d);
    if (alpn.length) lines.push('    alpn: [' + alpn.join(', ') + ']');
    putBool('skip-cert-verify', d.skipCertVerify);

    if (d.realityPublicKey) {
      lines.push('    reality-opts:');
      lines.push('      public-key: ' + yamlScalar(d.realityPublicKey));
      if (d.realityShortId) lines.push('      short-id: ' + yamlScalar(d.realityShortId));
    }

    // 传输层 opts
    var net = d.network || '';
    if (net === 'ws') {
      lines.push('    ws-opts:');
      if (d.transportPath) lines.push('      path: ' + yamlScalar(d.transportPath));
      if (d.transportHost) {
        lines.push('      headers:');
        lines.push('        Host: ' + yamlScalar(d.transportHost));
      }
    } else if (net === 'grpc') {
      lines.push('    grpc-opts:');
      var svc = pickServiceName(d);
      if (svc) lines.push('      grpc-service-name: ' + yamlScalar(svc));
    } else if (net === 'h2') {
      lines.push('    h2-opts:');
      if (d.transportHost) lines.push('      host: [' + yamlScalar(d.transportHost) + ']');
      if (d.transportPath) lines.push('      path: ' + yamlScalar(d.transportPath));
    } else if (net === 'xhttp') {
      lines.push('    xhttp-opts:');
      if (d.transportPath) lines.push('      path: ' + yamlScalar(d.transportPath));
      if (d.transportHost) lines.push('      host: ' + yamlScalar(d.transportHost));
      var xm = pickXhttpMode(d);
      if (xm) lines.push('      mode: ' + yamlScalar(xm));
    }

    if (node.type === 'tuic') {
      var cc = pickCongestion(d);
      if (cc) put('congestion-controller', cc);
      if (d.udpRelayMode) put('udp-relay-mode', d.udpRelayMode);
    }
    if (node.type === 'hysteria2') {
      // obfs 为 none/空 = 不启用混淆，绝不能写进配置：mihomo 只要见到 obfs 字段
      // 就要求同时有 obfs-password，写出 obfs: none 会让整份配置校验失败
      // （报错 missing obfs password）。有混淆类型但缺密码时同理不写，
      // 保证配置至少能加载（该节点本身的数据不完整，连接问题另说）。
      if (d.obfs && String(d.obfs).toLowerCase() !== 'none' && d.obfsPassword) {
        put('obfs', d.obfs);
        put('obfs-password', d.obfsPassword);
      }
    }
    if (node.type !== 'ss') lines.push('    udp: true');
    else lines.push('    udp: true');
    return lines.join('\n');
  }

  // ---------------------------------------------------------------------------
  // 状态操作（纯函数，UI 与测试共用）
  // ---------------------------------------------------------------------------
  var ALL_GROUP = '全部节点';
  // ---------------------------------------------------------------------------
  // 分组方式与规则来自 Bettbox 托管模式内置脚本（appshubcc/Bettbox，其脚本
  // 源流为 AIsouler/MyClash），规则集来自 appshubcc/bett-rules。
  // 以下按 Bettbox 托管模式的默认开关复刻：默认代理/手动选择、15 个分流
  // 服务组、AdBlock、双直连组、地区组 + 其他节点、40 条默认规则。
  // 地区组共 11 个：香港/日本/美国/新加坡/台湾为 Bettbox 默认开启的 5 个，
  // 韩国取自 Bettbox 地区库（其默认关闭），德国/英国/澳大利亚/瑞士/荷兰
  // 为按用户要求追加的 5 个（关键词按同一风格编写，图标同为 Qure 国旗）。
  // ---------------------------------------------------------------------------
  var ICON_BASE = 'https://cdn.jsdelivr.net/gh/appshubcc/Qure_Style_SVG@main/icon/svg/';
  // 地区组 filter：关键词取自 Bettbox 脚本的地区定义（其 JS 正则含环视，
  // mihomo 的 RE2 不支持，这里按本工具惯例写成关键词交替式）
  var REGION_FILTERS = {
    '香港': '(?i)🇭🇰|香港|港|HK|HKG|Hong Kong',
    '日本': '(?i)🇯🇵|日本|东京|大阪|京都|JP|JPN|Japan',
    '美国': '(?i)🇺🇸|美国|纽约|洛杉矶|旧金山|芝加哥|休斯顿|迈阿密|西雅图|波士顿|华盛顿|拉斯维加斯|圣何塞|US|USA|America|United States',
    '新加坡': '(?i)🇸🇬|新加坡|狮城|SG|SGP|Singapore',
    '台湾': '(?i)🇹🇼|台湾|台北|高雄|TW|TWN|Taiwan',
    '德国': '(?i)🇩🇪|德国|法兰克福|柏林|慕尼黑|汉堡|DE|DEU|Germany',
    '英国': '(?i)🇬🇧|英国|伦敦|曼彻斯特|GB|GBR|United Kingdom',
    '韩国': '(?i)🇰🇷|韩国|南韩|首尔|汉城|仁川|春川|釜山|大邱|大田|光州|济州|KR|KOR|ICN|Korea|Seoul',
    '澳大利亚': '(?i)🇦🇺|澳大利亚|澳洲|悉尼|墨尔本|珀斯|AUS|Australia',
    '瑞士': '(?i)🇨🇭|瑞士|苏黎世|日内瓦|CHE|Switzerland',
    '荷兰': '(?i)🇳🇱|荷兰|阿姆斯特丹|鹿特丹|NL|NLD|Netherlands'
  };
  var REGION_ICONS = {
    '香港': 'flag/Hong_Kong.svg', '日本': 'flag/Japan.svg', '美国': 'flag/United_States.svg',
    '新加坡': 'flag/Singapore.svg', '台湾': 'flag/China_Taiwan.svg',
    '德国': 'flag/Germany.svg', '英国': 'flag/United_Kingdom.svg', '韩国': 'flag/South_Korea.svg',
    '澳大利亚': 'flag/Australia.svg', '瑞士': 'flag/Switzerland.svg', '荷兰': 'flag/Netherlands.svg'
  };
  var REGION_NAMES = ['香港', '日本', '美国', '新加坡', '台湾', '德国', '英国', '韩国', '澳大利亚', '瑞士', '荷兰'];
  // 其他节点 = 全部节点排除 11 个地区与两个直连（exclude-filter 的匹配式）
  var OTHER_EXCLUDE = REGION_NAMES.map(function (n) { return REGION_FILTERS[n].replace('(?i)', ''); }).join('|') + '|🇨🇳 直连';
  OTHER_EXCLUDE = '(?i)' + OTHER_EXCLUDE;
  // 与导出 YAML 里的 proxy-groups 一一对应（只收录直接装节点的组）；filter 与模板保持一致
  var POLICY_GROUPS = [
    { name: '手动选择', filter: null, excludeFilter: '🇨🇳 直连' },
    { name: '香港', filter: REGION_FILTERS['香港'] },
    { name: '日本', filter: REGION_FILTERS['日本'] },
    { name: '美国', filter: REGION_FILTERS['美国'] },
    { name: '新加坡', filter: REGION_FILTERS['新加坡'] },
    { name: '台湾', filter: REGION_FILTERS['台湾'] },
    { name: '德国', filter: REGION_FILTERS['德国'] },
    { name: '英国', filter: REGION_FILTERS['英国'] },
    { name: '韩国', filter: REGION_FILTERS['韩国'] },
    { name: '澳大利亚', filter: REGION_FILTERS['澳大利亚'] },
    { name: '瑞士', filter: REGION_FILTERS['瑞士'] },
    { name: '荷兰', filter: REGION_FILTERS['荷兰'] },
    { name: '其他节点', filter: null, excludeFilter: OTHER_EXCLUDE }
  ];
  // ------------------------------------------------------------ 分流规则（可自定义）
  var RULE_PROVIDERS = ['private', 'private_ip', 'category-ads', 'geolocation-cn', 'microsoft_cn',
    'games_cn', 'games_download_cn', 'apple_cn', 'nvidia_cn', 'synology', 'ai', 'youtube', 'googlefcm',
    'google', 'telegram', 'github', 'microsoft', 'apple', 'steam', 'tiktok', 'twitter', 'meta', 'netflix',
    'cryptocurrency', 'geolocation-!cn', 'cn_ip', 'openai_ip', 'google_ip', 'telegram_ip', 'microsoft_ip',
    'apple_ip', 'steam_ip', 'tiktok_ip', 'twitter_ip', 'facebook_ip', 'netflix_ip'];
  var SERVICE_GROUPS = ['默认代理', 'AI', 'YouTube', 'FCM', 'Google', 'Telegram', 'GitHub', 'Microsoft',
    'Apple', 'Steam', 'TikTok', 'Twitter', 'Meta', 'Netflix', 'Crypto', 'AdBlock', '直连'];
  // 14 个分流服务组的定义（导出 proxy-groups 与分组预览共用，保持顺序/直连选项/默认项一致）
  var SERVICE_GROUP_DEFS = [
    { name: 'AI', icon: 'common/Anthropic.svg', direct: false, defaultSelected: '美国' },
    { name: 'YouTube', icon: 'common/YouTube.svg', direct: false, defaultSelected: '' },
    { name: 'FCM', icon: 'common/FCM.svg', direct: true, defaultSelected: '默认代理' },
    { name: 'Google', icon: 'common/Google.svg', direct: false, defaultSelected: '美国' },
    { name: 'Telegram', icon: 'common/Telegram.svg', direct: false, defaultSelected: '' },
    { name: 'GitHub', icon: 'common/GitHub.svg', direct: false, defaultSelected: '' },
    { name: 'Microsoft', icon: 'common/Microsoft.svg', direct: true, defaultSelected: '' },
    { name: 'Apple', icon: 'common/Apple.svg', direct: true, defaultSelected: '直连' },
    { name: 'Steam', icon: 'common/Steam.svg', direct: true, defaultSelected: '' },
    { name: 'TikTok', icon: 'common/TikTok.svg', direct: false, defaultSelected: '日本' },
    { name: 'Twitter', icon: 'common/Twitter.svg', direct: false, defaultSelected: '' },
    { name: 'Meta', icon: 'common/Meta.svg', direct: false, defaultSelected: '' },
    { name: 'Netflix', icon: 'common/Netflix.svg', direct: false, defaultSelected: '' },
    { name: 'Crypto', icon: 'common/Bitcoin.svg', direct: false, defaultSelected: '日本' }
  ];
  // 网页版「配置生成器」模板：不同档位裁剪服务分组与默认规则（节点/订阅/自定义分组始终保留）
  var TEMPLATES = [
    { id: 'lite', name: '精简版', desc: '基础代理组 + 国内外分流' },
    { id: 'standard', name: '标准版', desc: '常用代理组 + 常用规则' },
    { id: 'full', name: '完整版', desc: '全部分组 + 全部规则' }
  ];
  var STANDARD_SERVICE_NAMES = ['AI', 'YouTube', 'FCM', 'Google', 'Telegram', 'GitHub', 'Microsoft', 'Apple'];
  function normalizeTemplate(id) {
    if (id === 'lite' || id === 'standard' || id === 'full') return id;
    return 'full';
  }
  function templateServiceNames(template) {
    var tpl = normalizeTemplate(template);
    if (tpl === 'lite') return [];
    if (tpl === 'standard') return STANDARD_SERVICE_NAMES.slice();
    return SERVICE_GROUP_DEFS.map(function (s) { return s.name; });
  }
  function enabledServiceDefs(state) {
    var names = templateServiceNames(state && state.settings && state.settings.template);
    return SERVICE_GROUP_DEFS.filter(function (sv) { return names.indexOf(sv.name) !== -1; });
  }
  function templateBaseTargets(template) {
    var out = ['默认代理', '手动选择', 'AdBlock', '直连'].concat(templateServiceNames(template)).concat(REGION_NAMES).concat(['其他节点', 'DIRECT', 'REJECT', 'PASS', 'REJECT-DROP']);
    return out;
  }
  function defaultRules(template) {
    var tpl = normalizeTemplate(template);
    if (tpl === 'lite') {
      return [
        { type: 'RULE-SET', payload: 'private', target: 'DIRECT' },
        { type: 'RULE-SET', payload: 'private_ip', target: 'DIRECT', noResolve: true },
        { type: 'RULE-SET', payload: 'category-ads', target: 'AdBlock' },
        { type: 'RULE-SET', payload: 'geolocation-cn', target: '直连' },
        { type: 'RULE-SET', payload: 'geolocation-!cn', target: '默认代理' },
        { type: 'RULE-SET', payload: 'cn_ip', target: '直连' },
        { type: 'MATCH', payload: '', target: '默认代理' }
      ].map(function (r) { r.builtin = true; return r; });
    }
    var all = [
      { type: 'RULE-SET', payload: 'private', target: 'DIRECT' },
      { type: 'RULE-SET', payload: 'private_ip', target: 'DIRECT', noResolve: true },
      { type: 'RULE-SET', payload: 'category-ads', target: 'AdBlock' },
      { type: 'RULE-SET', payload: 'geolocation-cn', target: '直连' },
      { type: 'RULE-SET', payload: 'microsoft_cn', target: '直连' },
      { type: 'RULE-SET', payload: 'games_cn', target: '直连' },
      { type: 'RULE-SET', payload: 'games_download_cn', target: '直连' },
      { type: 'RULE-SET', payload: 'apple_cn', target: '直连' },
      { type: 'RULE-SET', payload: 'nvidia_cn', target: '直连' },
      { type: 'RULE-SET', payload: 'synology', target: '直连' },
      { type: 'AND', payload: '((NETWORK,UDP),(DST-PORT,443))', target: 'REJECT' },
      { type: 'RULE-SET', payload: 'ai', target: 'AI' },
      { type: 'RULE-SET', payload: 'youtube', target: 'YouTube' },
      { type: 'RULE-SET', payload: 'googlefcm', target: 'FCM' },
      { type: 'RULE-SET', payload: 'google', target: 'Google' },
      { type: 'RULE-SET', payload: 'telegram', target: 'Telegram' },
      { type: 'RULE-SET', payload: 'github', target: 'GitHub' },
      { type: 'RULE-SET', payload: 'microsoft', target: 'Microsoft' },
      { type: 'RULE-SET', payload: 'apple', target: 'Apple' },
      { type: 'RULE-SET', payload: 'steam', target: 'Steam' },
      { type: 'RULE-SET', payload: 'tiktok', target: 'TikTok' },
      { type: 'RULE-SET', payload: 'twitter', target: 'Twitter' },
      { type: 'RULE-SET', payload: 'meta', target: 'Meta' },
      { type: 'RULE-SET', payload: 'netflix', target: 'Netflix' },
      { type: 'RULE-SET', payload: 'cryptocurrency', target: 'Crypto' },
      { type: 'RULE-SET', payload: 'geolocation-!cn', target: '默认代理' },
      { type: 'RULE-SET', payload: 'cn_ip', target: '直连' },
      { type: 'RULE-SET', payload: 'private_ip', target: 'DIRECT' },
      { type: 'RULE-SET', payload: 'openai_ip', target: 'AI' },
      { type: 'RULE-SET', payload: 'google_ip', target: 'Google' },
      { type: 'RULE-SET', payload: 'telegram_ip', target: 'Telegram' },
      { type: 'RULE-SET', payload: 'microsoft_ip', target: 'Microsoft' },
      { type: 'RULE-SET', payload: 'apple_ip', target: 'Apple' },
      { type: 'RULE-SET', payload: 'steam_ip', target: 'Steam' },
      { type: 'RULE-SET', payload: 'tiktok_ip', target: 'TikTok' },
      { type: 'RULE-SET', payload: 'twitter_ip', target: 'Twitter' },
      { type: 'RULE-SET', payload: 'facebook_ip', target: 'Meta' },
      { type: 'RULE-SET', payload: 'netflix_ip', target: 'Netflix' },
      { type: 'MATCH', payload: '', target: '默认代理' }
    ].map(function (r) { r.builtin = true; return r; });
    if (tpl === 'standard') {
      var allowed = {};
      templateBaseTargets('standard').forEach(function (n) { allowed[n] = true; });
      return all.filter(function (r) { return allowed[r.target]; });
    }
    return all;
  }
  function templateAllowedTargets(state, template) {
    var allowed = {};
    templateBaseTargets(template).forEach(function (n) { allowed[n] = true; });
    if (state) {
      listGroups(state).forEach(function (g) { if (g.custom) allowed[g.name] = true; });
      subscriptionGroupNames(state).forEach(function (n) { allowed[n] = true; });
    }
    return allowed;
  }
  // 切换模板：重建内置规则（保留目标仍有效的自定义规则，放到 MATCH 之前），清空分组拖动顺序
  function applyTemplate(state, templateId) {
    if (templateId !== 'lite' && templateId !== 'standard' && templateId !== 'full') {
      return { ok: false, error: ct('未知模板：{0}', templateId) };
    }
    if (!state.settings || typeof state.settings !== 'object') state.settings = {};
    state.settings.template = templateId;
    var allowed = templateAllowedTargets(state, templateId);
    var defaults = defaultRules(templateId);
    var kept = [], dropped = 0;
    (state.rules || []).forEach(function (r) {
      if (!r || r.builtin) return;
      if (r.type === 'MATCH' || allowed[r.target]) kept.push(r);
      else dropped++;
    });
    var matchIdx = defaults.length - 1;
    if (matchIdx >= 0 && defaults[matchIdx].type === 'MATCH') {
      state.rules = defaults.slice(0, matchIdx).concat(kept, defaults.slice(matchIdx));
    } else {
      state.rules = defaults.concat(kept);
    }
    state.settings.groupOrder = [];
    return { ok: true, template: templateId, dropped: dropped };
  }
  function templateStats(state, templateId) {
    var id = normalizeTemplate(templateId);
    var tpl = TEMPLATES.filter(function (t) { return t.id === id; })[0];
    var rules = defaultRules(id);
    var sets = {};
    rules.forEach(function (r) { if (r.type === 'RULE-SET') sets[r.payload] = true; });
    var customG = state ? listGroups(state).filter(function (g) { return g.custom; }).length : 0;
    var subG = state ? subscriptionGroupNames(state).length : 0;
    return {
      id: id, name: tpl.name, desc: tpl.desc,
      nodes: state ? state.nodes.length : 0,
      groups: 16 + templateServiceNames(id).length + customG + subG,
      ruleSets: Object.keys(sets).length
    };
  }
  // MATCH 之后的自定义规则是死规则：生成 YAML 时截断到第一个 MATCH（含）为止，
  // UI 用 countRulesAfterMatch() 提示用户把规则移到 MATCH 之前。
  function countRulesAfterMatch(rules) {
    var seen = false, n = 0;
    (rules || []).forEach(function (r) {
      if (!r) return;
      if (seen) n++;
      else if (r.type === 'MATCH') seen = true;
    });
    return n;
  }
  // 旧版内置规则中 MATCH 之后的 NETWORK,UDP,REJECT 是永不生效的死规则：
  // 升级时只清理带 builtin 标记且签名完全一致的旧内置项，用户自加规则不动
  function stripRetiredBuiltinRules(rules) {
    return (rules || []).filter(function (r) {
      return !(r && r.builtin === true && r.type === 'NETWORK' && String(r.payload || '') === 'UDP' && r.target === 'REJECT');
    });
  }
  function rulesForExport(rules) {
    var out = [];
    (rules || []).forEach(function (r) {
      if (!r) return;
      if (out.length && out[out.length - 1].type === 'MATCH') return;
      out.push(r);
    });
    return out;
  }
  // 分流规则展示元数据：把 RULE-SET,ai / RULE-SET,cryptocurrency 这类原始规则
  // 转成「名称 + 应用标签」，供分流规则页一眼看出是哪个应用、哪类分流走哪个分组。
  var RULE_META = {
    'RULE-SET|private': { name: '局域网 / 私有地址', tag: '局域网' },
    'RULE-SET|private_ip': { name: '私有 IP 网段', tag: '局域网' },
    'RULE-SET|category-ads': { name: '广告拦截', tag: '广告' },
    'RULE-SET|geolocation-cn': { name: '中国大陆网站', tag: '国内直连' },
    'RULE-SET|microsoft_cn': { name: '微软中国服务', tag: '国内直连' },
    'RULE-SET|games_cn': { name: '国内游戏平台', tag: '游戏' },
    'RULE-SET|games_download_cn': { name: '国内游戏下载', tag: '游戏' },
    'RULE-SET|apple_cn': { name: '苹果中国服务', tag: '国内直连' },
    'RULE-SET|nvidia_cn': { name: 'NVIDIA 中国服务', tag: '国内直连' },
    'RULE-SET|synology': { name: '群晖 NAS', tag: '国内直连' },
    'AND|((NETWORK,UDP),(DST-PORT,443))': { name: 'QUIC 阻断（UDP 443）', tag: '全局' },
    'RULE-SET|ai': { name: 'AI 服务', tag: 'AI' },
    'RULE-SET|youtube': { name: 'YouTube', tag: '视频' },
    'RULE-SET|googlefcm': { name: 'Google FCM 推送', tag: '通讯' },
    'RULE-SET|google': { name: 'Google 服务', tag: 'Google' },
    'RULE-SET|telegram': { name: 'Telegram', tag: '通讯' },
    'RULE-SET|github': { name: 'GitHub', tag: '开发' },
    'RULE-SET|microsoft': { name: 'Microsoft 服务', tag: '微软' },
    'RULE-SET|apple': { name: 'Apple 服务', tag: '苹果' },
    'RULE-SET|steam': { name: 'Steam', tag: '游戏' },
    'RULE-SET|tiktok': { name: 'TikTok', tag: '短视频' },
    'RULE-SET|twitter': { name: 'Twitter / X', tag: '社交' },
    'RULE-SET|meta': { name: 'Meta 服务', tag: '社交' },
    'RULE-SET|netflix': { name: 'Netflix', tag: '视频' },
    'RULE-SET|cryptocurrency': { name: '加密货币', tag: '金融' },
    'RULE-SET|geolocation-!cn': { name: '境外网站', tag: '境外' },
    'RULE-SET|cn_ip': { name: '中国大陆 IP', tag: '国内直连' },
    'RULE-SET|openai_ip': { name: 'OpenAI IP', tag: 'AI' },
    'RULE-SET|google_ip': { name: 'Google IP', tag: 'Google' },
    'RULE-SET|telegram_ip': { name: 'Telegram IP', tag: '通讯' },
    'RULE-SET|microsoft_ip': { name: 'Microsoft IP', tag: '微软' },
    'RULE-SET|apple_ip': { name: 'Apple IP', tag: '苹果' },
    'RULE-SET|steam_ip': { name: 'Steam IP', tag: '游戏' },
    'RULE-SET|tiktok_ip': { name: 'TikTok IP', tag: '短视频' },
    'RULE-SET|twitter_ip': { name: 'Twitter / X IP', tag: '社交' },
    'RULE-SET|facebook_ip': { name: 'Facebook IP', tag: '社交' },
    'RULE-SET|netflix_ip': { name: 'Netflix IP', tag: '视频' },
    'MATCH|': { name: '兜底规则', tag: '兜底' }
  };
  function customRuleAutoTag(r) {
    var ty = String((r && r.type) || '');
    if (ty === 'MATCH') return '兜底';
    if (ty === 'DOMAIN' || ty === 'DOMAIN-SUFFIX' || ty === 'DOMAIN-KEYWORD' || ty === 'DOMAIN-REGEX' || ty === 'DOMAIN-WILDCARD') return '域名';
    if (ty === 'IP-CIDR' || ty === 'IP-CIDR6' || ty === 'GEOIP' || ty === 'SRC-IP-CIDR' || ty === 'SRC-GEOIP' || ty === 'IP-ASN') return 'IP';
    if (ty === 'AND' || ty === 'OR' || ty === 'NOT' || ty === 'NETWORK') return '逻辑';
    return '自定义';
  }
  function ruleDisplayInfo(r) {
    r = r || {};
    var meta = RULE_META[String(r.type || '') + '|' + String(r.payload || '')] || null;
    var givenName = String(r.name == null ? '' : r.name).trim();
    var givenTag = String(r.tag == null ? '' : r.tag).trim();
    var name = givenName || (meta ? meta.name : (r.type === 'MATCH' ? '兜底规则' : String(r.payload || r.type || '')));
    var tag = givenTag || (meta ? meta.tag : customRuleAutoTag(r));
    return {
      name: name, tag: tag,
      defaultName: meta ? meta.name : (r.type === 'MATCH' ? '兜底规则' : ''),
      defaultTag: meta ? meta.tag : customRuleAutoTag(r)
    };
  }
  // 自定义规则默认插入位置：局域网规则（private / private_ip）之后，紧跟已有自定义规则；
  // 新规则永远不会插到 MATCH 之后（如果没有局域网规则则放在最前）。
  function isLanRule(r) {
    return !!(r && r.type === 'RULE-SET' && (r.payload === 'private' || r.payload === 'private_ip'));
  }
  function customRuleInsertIndex(rules) {
    var list = Array.isArray(rules) ? rules : [];
    var idx = 0;
    while (idx < list.length && isLanRule(list[idx])) idx++;
    if (idx === 0) {
      for (var i = 0; i < list.length; i++) { if (isLanRule(list[i])) { idx = i + 1; break; } }
    }
    while (idx < list.length && list[idx] && !list[idx].builtin) idx++;
    var matchIdx = -1;
    for (var j = 0; j < list.length; j++) { if (list[j] && list[j].type === 'MATCH') { matchIdx = j; break; } }
    if (matchIdx !== -1 && idx > matchIdx) idx = matchIdx;
    return idx;
  }
  // 网页版订阅链接由当前站点域名提供：自动补一条「订阅站点直连」规则，
  // 避免客户端在代理开启状态下更新订阅时，订阅域名走失效节点或被代理/拦截规则命中
  // （Bettbox 在 VPN 开启时会把订阅拉取请求交给本机内核 mixed-port，典型报错为 TLS 握手失败）。
  // 已有规则覆盖该域名时不重复添加；插在局域网规则之后、其它规则之前。
  function insertSubHostRule(rules, host) {
    var list = Array.isArray(rules) ? rules : [];
    var h = String(host || '').trim().toLowerCase();
    if (!list || h.length < 3 || h.length > 253 || h.indexOf('.') === -1 ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(h)) {
      return { ok: false, added: false, index: -1 };
    }
    var covered = list.some(function (r) {
      if (!r) return false;
      var p = String(r.payload || '').trim().toLowerCase().replace(/^\./, '');
      if (!p) return false;
      if (r.type === 'DOMAIN') return p === h;
      if (r.type === 'DOMAIN-SUFFIX') return h === p || h.slice(-(p.length + 1)) === '.' + p;
      if (r.type === 'DOMAIN-KEYWORD') return h.indexOf(p) !== -1;
      return false;
    });
    if (covered) return { ok: true, added: false, index: -1 };
    var idx = 0;
    while (idx < list.length && isLanRule(list[idx])) idx++;
    if (idx === 0) {
      for (var i = 0; i < list.length; i++) { if (isLanRule(list[i])) { idx = i + 1; break; } }
    }
    for (var j = 0; j < idx; j++) { if (list[j] && list[j].type === 'MATCH') { idx = j; break; } }
    list.splice(idx, 0, {
      type: 'DOMAIN', payload: h, target: 'DIRECT', builtin: false,
      name: '订阅站点直连', tag: '订阅', auto: true
    });
    return { ok: true, added: true, index: idx };
  }
  // 加载 / 迁移时只给缺少 builtin 标记的旧数据按出厂默认签名补标，不强行对齐目标/顺序，
  // 也不补回用户删掉的默认规则（默认规则同样可自由调整，模板重建靠 builtin 判断）。
  function markBuiltinRules(rules, template) {
    var list = Array.isArray(rules) ? rules : [];
    var defs = defaultRules(template);
    var defCount = {};
    defs.forEach(function (d) {
      var k = d.type + '|' + (d.payload || '');
      defCount[k] = (defCount[k] || 0) + 1;
    });
    var seen = {};
    return list.filter(function (r) { return !!r; }).map(function (r) {
      var k = r.type + '|' + (r.payload || '');
      var canBeDef = !!(defCount[k] && (seen[k] || 0) < defCount[k]);
      if (canBeDef) seen[k] = (seen[k] || 0) + 1;
      if (typeof r.builtin === 'boolean') return r;
      r.builtin = canBeDef;
      return r;
    });
  }
  // 将规则从 from 位置移动到 to 位置（均为 0 基索引，最终位置）
  function moveRule(rules, from, to) {
    var list = Array.isArray(rules) ? rules : [];
    if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return false;
    var item = list.splice(from, 1)[0];
    list.splice(to, 0, item);
    return true;
  }
  // 订阅自动分组：每个订阅在导出的配置里生成一个同名分组（use 对应订阅），
  // 挂在「手动选择」下面。订阅名与内置组/自定义组重名时跳过，避免同名组冲突。
  function subscriptionGroupNames(state) {
    var taken = {};
    SERVICE_GROUPS.forEach(function (n) { taken[n] = true; });
    POLICY_GROUPS.forEach(function (p) { taken[p.name] = true; });
    taken[ALL_GROUP] = true;
    listGroups(state).forEach(function (g) { if (g.custom) taken[g.name] = true; });
    var out = [];
    (state.subscriptions || []).forEach(function (s) {
      var name = String((s && s.name) || '').trim();
      if (!name || taken[name]) return;
      if (!validateGroupName(name, '订阅名').ok) return;
      taken[name] = true;
      out.push(name);
    });
    return out;
  }
  // 保留名：内置策略组/服务组、mihomo 内置出站名；都不能用作自定义分组或订阅名
  function isReservedGroupName(name) {
    name = String(name == null ? '' : name).trim();
    if (!name) return false;
    if (name === ALL_GROUP) return true;
    if (SERVICE_GROUPS.indexOf(name) !== -1) return true;
    if (POLICY_GROUPS.some(function (p) { return p.name === name; })) return true;
    if (['DIRECT', 'REJECT', 'PASS', 'GLOBAL', 'REJECT-DROP'].indexOf(name.toUpperCase()) !== -1) return true;
    return false;
  }
  function validateGroupName(name, label) {
    label = ct(label || '分组名');
    name = String(name == null ? '' : name).trim();
    if (!name) return { ok: false, error: ct('{0}不能为空', label) };
    if (/[\x00-\x1f\x7f|,\[\]{}#:"'\\*&!>%@`?]/.test(name)) {
      return { ok: false, error: ct('{0}不能包含 | , [ ] { } # : 引号 反斜杠 等 YAML 特殊字符', label) };
    }
    if (isReservedGroupName(name)) {
      return { ok: false, error: ct('「{0}」是内置名称/保留名，不能用作{1}', name, label) };
    }
    return { ok: true, name: name };
  }
  function validateSubscriptionName(state, name, excludeId) {
    var v = validateGroupName(name, '订阅名');
    if (!v.ok) return v;
    name = v.name;
    if ((state.subscriptions || []).some(function (s) { return s.id !== excludeId && String(s.name || '').trim() === name; })) {
      return { ok: false, error: ct('订阅名「{0}」已经存在', name) };
    }
    if (listGroups(state).some(function (g) { return g.name === name; })) {
      return { ok: false, error: ct('已有同名分组「{0}」，订阅名不能与分组重名', name) };
    }
    return { ok: true, name: name };
  }
  // 规则可选目标：Bettbox 服务组 + 直接装节点的策略组 + 自定义分组 + 订阅分组 + DIRECT/REJECT
  function ruleTargets(state) {
    var out = [];
    var tplServices = templateServiceNames(state && state.settings && state.settings.template);
    SERVICE_GROUPS.forEach(function (n) {
      if (tplServices.indexOf(n) === -1 && ['默认代理', 'AdBlock', '直连'].indexOf(n) === -1) return;
      if (out.indexOf(n) === -1) out.push(n);
    });
    POLICY_GROUPS.forEach(function (p) { if (out.indexOf(p.name) === -1) out.push(p.name); });
    listGroups(state).forEach(function (g) {
      if (g.custom && out.indexOf(g.name) === -1) out.push(g.name);
    });
    subscriptionGroupNames(state).forEach(function (n) { if (out.indexOf(n) === -1) out.push(n); });
    out.push('DIRECT'); out.push('REJECT');
    return out;
  }
  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  function isPolicyGroup(name) {
    return name === ALL_GROUP || POLICY_GROUPS.some(function (p) { return p.name === name; });
  }
  function compileFilter(f) {
    var flags = '';
    if (f.indexOf('(?i)') === 0) { flags = 'i'; f = f.slice(4); }
    try { return new RegExp(f, flags); } catch (e) { return null; }
  }
  function policyGroupMembers(state, name) {
    var pg = null;
    POLICY_GROUPS.forEach(function (p) { if (p.name === name) pg = p; });
    if (!pg) return [];
    var nodes = state.nodes.slice();
    if (pg.filter) {
      var re = compileFilter(pg.filter);
      if (!re) return [];
      nodes = nodes.filter(function (n) { return re.test(buildNodeName(n)); });
    }
    if (pg.excludeFilter) {
      var ex = compileFilter(pg.excludeFilter);
      if (ex) nodes = nodes.filter(function (n) { return !ex.test(buildNodeName(n)); });
    }
    if (name === '手动选择') {
      // 与导出 YAML 一致：自定义分组的节点只从分组进入，不平铺在手动选择里
      var customNames = {};
      listGroups(state).forEach(function (g) { if (g.custom) customNames[g.name] = true; });
      nodes = nodes.filter(function (n) { return !customNames[n.groupName]; });
    }
    return nodes;
  }
  function listGroups(state) {
    var counts = {};
    state.nodes.forEach(function (n) { counts[n.groupName] = (counts[n.groupName] || 0) + 1; });
    var names = {};
    state.groups.forEach(function (g) { if (g !== ALL_GROUP) names[g] = true; });
    Object.keys(counts).forEach(function (g) { if (g !== ALL_GROUP) names[g] = true; });
    var out = [{ name: ALL_GROUP, count: counts[ALL_GROUP] || 0, custom: false }];
    Object.keys(names).sort().forEach(function (name) {
      out.push({ name: name, count: counts[name] || 0, custom: state.groups.indexOf(name) !== -1 });
    });
    return out;
  }
  // 订阅导入为本地节点时的目标分组：用订阅名自动创建同名自定义分组；
  // 已有同名分组（state.groups 或历史节点里出现过）直接复用，不重复创建。
  // 订阅名为空、含 YAML 特殊字符或为内置/保留名时，回落到「全部节点」。
  function resolveImportGroup(state, rawName) {
    var name = String(rawName == null ? '' : rawName).trim();
    var v = validateGroupName(name);
    if (!v.ok) return { ok: false, group: ALL_GROUP, created: false };
    name = v.name;
    var existed = listGroups(state).some(function (g) { return g.name === name; });
    if (!existed || state.groups.indexOf(name) === -1) state.groups.push(name);
    return { ok: true, group: name, created: !existed };
  }

  // ---------------------------------------------------------------------------
  // 分流预览与顺序：分组顺序存 settings.groupOrder；节点顺序即 state.nodes 顺序
  // （导出 proxies 按 state.nodes 输出，include-all/filter 分组也随之排序）
  // ---------------------------------------------------------------------------
  function canonicalGroupOrder(state) {
    var out = ['默认代理', '手动选择'];
    listGroups(state).forEach(function (g) { if (g.custom) out.push(g.name); });
    subscriptionGroupNames(state).forEach(function (n) { out.push(n); });
    enabledServiceDefs(state).forEach(function (s) { out.push(s.name); });
    out.push('AdBlock', '直连');
    REGION_NAMES.forEach(function (n) { out.push(n); });
    out.push('其他节点');
    return out;
  }
  function effectiveGroupOrder(state) {
    var canonical = canonicalGroupOrder(state);
    var saved = (state.settings && Array.isArray(state.settings.groupOrder)) ? state.settings.groupOrder : [];
    var out = [];
    saved.forEach(function (n) {
      if (typeof n === 'string' && canonical.indexOf(n) !== -1 && out.indexOf(n) === -1) out.push(n);
    });
    canonical.forEach(function (n) { if (out.indexOf(n) === -1) out.push(n); });
    return out;
  }
  function moveGroup(state, dragName, targetName, after) {
    var order = effectiveGroupOrder(state);
    if (order.indexOf(dragName) === -1) return { ok: false, error: ct('分组「{0}」不存在', dragName) };
    if (order.indexOf(targetName) === -1) return { ok: false, error: ct('分组「{0}」不存在', targetName) };
    if (dragName === targetName) return { ok: false, error: ct('目标分组与源分组相同') };
    order.splice(order.indexOf(dragName), 1);
    var ti = order.indexOf(targetName);
    order.splice(after ? ti + 1 : ti, 0, dragName);
    if (!state.settings || typeof state.settings !== 'object') state.settings = {};
    state.settings.groupOrder = order;
    return { ok: true };
  }
  // 在分组成员子集内拖动排序：只重排这些成员在 state.nodes 中占用的位置，
  // 不影响其它节点的位置；同时更新全局 proxies 顺序与所有按名称筛选的分组顺序
  function reorderGroupNode(state, memberIds, dragId, targetId, after) {
    var ids = [];
    (memberIds || []).forEach(function (id) { if (ids.indexOf(id) === -1) ids.push(id); });
    if (ids.indexOf(dragId) === -1 || ids.indexOf(targetId) === -1) return { ok: false, error: ct('节点不在该分组中') };
    if (dragId === targetId) return { ok: false, error: ct('目标节点与源节点相同') };
    var next = ids.filter(function (id) { return id !== dragId; });
    var ti = next.indexOf(targetId);
    next.splice(after ? ti + 1 : ti, 0, dragId);
    var memberSet = {};
    ids.forEach(function (id) { memberSet[id] = true; });
    var slots = [];
    state.nodes.forEach(function (n, i) { if (memberSet[n.id]) slots.push(i); });
    if (slots.length !== next.length) return { ok: false, error: ct('节点数据不一致') };
    var byId = {};
    state.nodes.forEach(function (n) { byId[n.id] = n; });
    next.forEach(function (id, k) { state.nodes[slots[k]] = byId[id]; });
    return { ok: true };
  }
  // 实时分组预览模型：按导出顺序返回每个策略组及其当前成员/选项
  function previewGroups(state) {
    var settings = state.settings || {};
    var regionType = (settings.regionGroupType === 'url-test' || settings.regionGroupType === 'fallback') ? settings.regionGroupType : 'select';
    var hasProviders = !!(state.subscriptions && state.subscriptions.length);
    var providerNote = hasProviders ? ['订阅提供的节点由客户端自动筛选加入。'] : [];
    var groups = [];
    function nodeItems(list) {
      return list.map(function (n) { return { id: n.id, name: buildNodeName(n), type: n.type || '' }; });
    }
    var customGroups = listGroups(state).filter(function (g) { return g.custom; }).map(function (g) { return g.name; });
    var subGroups = subscriptionGroupNames(state);
    groups.push({
      name: '默认代理', kind: 'service', groupType: 'select', defaultSelected: '',
      options: REGION_NAMES.concat(['其他节点', '手动选择']), nodes: [], nodeCount: 0, providerNotes: []
    });
    var manualNodes = nodeItems(policyGroupMembers(state, '手动选择'));
    groups.push({
      name: '手动选择', kind: 'manual', groupType: 'select', defaultSelected: '',
      options: customGroups.concat(subGroups), nodes: manualNodes, nodeCount: manualNodes.length,
      providerNotes: hasProviders ? ['订阅节点由 proxy-providers 提供，导出配置后在客户端加载。'] : []
    });
    customGroups.forEach(function (g) {
      var prefix = g + '|';
      var items = nodeItems(state.nodes.filter(function (n) { return buildNodeName(n).indexOf(prefix) === 0; }));
      groups.push({ name: g, kind: 'custom', groupType: 'select', defaultSelected: '', options: [], nodes: items, nodeCount: items.length, providerNotes: providerNote });
    });
    subGroups.forEach(function (n) {
      groups.push({ name: n, kind: 'subscription', groupType: 'select', defaultSelected: '', options: [], nodes: [], nodeCount: 0, providerNotes: [] });
    });
    var svcBase = ['默认代理', '手动选择'].concat(REGION_NAMES, ['其他节点']);
    enabledServiceDefs(state).forEach(function (sv) {
      var opts = svcBase.slice();
      if (sv.direct) opts.push('直连');
      groups.push({ name: sv.name, kind: 'service', groupType: 'select', defaultSelected: sv.defaultSelected || '', options: opts, nodes: [], nodeCount: 0, providerNotes: [] });
    });
    groups.push({ name: 'AdBlock', kind: 'service', groupType: 'select', defaultSelected: '', options: ['REJECT', 'PASS', '直连', '默认代理'], nodes: [], nodeCount: 0, providerNotes: [] });
    groups.push({ name: '直连', kind: 'service', groupType: 'select', defaultSelected: '🇨🇳 直连 | IPv4优先', options: ['🇨🇳 直连 | IPv4优先', '🇨🇳 直连 | IPv6优先'], nodes: [], nodeCount: 0, providerNotes: [] });
    REGION_NAMES.forEach(function (rn) {
      var items = nodeItems(policyGroupMembers(state, rn));
      groups.push({ name: rn, kind: 'region', groupType: regionType, defaultSelected: '', options: [], nodes: items, nodeCount: items.length, providerNotes: providerNote });
    });
    var otherItems = nodeItems(policyGroupMembers(state, '其他节点'));
    groups.push({ name: '其他节点', kind: 'region', groupType: regionType, defaultSelected: '', options: [], nodes: otherItems, nodeCount: otherItems.length, providerNotes: providerNote });
    var byName = {};
    groups.forEach(function (g) { byName[g.name] = g; });
    var out = [];
    effectiveGroupOrder(state).forEach(function (n) {
      if (byName[n]) { out.push(byName[n]); delete byName[n]; }
    });
    groups.forEach(function (g) { if (byName[g.name]) { out.push(g); delete byName[g.name]; } });
    return out;
  }

  function addGroup(state, name) {
    var v = validateGroupName(name);
    if (!v.ok) return v;
    name = v.name;
    if (listGroups(state).some(function (g) { return g.name === name; })) return { ok: false, error: ct('分组「{0}」已经存在', name) };
    if ((state.subscriptions || []).some(function (s) { return String(s.name || '').trim() === name; })) {
      return { ok: false, error: ct('已有同名订阅「{0}」，不能用作分组名', name) };
    }
    state.groups.push(name);
    return { ok: true };
  }

  function renameGroup(state, oldName, newName) {
    if (isPolicyGroup(oldName)) return { ok: false, error: ct('策略组不能重命名') };
    var v = validateGroupName(newName);
    if (!v.ok) return v;
    newName = v.name;
    var exists = listGroups(state).some(function (g) { return g.name === oldName; });
    if (!exists) return { ok: false, error: ct('分组「{0}」不存在', oldName) };
    if (newName !== oldName && listGroups(state).some(function (g) { return g.name === newName; })) {
      return { ok: false, error: ct('分组「{0}」已经存在', newName) };
    }
    if (newName !== oldName && (state.subscriptions || []).some(function (s) { return String(s.name || '').trim() === newName; })) {
      return { ok: false, error: ct('已有同名订阅「{0}」，不能用作分组名', newName) };
    }
    var updated = 0;
    state.nodes.forEach(function (n) { if (n.groupName === oldName) { n.groupName = newName; updated++; } });
    var idx = state.groups.indexOf(oldName);
    if (idx !== -1) state.groups[idx] = newName;
    if (state.settings && Array.isArray(state.settings.groupOrder)) {
      state.settings.groupOrder = state.settings.groupOrder.map(function (n) { return n === oldName ? newName : n; });
    }
    return { ok: true, updatedNodes: updated };
  }

  function deleteGroup(state, name) {
    if (isPolicyGroup(name)) return { ok: false, error: ct('策略组不能删除') };
    var count = state.nodes.filter(function (n) { return n.groupName === name; }).length;
    if (count > 0) return { ok: false, error: ct('分组「{0}」里还有 {1} 个节点，请先把节点移到其它分组或删掉', name, count) };
    state.groups = state.groups.filter(function (g) { return g !== name; });
    return { ok: true };
  }

  // 把源分组的全部节点移动到目标分组（目标可以是「全部节点」或任一自定义分组）。
  // 移动后节点名第一段随之变化；与目标分组已有节点重名时，先补第 5 段协议名
  // 区分，仍重名的跳过并留在原分组。
  function moveGroupNodes(state, fromName, toName) {
    if (isPolicyGroup(fromName) || (toName !== ALL_GROUP && isPolicyGroup(toName))) return { ok: false, error: ct('策略组不能移动节点') };
    if (fromName === toName) return { ok: false, error: ct('目标分组与源分组相同') };
    var known = listGroups(state).map(function (g) { return g.name; });
    if (known.indexOf(fromName) === -1) return { ok: false, error: ct('分组「{0}」不存在', fromName) };
    if (known.indexOf(toName) === -1) return { ok: false, error: ct('分组「{0}」不存在', toName) };
    var taken = {};
    state.nodes.forEach(function (n) { if (n.groupName !== fromName) taken[buildNodeName(n)] = true; });
    var moved = 0, skipped = 0;
    state.nodes.forEach(function (n) {
      if (n.groupName !== fromName) return;
      var origSuffix = n.suffix;
      n.groupName = toName;
      if (taken[buildNodeName(n)]) {
        if (!n.suffix) n.suffix = n.type;
        if (taken[buildNodeName(n)]) {
          n.groupName = fromName; n.suffix = origSuffix; skipped++; return;
        }
      }
      taken[buildNodeName(n)] = true;
      moved++;
    });
    if (moved > 0 && toName !== ALL_GROUP && state.groups.indexOf(toName) === -1) state.groups.push(toName);
    return { ok: true, moved: moved, skipped: skipped };
  }

  // 国家代码 → 节点名用的地区名（须含地区关键词，才能被地区策略组 filter 命中）
  var COUNTRY_NAMES = { JP: '日本', US: '美国', TW: '台湾', HK: '香港', SG: '新加坡', KR: '韩国', DE: '德国', GB: '英国', FR: '法国', CA: '加拿大', AU: '澳大利亚', NL: '荷兰', IN: '印度', RU: '俄罗斯', IT: '意大利', ES: '西班牙', CH: '瑞士', SE: '瑞典', NO: '挪威', FI: '芬兰', DK: '丹麦', PL: '波兰', TR: '土耳其', BR: '巴西', MX: '墨西哥', AR: '阿根廷', CL: '智利', ZA: '南非', EG: '埃及', NG: '尼日利亚', KE: '肯尼亚', IL: '以色列', AE: '阿联酋', SA: '沙特', TH: '泰国', VN: '越南', MY: '马来西亚', ID: '印尼', PH: '菲律宾', CN: '中国', MO: '澳门', NZ: '新西兰', IE: '爱尔兰', AT: '奥地利', BE: '比利时', CZ: '捷克', PT: '葡萄牙', GR: '希腊', HU: '匈牙利', UA: '乌克兰', RO: '罗马尼亚', KZ: '哈萨克斯坦', PK: '巴基斯坦', BD: '孟加拉', MM: '缅甸', KH: '柬埔寨', IS: '冰岛', LU: '卢森堡', EE: '爱沙尼亚', LV: '拉脱维亚', LT: '立陶宛', HR: '克罗地亚', RS: '塞尔维亚', BG: '保加利亚', GE: '格鲁吉亚', AM: '亚美尼亚', AZ: '阿塞拜疆', BY: '白俄罗斯', PE: '秘鲁', CO: '哥伦比亚', VE: '委内瑞拉', UY: '乌拉圭', EC: '厄瓜多尔', PA: '巴拿马', CU: '古巴' };
  function countryNameByCode(code) { return COUNTRY_NAMES[String(code || '').toUpperCase()] || ''; }
  // Cloudflare 公布的 IPv4 段：入口 IP 落在这里说明是 CDN 前置，查到的只是入口、定不了出口国家
  var CF_V4_RANGES = ['103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '104.16.0.0/13', '104.24.0.0/14', '108.162.192.0/18', '131.0.72.0/22', '141.101.64.0/18', '162.158.0.0/15', '172.64.0.0/13', '173.245.48.0/20', '188.114.96.0/20', '190.93.240.0/20', '197.234.240.0/22', '198.41.128.0/17'];
  function ipNum(ip) { var ps = String(ip).split('.'); if (ps.length !== 4) return -1; var n = 0; for (var i = 0; i < 4; i++) { var v = Number(ps[i]); if (!(v >= 0 && v <= 255)) return -1; n = n * 256 + v; } return n; }
  function isCloudflareIp(ip) {
    var n = ipNum(ip); if (n < 0) return false;
    return CF_V4_RANGES.some(function (cidr) {
      var seg = cidr.split('/'); var base = ipNum(seg[0]); var bits = Number(seg[1]);
      var mask = bits === 0 ? 0 : (0xFFFFFFFF << (32 - bits)) >>> 0;
      return ((n & mask) >>> 0) === ((base & mask) >>> 0);
    });
  }
  // 节点身份：同分组内判断「相同节点」用——类型+地址+端口+账号凭据+传输方式，
  // 与显示名无关（同一节点换个地点名/备注导入，也算重复，不重复导入）
  function nodeIdentity(node) {
    var d = node.details || {};
    var cred = d.uuid || d.password || d.auth || '';
    if (node.type === 'ss') cred = (d.method || '') + ':' + cred;
    if (node.type === 'tuic') cred = (d.uuid || '') + ':' + (d.password || '');
    return [node.type, String(node.server || '').toLowerCase(), node.port || '', cred, d.network || ''].join('|');
  }
  function addNode(state, node) {
    var idkey = nodeIdentity(node);
    var isDup = state.nodes.some(function (n) { return n.groupName === node.groupName && nodeIdentity(n) === idkey; });
    if (isDup) {
      node.name = buildNodeName(node);
      return { ok: false, dup: true, error: ct('节点重复：{0} 已在该分组中', node.name) };
    }
    // 名字撞了但不是同一个节点（同分组同地址同端口、协议或账号不同）：
    // 自动在第 5 段补协议名区分，补完还撞就再补序号，直接导入、不跳过
    var taken = function () { return state.nodes.some(function (n) { return buildNodeName(n) === buildNodeName(node); }); };
    var suffixed = false;
    if (taken()) {
      if (!node.suffix) node.suffix = node.type;
      if (taken()) {
        var base = node.suffix, k = 2;
        do { node.suffix = base + k; k++; } while (taken());
      }
      suffixed = true;
    }
    node.name = buildNodeName(node);
    node.id = node.id || uid();
    state.nodes.push(node);
    if (node.groupName !== ALL_GROUP && state.groups.indexOf(node.groupName) === -1) state.groups.push(node.groupName);
    return { ok: true, node: node, suffixed: suffixed };
  }

  // ---------------------------------------------------------------------------
  // 订阅
  // ---------------------------------------------------------------------------
  function autoSubName(url) {
    try {
      var h = new URL(url).hostname.replace(/^www\./, '');
      return h || 'subscription';
    } catch (e) { return 'subscription'; }
  }

  function maskUrl(url) {
    try {
      var u = new URL(url);
      return u.protocol + '//' + u.hostname + '/••••••';
    } catch (e) { return '••••••'; }
  }

  function addSubscription(state, name, url) {
    url = String(url || '').trim();
    if (!/^https?:\/\/\S+$/i.test(url)) return { ok: false, error: ct('不是有效的 http(s) 链接') };
    if (state.subscriptions.some(function (s) { return s.url === url; })) return { ok: false, error: ct('该订阅链接已经存在') };
    name = String(name || '').trim() || autoSubName(url);
    var v = validateSubscriptionName(state, name);
    if (!v.ok) return v;
    name = v.name;
    var sub = { id: uid(), name: name, url: url };
    state.subscriptions.push(sub);
    return { ok: true, sub: sub };
  }

  // ---------------------------------------------------------------------------
  // 内网域名：公司/家庭内网域名走系统 DNS 解析，并跳过 fake-ip（设置页可填）
  // 每项支持 hb.com（按 +.hb.com 处理，覆盖自身及子域名）、+.hb.com、*.hb.com
  // ---------------------------------------------------------------------------
  var INTRANET_DOMAIN_RE = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
  function normalizeIntranetDomain(raw) {
    var s = String(raw == null ? '' : raw).trim().toLowerCase();
    if (!s) return { ok: false };
    var prefix = '+.';
    if (s.slice(0, 2) === '+.') { prefix = '+.'; s = s.slice(2); }
    else if (s.slice(0, 2) === '*.') { prefix = '*.'; s = s.slice(2); }
    else if (s.charAt(0) === '.') { s = s.slice(1); }
    if (s.slice(-1) === '.') s = s.slice(0, -1);
    if (!INTRANET_DOMAIN_RE.test(s)) return { ok: false };
    var labels = s.split('.');
    // 末段纯数字视为 IP（如 10.0.0.1），不接受
    if (/^\d+$/.test(labels[labels.length - 1])) return { ok: false };
    return { ok: true, value: prefix + s };
  }
  function parseIntranetDomains(input) {
    var raw = Array.isArray(input) ? input : String(input == null ? '' : input).split(/[\s,;，；]+/);
    var list = [], bad = [], seen = {};
    raw.forEach(function (item) {
      var s = String(item == null ? '' : item).trim();
      if (!s) return;
      var r = normalizeIntranetDomain(s);
      if (!r.ok) { bad.push(s); return; }
      if (seen[r.value]) return;
      seen[r.value] = true;
      list.push(r.value);
    });
    if (bad.length) return { ok: false, list: list, bad: bad, error: ct('内网域名格式不正确：{0}', bad.join('、')) };
    return { ok: true, list: list, bad: [], error: '' };
  }

  // TUN 排除的局域网/内网网段（route-exclude-address）：
  // RFC1918 私有地址 + CGNAT + 回环 + 链路本地 + 组播/保留 + IPv6 回环/ULA/链路本地/组播
  var LAN_ROUTE_EXCLUDE = [
    '10.0.0.0/8',
    '100.64.0.0/10',
    '127.0.0.0/8',
    '169.254.0.0/16',
    '172.16.0.0/12',
    '192.168.0.0/16',
    '224.0.0.0/4',
    '240.0.0.0/4',
    '::1/128',
    'fc00::/7',
    'fe80::/10',
    'ff00::/8'
  ];

  // ---------------------------------------------------------------------------
  // 完整 YAML 导出（通用模板 + 用户自己的节点与订阅）
  // ---------------------------------------------------------------------------
  function generateFullYaml(state) {
    var subs = state.subscriptions || [];
    var out = [];
    out.push('# 由「Clash YML 配置工具」生成 —— Clash / mihomo 配置');
    out.push('# 分组方式与规则来自 Bettbox 托管模式内置脚本（github.com/appshubcc/Bettbox），');
    out.push('# 规则集来自 appshubcc/bett-rules，脚本源流为 AIsouler/MyClash，特此致谢。');
    out.push('# 节点、分组与订阅都由使用者自行添加，工具本身不含任何预置节点数据。');
    out.push('');

    var customGroups = listGroups(state).filter(function (g) { return g.custom; }).map(function (g) { return g.name; });

    // 订阅来源
    if (subs.length) {
      out.push('proxy-providers:');
      subs.forEach(function (s) {
        out.push('  ' + yamlScalar(s.name) + ':');
        out.push('    type: http');
        out.push('    interval: 1800');
        out.push('    health-check:');
        out.push('      enable: true');
        out.push('      url: https://www.gstatic.com/generate_204');
        out.push('      interval: 300');
        out.push('    proxy: DIRECT');
        out.push('    url: ' + yamlQuote(s.url));
        out.push('    override:');
        out.push('      udp: true');
      });
      out.push('');
    }
    out.push('global-ua: clash.meta');
    out.push('');

    // 全局
    out.push('external-controller: 127.0.0.1:9090');
    out.push('mixed-port: 7890');
    out.push('allow-lan: true');
    out.push('mode: rule');
    out.push('log-level: info');
    out.push('ipv6: false');
    out.push('');

    // sniffer
    out.push('sniffer:');
    out.push('  enable: true');
    out.push('  sniff:');
    out.push('    HTTP:');
    out.push('      ports: [80, 8080-8880]');
    out.push('      override-destination: true');
    out.push('    TLS:');
    out.push('      ports: [443, 8443]');
    out.push('    QUIC:');
    out.push('      ports: [443, 8443]');
    out.push('');

    var settings = state.settings || {};
    var tplServices = templateServiceNames(settings.template);

    // tun（设置页开关：启用 TUN / 自动路由 / 严格路由 / 排除局域网；关闭时只输出 enable: false）
    var tunEnable = settings.tunEnable !== false;
    var tunAutoRoute = settings.tunAutoRoute !== false;
    var tunStrictRoute = tunAutoRoute && settings.tunStrictRoute !== false;
    out.push('tun:');
    out.push('  enable: ' + tunEnable);
    if (tunEnable) {
      out.push('  stack: mixed');
      out.push('  mtu: 9000');
      out.push('  dns-hijack:');
      out.push('    - "any:53"');
      out.push('    - "tcp://any:53"');
      out.push('  auto-route: ' + tunAutoRoute);
      out.push('  auto-redirect: ' + tunAutoRoute);
      out.push('  strict-route: ' + tunStrictRoute);
      // 局域网/内网网段排除：这些目标地址不进入 TUN（route-exclude-address 需 auto-route 开启），
      // 避免严格路由下局域网设备访问、mDNS/SSDP 发现、内网 DNS 等异常
      if (tunAutoRoute && settings.tunBypassLan !== false) {
        out.push('  route-exclude-address:');
        LAN_ROUTE_EXCLUDE.forEach(function (cidr) {
          out.push('    - ' + (cidr.indexOf(':') !== -1 ? '"' + cidr + '"' : cidr));
        });
      }
      out.push('  auto-detect-interface: true');
    }
    out.push('');

    // dns（方案在设置里切换，默认 Bettbox：按服务分家解析——国内域名直连
    // 解析、国外服务域名走各自的代理组解析、节点域名用国内 DoH 解析；
    // classic 为经典方案：国内 DoH 主解析 + 国外 fallback 按 geoip 兜底校验）
    // 内网域名（设置页可填）：在 nameserver-policy 里指向 system，并加入 fake-ip-filter
    var dnsScheme = settings.dnsScheme === 'classic' ? 'classic' : 'bettbox';
    var intranet = parseIntranetDomains(settings.intranetDomains || []).list;
    var intranetPolicyLines = intranet.map(function (d) { return yamlQuote(d) + ': system'; });
    var dohDirect = '["https://223.5.5.5/dns-query#DIRECT", "https://1.12.12.12/dns-query#DIRECT"]';
    // fake-ip-filter 共用：私有/内网域名与服务域名不走 fake-ip，并追加用户填写的内网域名
    var fakeFilter = ['"*"', 'rule-set:cn', 'rule-set:geolocation-cn', 'rule-set:microsoft_cn', 'rule-set:games_cn', 'rule-set:apple_cn', 'rule-set:nvidia_cn', 'rule-set:synology', 'rule-set:private', 'rule-set:fakeip_filter', 'rule-set:connectcheck', 'rule-set:googlefcm'];
    intranet.forEach(function (d) { fakeFilter.push(yamlQuote(d)); });
    out.push('dns:');
    out.push('  enable: true');
    if (dnsScheme === 'bettbox') {
      out.push('  ipv6: true');
      out.push('  cache-algorithm: arc');
      out.push('  default-nameserver: ["223.6.6.6#DIRECT", "119.29.29.29#DIRECT"]');
      out.push('  enhanced-mode: fake-ip');
      out.push('  fake-ip-filter: [' + fakeFilter.join(', ') + ']');
      out.push('  fake-ip-range: 198.18.0.1/15');
      out.push('  fake-ip-range6: 2001:2::1/48');
      out.push('  nameserver: ["tcp://1.1.1.1#默认代理", "8.8.8.8#默认代理"]');
      out.push('  nameserver-policy:');
      out.push('    "*": system');
      out.push('    rule-set:private: system');
      intranetPolicyLines.forEach(function (l) { out.push('    ' + l); });
      out.push('    rule-set:douyin: ["180.184.1.1#DIRECT", "180.184.2.2#DIRECT"]');
      [['ai', 'AI'], ['youtube', 'YouTube'], ['google', 'Google'], ['telegram', 'Telegram'], ['github', 'GitHub'], ['tiktok', 'TikTok'], ['twitter', 'Twitter'], ['meta', 'Meta'], ['netflix', 'Netflix'], ['cryptocurrency', 'Crypto']].forEach(function (pg) {
        if (tplServices.indexOf(pg[1]) === -1) return;
        out.push('    rule-set:' + pg[0] + ': ["tcp://1.1.1.1#' + pg[1] + '", "8.8.8.8#' + pg[1] + '"]');
      });
      out.push('    "rule-set:cn,geolocation-cn,microsoft_cn,games_cn,apple_cn,nvidia_cn,synology": ' + dohDirect);
      out.push('  proxy-server-nameserver: ' + dohDirect);
      out.push('  direct-nameserver: ' + dohDirect);
      out.push('  direct-nameserver-follow-policy: true');
    } else {
      // 经典方案：国内 DoH 主解析 + 国外加密 fallback 兜底校验。
      // 防泄漏：只在本机回环监听、引导/国内/节点/直连解析全部走加密 DoH（DIRECT），
      // 国外 fallback 全部加密且走默认代理，不再出现明文 UDP 或直连境外 DNS。
      out.push('  listen: 127.0.0.1:53');
      out.push('  ipv6: false');
      out.push('  cache-algorithm: arc');
      // default-nameserver 用 IP 型 DoH 做引导（无明文 UDP）
      out.push('  default-nameserver: ' + dohDirect);
      out.push('  enhanced-mode: fake-ip');
      out.push('  fake-ip-filter: [' + fakeFilter.join(', ') + ']');
      out.push('  fake-ip-range: 198.18.0.1/16');
      out.push('  nameserver-policy:');
      out.push('    "*": system');
      out.push('    rule-set:private: system');
      intranetPolicyLines.forEach(function (l) { out.push('    ' + l); });
      out.push('  nameserver: ' + dohDirect);
      out.push('  proxy-server-nameserver: ' + dohDirect);
      out.push('  direct-nameserver: ' + dohDirect);
      out.push('  direct-nameserver-follow-policy: true');
      out.push('  fallback: ["https://1.1.1.1/dns-query#默认代理", "https://1.0.0.1/dns-query#默认代理", "tls://8.8.8.8:853#默认代理", "tls://8.8.4.4:853#默认代理"]');
      out.push('  fallback-filter:');
      out.push('    geoip: true');
      out.push('    geoip-code: CN');
      out.push('    ipcidr:');
      out.push('      - 0.0.0.0/8');
      out.push('      - 10.0.0.0/8');
      out.push('      - 100.64.0.0/10');
      out.push('      - 127.0.0.0/8');
      out.push('      - 169.254.0.0/16');
      out.push('      - 172.16.0.0/12');
      out.push('      - 192.168.0.0/16');
      out.push('      - 198.18.0.0/15');
      out.push('      - 224.0.0.0/4');
      out.push('      - 240.0.0.0/4');
    }
    out.push('');

    // hosts（设置里可关）：钉死 DoH 服务器地址防劫持/环路 + 修复 Google Play 下载
    if (!state.settings || state.settings.hostsOptimize !== false) {
      out.push('hosts:');
      out.push('  services.googleapis.cn: services.googleapis.com');
      out.push('  dns.alidns.com: [223.5.5.5, 223.6.6.6, "2400:3200::1", "2400:3200:baba::1"]');
      out.push('  doh.pub: [120.53.53.53, 1.12.12.12, "2402:4e00:1::", "2402:4e00::"]');
      out.push('');
    }

    // proxies：先输出两个内置直连代理（供「直连」组二选一），再输出用户节点
    out.push('proxies:');
    out.push('  - {name: "🇨🇳 直连 | IPv4优先", type: direct, ip-version: ipv4-prefer}');
    out.push('  - {name: "🇨🇳 直连 | IPv6优先", type: direct, ip-version: ipv6-prefer}');
    state.nodes.forEach(function (n) { out.push(nodeYaml(n)); });
    out.push('');

    // proxy-groups：Bettbox 托管模式的分组结构（静态等价实现：地区组用
    // include-all + filter 动态收录节点，服务组成员为组名引用）。
    // 分组顺序可由「分流预览」拖动调整（保存在 settings.groupOrder）。
    out.push('proxy-groups:');
    var groupEntries = [];
    function pushGroup(name, line) { groupEntries.push({ name: name, line: line }); }
    var svcBase = ['默认代理', '手动选择'].concat(REGION_NAMES, ['其他节点']);
    function icon(file) { return ', icon: "' + ICON_BASE + file + '"'; }
    pushGroup('默认代理', '  - {name: 默认代理, type: select, proxies: [' + REGION_NAMES.concat(['其他节点', '手动选择']).join(', ') + ']' + icon('common/Proxy.svg') + ', empty-fallback: REJECT}');
    var subGroups = subscriptionGroupNames(state);
    var manualHeads = customGroups.concat(subGroups);
    if (manualHeads.length) {
      // 用户自定义分组与订阅分组挂在「手动选择」下面作为下级分组：手动选择
      // 先列出这些分组。自定义分组的节点只从分组进入、不再平铺在手动选择里
      // （exclude-filter 按组名前缀排除）；订阅分组的成员是订阅提供的节点
      // （use 引用订阅源），无法按名字前缀排除，仍会同时出现在手动选择里。
      // 其余节点仍由 include-all 收录
      var manualExclude = '🇨🇳 直连' + customGroups.map(function (g) { return '|^' + escapeRegExp(g) + '\\\\|'; }).join('');
      pushGroup('手动选择', '  - {name: 手动选择, type: select, proxies: [' + manualHeads.join(', ') + '], include-all: true, exclude-filter: "' + manualExclude + '"' + icon('common/Static.svg') + ', empty-fallback: REJECT}');
      customGroups.forEach(function (g) {
        pushGroup(g, '  - {name: ' + g + ', type: select, include-all: true, filter: "^' + escapeRegExp(g) + '\\\\|"}');
      });
      subGroups.forEach(function (g) {
        pushGroup(g, '  - {name: ' + g + ', type: select, use: [' + g + '], empty-fallback: REJECT}');
      });
    } else {
      pushGroup('手动选择', '  - {name: 手动选择, type: select, include-all: true, exclude-filter: "🇨🇳 直连"' + icon('common/Static.svg') + ', empty-fallback: REJECT}');
    }
    SERVICE_GROUP_DEFS.forEach(function (sv) {
      if (tplServices.indexOf(sv.name) === -1) return;
      var members = svcBase.slice();
      if (sv.direct) members.push('直连');
      var line = '  - {name: ' + sv.name + ', type: select, proxies: [' + members.join(', ') + ']';
      if (sv.defaultSelected) line += ', default-selected: ' + sv.defaultSelected;
      line += icon(sv.icon) + ', empty-fallback: REJECT}';
      pushGroup(sv.name, line);
    });
    pushGroup('AdBlock', '  - {name: AdBlock, type: select, proxies: [REJECT, PASS, 直连, 默认代理]' + icon('common/AdBlock.svg') + ', empty-fallback: REJECT}');
    pushGroup('直连', '  - {name: 直连, type: select, proxies: ["🇨🇳 直连 | IPv4优先", "🇨🇳 直连 | IPv6优先"], default-selected: "🇨🇳 直连 | IPv4优先"' + icon('flag/China.svg') + ', empty-fallback: REJECT}');
    // 地区组与「其他节点」的类型可在设置里选（默认 select 与 Bettbox 方案一致；
    // url-test 定时测速自动用最快的活节点，fallback 按顺序用第一个活节点、失效顺延）
    var regionType = (state.settings && (state.settings.regionGroupType === 'url-test' || state.settings.regionGroupType === 'fallback')) ? state.settings.regionGroupType : 'select';
    var regionAuto = regionType === 'url-test' ? ', url: https://www.gstatic.com/generate_204, interval: 300, tolerance: 50'
      : regionType === 'fallback' ? ', url: https://www.gstatic.com/generate_204, interval: 300' : '';
    REGION_NAMES.forEach(function (rn) {
      pushGroup(rn, '  - {name: ' + rn + ', type: ' + regionType + ', include-all: true, filter: "' + REGION_FILTERS[rn] + '"' + icon(REGION_ICONS[rn]) + regionAuto + ', empty-fallback: REJECT}');
    });
    pushGroup('其他节点', '  - {name: 其他节点, type: ' + regionType + ', include-all: true, exclude-filter: "' + OTHER_EXCLUDE + '"' + icon('common/WorldMap.svg') + regionAuto + ', empty-fallback: REJECT}');
    // 按用户拖动后的分组顺序输出（未指定顺序时为标准 Bettbox 顺序）
    var groupOrder = effectiveGroupOrder(state);
    var groupLineByName = {};
    groupEntries.forEach(function (ge) { if (!groupLineByName[ge.name]) groupLineByName[ge.name] = ge.line; });
    var groupEmitted = {};
    groupOrder.forEach(function (n) {
      if (groupLineByName[n] && !groupEmitted[n]) { out.push(groupLineByName[n]); groupEmitted[n] = true; }
    });
    groupEntries.forEach(function (ge) {
      if (!groupEmitted[ge.name]) { out.push(ge.line); groupEmitted[ge.name] = true; }
    });
    out.push('');

    // rules（用户自定义顺序与目标；为空时兜底 MATCH；MATCH 之后的规则不会生效，
    // 导出时按 mihomo 实际语义截断到第一个 MATCH，避免把死规则写进配置）
    out.push('rules:');
    var ruleList = (state.rules && state.rules.length) ? state.rules : [{ type: 'MATCH', payload: '', target: '默认代理' }];
    ruleList = rulesForExport(ruleList);
    // 只输出目标策略组确实存在的规则（模板裁剪服务组后，旧规则或自定义规则指向被裁掉的组会生成坏配置）
    var validTargets = { DIRECT: true, REJECT: true, 'REJECT-DROP': true, PASS: true, GLOBAL: true };
    groupEntries.forEach(function (ge) { validTargets[ge.name] = true; });
    ruleList = ruleList.filter(function (r) { return r && validTargets[r.target]; });
    if (!ruleList.length) ruleList = [{ type: 'MATCH', payload: '', target: '默认代理' }];
    ruleList.forEach(function (r) {
      if (r.name) out.push('  # ' + String(r.name).replace(/[\r\n]+/g, ' '));
      if (r.type === 'MATCH') { out.push('  - MATCH,' + r.target); return; }
      var line = '  - ' + r.type + ',' + r.payload + ',' + r.target;
      if (r.noResolve) line += ',no-resolve';
      out.push(line);
    });
    out.push('');

    // rule-providers（Bettbox 的规则集仓库 appshubcc/bett-rules，与其托管模式一致）
    out.push('rule-providers:');
    var rpBase = 'https://cdn.jsdelivr.net/gh/appshubcc/bett-rules@meta/geo/';
    var rpList = [
      ['private', 'domain', 'geosite/private.mrs'],
      ['private_ip', 'ipcidr', 'geoip/private.mrs'],
      ['category-ads', 'domain', 'geosite/category-ads.mrs'],
      ['geolocation-cn', 'domain', 'geosite/geolocation-cn.mrs'],
      ['microsoft_cn', 'domain', 'geosite/microsoft@cn.mrs'],
      ['games_cn', 'domain', 'geosite/category-games@cn.mrs'],
      ['games_download_cn', 'domain', 'geosite/category-game-platforms-download@cn.mrs'],
      ['apple_cn', 'domain', 'geosite/apple@cn.mrs'],
      ['nvidia_cn', 'domain', 'geosite/nvidia@cn.mrs'],
      ['synology', 'domain', 'geosite/synology.mrs'],
      ['ai', 'domain', 'geosite/category-ai-!cn.mrs'],
      ['youtube', 'domain', 'geosite/youtube.mrs'],
      ['googlefcm', 'domain', 'geosite/googlefcm.mrs'],
      ['google', 'domain', 'geosite/google.mrs'],
      ['telegram', 'domain', 'geosite/telegram.mrs'],
      ['github', 'domain', 'geosite/github.mrs'],
      ['microsoft', 'domain', 'geosite/microsoft.mrs'],
      ['apple', 'domain', 'geosite/apple.mrs'],
      ['steam', 'domain', 'geosite/steam.mrs'],
      ['tiktok', 'domain', 'geosite/tiktok.mrs'],
      ['twitter', 'domain', 'geosite/twitter.mrs'],
      ['meta', 'domain', 'geosite/meta.mrs'],
      ['netflix', 'domain', 'geosite/netflix.mrs'],
      ['cryptocurrency', 'domain', 'geosite/category-cryptocurrency.mrs'],
      ['geolocation-!cn', 'domain', 'geosite/geolocation-!cn.mrs'],
      ['cn_ip', 'ipcidr', 'geoip/cn.mrs'],
      ['openai_ip', 'ipcidr', 'geoip/openai.mrs'],
      ['google_ip', 'ipcidr', 'geoip/google.mrs'],
      ['telegram_ip', 'ipcidr', 'geoip/telegram.mrs'],
      ['microsoft_ip', 'ipcidr', 'geoip/microsoft.mrs'],
      ['apple_ip', 'ipcidr', 'geoip/apple.mrs'],
      ['steam_ip', 'ipcidr', 'geoip/steam.mrs'],
      ['tiktok_ip', 'ipcidr', 'geoip/tiktok.mrs'],
      ['twitter_ip', 'ipcidr', 'geoip/twitter.mrs'],
      ['facebook_ip', 'ipcidr', 'geoip/facebook.mrs'],
      ['netflix_ip', 'ipcidr', 'geoip/netflix.mrs']
    ];
    // DNS fake-ip-filter / nameserver-policy 引用：cn、fakeip_filter、connectcheck
    // 两种 DNS 方案都用到；douyin 仅 Bettbox 方案的策略组 DNS 策略使用
    if (dnsScheme === 'bettbox') rpList.push(['douyin', 'domain', 'geosite/douyin.mrs']);
    rpList.push(['cn', 'domain', 'geosite/cn.mrs']);
    rpList.push(['fakeip_filter', 'domain', 'geosite/fakeip-filter.mrs']);
    rpList.push(['connectcheck', 'domain', 'geosite/connectivity-check.mrs']);
    rpList.forEach(function (p) {
      out.push('  ' + p[0] + ': {type: http, behavior: ' + p[1] + ', format: mrs, interval: 86400, url: "' + rpBase + p[2] + '", path: ./ruleset/' + p[0] + '.mrs}');
    });
    out.push('');
    return out.join('\n');
  }

  // ------------------------------------------------------------ 节点 → 分享链接
  function b64encodeUtf8(str) {
    if (typeof btoa !== 'undefined') return btoa(unescape(encodeURIComponent(str)));
    return Buffer.from(str, 'utf8').toString('base64');
  }
  function b64urlEncodeUtf8(str) {
    return b64encodeUtf8(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function buildShareLink(node) {
    var d = node.details || {};
    var name = buildNodeName(node);
    var sni = pickSni(d);
    var fp = pickFingerprint(d);
    var alpn = alpnList(d);
    var q = [];
    function add(k, v) { if (v !== undefined && v !== null && v !== '') q.push(k + '=' + encodeURIComponent(v)); }
    var addr = node.server + ':' + node.port;
    var frag = '#' + encodeURIComponent(name);
    if (node.type === 'vless') {
      if (d.flow) add('flow', d.flow);
      if (d.encryption && d.encryption !== 'none') add('encryption', d.encryption);
      if (d.realityPublicKey) { add('security', 'reality'); add('pbk', d.realityPublicKey); add('sid', d.realityShortId); }
      else if (d.tls) add('security', 'tls');
      add('sni', sni); add('fp', fp);
      if (alpn.length) add('alpn', alpn.join(','));
      var net = d.network || 'tcp';
      add('type', net);
      if (net === 'ws') { add('host', d.transportHost); add('path', d.transportPath); }
      if (net === 'grpc') add('serviceName', pickServiceName(d));
      if (net === 'xhttp') { add('path', d.transportPath); add('host', d.transportHost); add('mode', pickXhttpMode(d)); }
      if (d.skipCertVerify) add('allowInsecure', '1');
      return 'vless://' + encodeURIComponent(d.uuid || '') + '@' + addr + (q.length ? '?' + q.join('&') : '') + frag;
    }
    if (node.type === 'vmess') {
      var o = { v: '2', ps: name, add: node.server, port: String(node.port), id: d.uuid || '', aid: String(d.alterId || 0), scy: pickCipher(d) || 'auto', net: d.network || 'tcp', type: 'none', host: d.transportHost || '', path: d.transportPath || '', tls: d.tls ? 'tls' : '', sni: sni, alpn: alpn.join(','), fp: fp };
      return 'vmess://' + b64encodeUtf8(JSON.stringify(o));
    }
    if (node.type === 'trojan') {
      add('sni', sni); add('fp', fp);
      if (alpn.length) add('alpn', alpn.join(','));
      if (d.network && d.network !== 'tcp') { add('type', d.network); add('host', d.transportHost); add('path', d.transportPath); }
      if (d.skipCertVerify) add('allowInsecure', '1');
      return 'trojan://' + encodeURIComponent(d.password || '') + '@' + addr + (q.length ? '?' + q.join('&') : '') + frag;
    }
    if (node.type === 'ss') {
      return 'ss://' + b64urlEncodeUtf8((d.method || d.cipher || '') + ':' + (d.password || '')) + '@' + addr + frag;
    }
    if (node.type === 'hysteria2') {
      add('sni', sni);
      if (d.skipCertVerify) add('insecure', '1');
      add('obfs', d.obfs); add('obfs-password', d.obfsPassword);
      if (alpn.length) add('alpn', alpn.join(','));
      return 'hysteria2://' + encodeURIComponent(d.password || '') + '@' + addr + (q.length ? '?' + q.join('&') : '') + frag;
    }
    if (node.type === 'tuic') {
      add('sni', sni);
      if (alpn.length) add('alpn', alpn.join(','));
      add('congestion_control', pickCongestion(d)); add('udp_relay_mode', d.udpRelayMode);
      if (d.skipCertVerify) add('allow_insecure', '1');
      return 'tuic://' + encodeURIComponent(d.uuid || '') + ':' + encodeURIComponent(d.password || '') + '@' + addr + (q.length ? '?' + q.join('&') : '') + frag;
    }
    if (node.type === 'anytls') {
      if (d.skipCertVerify) add('insecure', '1');
      add('sni', sni); add('fp', fp);
      if (alpn.length) add('alpn', alpn.join(','));
      return 'anytls://' + encodeURIComponent(d.password || '') + '@' + addr + (q.length ? '?' + q.join('&') : '') + frag;
    }
    throw new Error(ct('不支持的协议：{0}', node.type));
  }

  // ------------------------------------------------------------ 订阅内容解码
  // 支持：base64 内容（标准 / URL 安全 / 无填充 / 双层编码，解码后可以是链接
  // 列表或 Clash YAML）、一行一条的链接列表、Clash 配置 YAML。
  // ---------------------------------------------------------------------------
  // 订阅流量余量（subscription-userinfo 响应头）
  // ---------------------------------------------------------------------------
  // Clash Verge / Clash Meta / OpenClash 等客户端靠订阅响应里的
  //   subscription-userinfo: upload=...; download=...; total=...; expire=...
  // 显示已用流量、总流量、到期时间与进度条。本工具把多个源订阅聚合成一份
  // 新配置后重新分发，必须把源订阅的余量合并后继续透传，否则客户端看不到余量。
  var USERINFO_KEYS = ['upload', 'download', 'total', 'expire'];

  // 严格解析：只接受四个非负整数字段；未知字段（reset_day / plan 等）与
  // 任意非法内容一律忽略，保证放进 HTTP 响应头的永远是可预期的数字串。
  function parseUserinfo(raw) {
    var text = String(raw == null ? '' : raw).trim();
    if (!text || text.length > 512) return null;
    var out = {};
    var saw = false;
    text.split(';').forEach(function (part) {
      var m = /^\s*([A-Za-z][A-Za-z0-9_-]*)\s*=\s*(\d+(?:\.\d+)?)\s*$/.exec(part);
      if (!m) return;
      var key = m[1].toLowerCase();
      if (USERINFO_KEYS.indexOf(key) === -1) return;
      var num = Number(m[2]);
      if (!isFinite(num) || num < 0) return;
      out[key] = Math.floor(num);
      saw = true;
    });
    return saw ? out : null;
  }

  // 固定字段顺序输出标准字符串；页面生成链接参数与 Worker 写响应头共用同一格式。
  function formatUserinfo(obj) {
    if (!obj || typeof obj !== 'object') return '';
    return USERINFO_KEYS.filter(function (k) {
      return typeof obj[k] === 'number' && isFinite(obj[k]) && obj[k] >= 0;
    }).map(function (k) { return k + '=' + Math.floor(obj[k]); }).join('; ');
  }

  function normalizeUserinfo(raw) {
    return formatUserinfo(parseUserinfo(raw));
  }

  // 多个源订阅合并：流量类字段求和，到期时间取最早（最小值）。
  function mergeUserinfo(items) {
    var out = {};
    (items || []).forEach(function (it) {
      var o = typeof it === 'string' ? parseUserinfo(it) : (it && typeof it === 'object' ? it : null);
      if (!o) return;
      USERINFO_KEYS.forEach(function (k) {
        if (typeof o[k] !== 'number' || !isFinite(o[k]) || o[k] < 0) return;
        if (k === 'expire') {
          if (typeof out.expire !== 'number' || o.expire < out.expire) out.expire = o.expire;
        } else out[k] = (out[k] || 0) + o[k];
      });
    });
    return Object.keys(out).length ? out : null;
  }

  // 整段输入是否只是一条 http(s) 订阅链接（允许复制时折行产生的空白）。
  // 用于导入弹窗区分「订阅链接」与「订阅内容 / 节点链接」：前者只检测有效性与节点数。
  function extractSubUrl(text) {
    var compact = String(text || '').replace(/\s+/g, '');
    if (!compact) return null;
    return /^https?:\/\/\S+$/i.test(compact) ? compact : null;
  }

  function decodeSubContent(text) {
    var body = String(text || '').trim();
    if (!body) return { links: [] };
    for (var i = 0; i < 2; i++) {
      if (/(^|\n)\s*proxies\s*:/.test(body)) return { yaml: body, links: [] };
      if (body.indexOf('://') !== -1) break;
      var compact = body.replace(/\s+/g, '');
      if (!/^[A-Za-z0-9+/=_-]+$/.test(compact) || compact.length % 4 === 1) break;
      var b64 = compact.replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      var decoded = '';
      try {
        if (typeof atob !== 'undefined') {
          var rawBytes = atob(b64);
          try { decoded = decodeURIComponent(escape(rawBytes)); } catch (e2) { decoded = rawBytes; }
        } else decoded = Buffer.from(b64, 'base64').toString('utf8');
      } catch (e) { break; }
      if (!decoded || decoded === body) break;
      body = decoded;
    }
    if (/(^|\n)\s*proxies\s*:/.test(body)) return { yaml: body, links: [] };
    var links = [];
    body.split(/\r?\n/).forEach(function (line) {
      var m = line.match(/(vmess|vless|trojan|ss|hysteria2|hy2|tuic|anytls):\/\/\S+/);
      if (m) links.push(m[0]);
    });
    return { links: links };
  }

  // ------------------------------------------------------------ Clash YAML proxies 解析（容错子集）
  function parseFlowValue(s) {
    s = s.trim();
    if (s.charAt(0) === '{' && s.charAt(s.length - 1) === '}') {
      var obj = {}; var inner = s.slice(1, -1).trim();
      splitTop(inner).forEach(function (pair) {
        var i = pair.indexOf(':');
        if (i > 0) obj[unquote(pair.slice(0, i).trim())] = parseFlowValue(pair.slice(i + 1));
      });
      return obj;
    }
    if (s.charAt(0) === '[' && s.charAt(s.length - 1) === ']') {
      var inner2 = s.slice(1, -1).trim();
      if (!inner2) return [];
      return splitTop(inner2).map(parseFlowValue);
    }
    return scalarVal(s);
  }
  function splitTop(s) {
    var parts = [], depth = 0, cur = '', inQ = null;
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if (inQ) { cur += c; if (c === inQ) inQ = null; continue; }
      if (c === '"' || c === "'") { inQ = c; cur += c; continue; }
      if (c === '{' || c === '[') depth++;
      if (c === '}' || c === ']') depth--;
      if (c === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
      cur += c;
    }
    if (cur.trim() !== '') parts.push(cur);
    return parts;
  }
  function unquote(s) {
    if (s.length >= 2 && ((s.charAt(0) === '"' && s.charAt(s.length - 1) === '"') || (s.charAt(0) === "'" && s.charAt(s.length - 1) === "'"))) return s.slice(1, -1);
    return s;
  }
  function scalarVal(s) {
    s = s.trim();
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (/^-?\d+$/.test(s)) return parseInt(s, 10);
    if (/^-?\d+\.\d+$/.test(s)) return parseFloat(s);
    return unquote(s);
  }
  function parseClashProxies(text) {
    var lines = String(text || '').split(/\r?\n/);
    var start = -1;
    for (var i = 0; i < lines.length; i++) { if (/^proxies\s*:/.test(lines[i])) { start = i; break; } }
    if (start === -1) return [];
    function nextMeaningful(from) {
      for (var k = from; k < lines.length; k++) {
        if (!lines[k].trim() || /^\s*#/.test(lines[k])) continue;
        return lines[k];
      }
      return null;
    }
    var items = [];
    var cur = null, itemIndent = -1, pendingKey = null, pendingObj = null, pendingSubKey = null;
    function flush() { if (cur) items.push(cur); cur = null; pendingKey = null; pendingObj = null; pendingSubKey = null; }
    for (var j = start + 1; j < lines.length; j++) {
      var line = lines[j];
      if (!line.trim() || /^\s*#/.test(line)) continue;
      var indent = line.match(/^\s*/)[0].length;
      if (indent === 0 && !/^\s*-/.test(line)) break; // 下一个顶层段
      var itemM = line.match(/^(\s*)-\s+(.*)$/);
      if (itemM && (itemIndent === -1 || indent === itemIndent)) {
        if (itemIndent === -1) itemIndent = indent;
        flush();
        cur = {};
        var rest = itemM[2].trim();
        if (rest) {
          if (rest.charAt(0) === '{') { cur = parseFlowValue(rest); }
          else { var kv0 = rest.match(/^([^:]+):\s*(.*)$/); if (kv0) cur[unquote(kv0[1].trim())] = parseFlowValue(kv0[2]); }
        }
        continue;
      }
      if (!cur) continue;
      var listM = line.match(/^\s*-\s+(.*)$/);
      if (listM && pendingKey && Array.isArray(cur[pendingKey]) && !pendingObj) { cur[pendingKey].push(parseFlowValue(listM[1])); continue; }
      var kv = line.match(/^\s*([^:\s][^:]*):\s*(.*)$/);
      if (!kv) continue;
      var key = unquote(kv[1].trim()), val = kv[2].trim();
      if (pendingObj && indent > pendingObj.indent) {
        if (val === '') {
          var nxt0 = nextMeaningful(j + 1);
          var nInd0 = nxt0 ? nxt0.match(/^\s*/)[0].length : -1;
          if (nxt0 && nInd0 > indent && /^\s*-\s+/.test(nxt0)) {
            pendingObj.obj[key] = [];
          } else {
            pendingObj.obj[key] = {};
            pendingSubKey = key;
            pendingObj.subIndent = indent;
          }
        } else if (pendingSubKey && indent > pendingObj.subIndent) {
          if (typeof pendingObj.obj[pendingSubKey] !== 'object') pendingObj.obj[pendingSubKey] = {};
          pendingObj.obj[pendingSubKey][key] = parseFlowValue(val);
        } else { pendingObj.obj[key] = parseFlowValue(val); pendingSubKey = null; }
        continue;
      }
      pendingObj = null; pendingKey = null; pendingSubKey = null;
      if (val === '') {
        var nxt = nextMeaningful(j + 1);
        var nInd = nxt ? nxt.match(/^\s*/)[0].length : -1;
        if (nxt && nInd > indent && /^\s*-\s+/.test(nxt)) {
          // 块状列表，例如 alpn:\n  - h2\n  - http/1.1
          cur[key] = [];
          pendingKey = key;
        } else {
          cur[key] = {};
          pendingObj = { obj: cur[key], indent: indent, subIndent: -1 };
          pendingKey = key;
        }
      } else if (val === '[]') { cur[key] = []; pendingKey = key; }
      else { cur[key] = parseFlowValue(val); pendingKey = (val.charAt(0) === '[') ? key : null; }
    }
    flush();
    return items.map(clashItemToNode).filter(Boolean);
  }
  function clashItemToNode(it) {
    if (!it || !it.server || !it.type) return null;
    var d = {};
    var name = String(it.name || '');
    if (it.uuid) d.uuid = String(it.uuid);
    if (it.password !== undefined && it.password !== null) d.password = String(it.password);
    if (it.cipher) {
      d.cipher = String(it.cipher);
      if (String(it.type) === 'ss') d.method = d.cipher;
    }
    if (it.network !== undefined && it.network !== null && it.network !== '') d.network = String(it.network);
    if (it.tls === true || it.tls === 'true') d.tls = true;
    if (it.servername) d.servername = String(it.servername);
    else if (it.sni) d.servername = String(it.sni);
    if (it['client-fingerprint']) d.clientFingerprint = String(it['client-fingerprint']);
    if (it.flow) d.flow = String(it.flow);
    if (it.alpn !== undefined && it.alpn !== null && it.alpn !== '') {
      var al = Array.isArray(it.alpn) ? it.alpn.map(String) : (typeof it.alpn === 'string' ? it.alpn.split(',') : []);
      al = al.map(function (s) { return s.trim(); }).filter(function (s) { return s && s !== '[object Object]'; });
      if (al.length) d.alpn = al;
    }
    if (it['skip-cert-verify'] === true || it['skip-cert-verify'] === 'true') d.skipCertVerify = true;
    if (it.alterId !== undefined) d.alterId = Number(it.alterId) || 0;
    var ro = (it['reality-opts'] && typeof it['reality-opts'] === 'object') ? it['reality-opts'] : {};
    if (ro['public-key']) { d.security = 'reality'; d.realityPublicKey = String(ro['public-key']); }
    if (ro['short-id']) d.realityShortId = String(ro['short-id']);
    if (d.tls && !d.security) d.security = 'tls';
    var ws = (it['ws-opts'] && typeof it['ws-opts'] === 'object') ? it['ws-opts'] : {};
    if (ws.path) d.transportPath = String(ws.path);
    if (ws.headers && typeof ws.headers === 'object' && (ws.headers.Host || ws.headers.host)) d.transportHost = String(ws.headers.Host || ws.headers.host);
    var grpc = (it['grpc-opts'] && typeof it['grpc-opts'] === 'object') ? it['grpc-opts'] : {};
    if (grpc['grpc-service-name']) d.transportServiceName = String(grpc['grpc-service-name']);
    var xh = (it['xhttp-opts'] && typeof it['xhttp-opts'] === 'object') ? it['xhttp-opts'] : {};
    if (xh.path) d.transportPath = String(xh.path);
    if (xh.host) d.transportHost = String(xh.host);
    if (xh.mode) d.transportMode = String(xh.mode);
    if (it.obfs) d.obfs = String(it.obfs);
    if (it['obfs-password'] !== undefined && it['obfs-password'] !== null) d.obfsPassword = String(it['obfs-password']);
    if (it['congestion-controller']) d.congestionController = String(it['congestion-controller']);
    if (it['udp-relay-mode']) d.udpRelayMode = String(it['udp-relay-mode']);
    return { rawName: name, type: String(it.type), server: String(it.server), port: Number(it.port) || 443, details: normalizeDetails(d) };
  }

  var Core = {
    uid: uid,
    isIp: isIp,
    emptyState: emptyState,
    parseStoredState: parseStoredState,
    loadStateFromStorage: loadStateFromStorage,
    normalizeDetails: normalizeDetails,
    validateGroupName: validateGroupName,
    validateSubscriptionName: validateSubscriptionName,
    isReservedGroupName: isReservedGroupName,
    normalizeIntranetDomain: normalizeIntranetDomain,
    parseIntranetDomains: parseIntranetDomains,
    LAN_ROUTE_EXCLUDE: LAN_ROUTE_EXCLUDE,
    detectCountry: detectCountry,
    parseShareLink: parseShareLink,
    buildNodeName: buildNodeName,
    nodeYaml: nodeYaml,
    listGroups: listGroups,
    resolveImportGroup: resolveImportGroup,
    effectiveGroupOrder: effectiveGroupOrder,
    moveGroup: moveGroup,
    previewGroups: previewGroups,
    reorderGroupNode: reorderGroupNode,
    addGroup: addGroup,
    renameGroup: renameGroup,
    deleteGroup: deleteGroup,
    moveGroupNodes: moveGroupNodes,
    addNode: addNode,
    nodeIdentity: nodeIdentity,
    countryNameByCode: countryNameByCode,
    isCloudflareIp: isCloudflareIp,
    autoSubName: autoSubName,
    maskUrl: maskUrl,
    addSubscription: addSubscription,
    generateFullYaml: generateFullYaml,
    buildShareLink: buildShareLink,
    decodeSubContent: decodeSubContent,
    extractSubUrl: extractSubUrl,
    USERINFO_KEYS: USERINFO_KEYS,
    parseUserinfo: parseUserinfo,
    formatUserinfo: formatUserinfo,
    normalizeUserinfo: normalizeUserinfo,
    mergeUserinfo: mergeUserinfo,
    parseClashProxies: parseClashProxies,
    ALL_GROUP: ALL_GROUP,
    POLICY_GROUPS: POLICY_GROUPS,
    isPolicyGroup: isPolicyGroup,
    policyGroupMembers: policyGroupMembers,
    subscriptionGroupNames: subscriptionGroupNames,
    TEMPLATES: TEMPLATES,
    normalizeTemplate: normalizeTemplate,
    templateServiceNames: templateServiceNames,
    applyTemplate: applyTemplate,
    templateStats: templateStats,
    defaultRules: defaultRules,
    countRulesAfterMatch: countRulesAfterMatch,
    rulesForExport: rulesForExport,
    stripRetiredBuiltinRules: stripRetiredBuiltinRules,
    RULE_META: RULE_META,
    ruleDisplayInfo: ruleDisplayInfo,
    customRuleInsertIndex: customRuleInsertIndex,
    insertSubHostRule: insertSubHostRule,
    markBuiltinRules: markBuiltinRules,
    moveRule: moveRule,
    ruleTargets: ruleTargets,
    RULE_PROVIDERS: RULE_PROVIDERS
  };

  global.NodeYmlCore = Core;
  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
})(typeof window !== 'undefined' ? window : globalThis);
