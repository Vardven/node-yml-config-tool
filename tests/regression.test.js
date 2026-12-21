'use strict';
/* 回归测试：覆盖审计中修复的 1–5 项逻辑 bug（Node 直接运行，不依赖浏览器）
 * 运行：node tests/regression.test.js
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var os = require('os');
var cp = require('child_process');
var Core = require(path.join(__dirname, '..', 'www', 'js', 'core.js'));

var passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS  ' + name); }
  catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + (e && e.stack || e)); }
}
function baseNode(type, details, extra) {
  return Object.assign({ groupName: '全部节点', location: '日本', server: 'example.com', port: 443, type: type, details: details }, extra || {});
}
function yamlOf(node) { return Core.nodeYaml(node); }
function mustInclude(hay, needle, label) {
  assert.ok(hay.indexOf(needle) !== -1, (label || '') + ' 缺少: ' + needle + '\n实际内容:\n' + hay);
}

// ---------------------------------------------------------------------------
// 1) SNI：trojan / hysteria2 / tuic / anytls 用 sni 键
// ---------------------------------------------------------------------------
test('1.1 表单风格只有 servername 时，trojan/hysteria2/tuic/anytls 导出 sni', function () {
  var cases = [
    baseNode('trojan', { password: 'p', servername: 's.example.com' }),
    baseNode('hysteria2', { password: 'p', servername: 's.example.com' }),
    baseNode('tuic', { uuid: 'u', password: 'p', servername: 's.example.com' }),
    baseNode('anytls', { password: 'p', servername: 's.example.com' })
  ];
  cases.forEach(function (n) {
    var y = yamlOf(n);
    mustInclude(y, '\n    sni: s.example.com', n.type);
    assert.ok(!/\n    servername:/.test(y), n.type + ' 不应输出 servername');
  });
});
test('1.2 vless/vmess 仍用 servername，且旧数据只有 sni 也能输出', function () {
  var v = yamlOf(baseNode('vless', { uuid: 'u', tls: true, servername: 's.example.com' }));
  mustInclude(v, '\n    servername: s.example.com');
  assert.ok(!/\n    sni:/.test(v));
  var m = yamlOf(baseNode('vmess', { uuid: 'u', cipher: 'auto', tls: true, sni: 'legacy.example.com' }));
  mustInclude(m, '\n    servername: legacy.example.com');
});

// ---------------------------------------------------------------------------
// 2) Clash YAML 导入保留全部字段（含块状 alpn）
// ---------------------------------------------------------------------------
var IMPORT_YAML = [
  'proxies:',
  '  - name: "组|日本|a.com|443"',
  '    type: vless',
  '    server: a.com',
  '    port: 443',
  '    uuid: u1',
  '    network: grpc',
  '    tls: true',
  '    servername: sni.a.com',
  '    client-fingerprint: chrome',
  '    alpn:',
  '      - h2',
  '      - http/1.1',
  '    grpc-opts:',
  '      grpc-service-name: svc1',
  '  - name: t',
  '    type: trojan',
  '    server: b.com',
  '    port: 443',
  '    password: 123456',
  '    sni: sni.b.com',
  '    client-fingerprint: firefox',
  '    alpn: [h2, http/1.1]',
  '  - name: x',
  '    type: vless',
  '    server: c.com',
  '    port: 443',
  '    uuid: u2',
  '    network: xhttp',
  '    tls: true',
  '    servername: sni.c.com',
  '    xhttp-opts:',
  '      path: /x',
  '      host: h.com',
  '      mode: packet-up',
  '  - name: v',
  '    type: vmess',
  '    server: d.com',
  '    port: 443',
  '    uuid: u3',
  '    alterId: 0',
  '    cipher: aes-128-gcm',
  '    network: ws',
  '    tls: true',
  '    servername: sni.d.com',
  '    ws-opts:',
  '      path: /ws',
  '      headers:',
  '        Host: hd.com',
  '  - name: u',
  '    type: tuic',
  '    server: e.com',
  '    port: 443',
  '    uuid: u4',
  '    password: pw',
  '    sni: sni.e.com',
  '    congestion-controller: bbr',
  '    udp-relay-mode: native',
  '    alpn:',
  '      - h3'
].join('\n');

test('2.1 导入 Clash YAML 后字段存到规范字段且不丢失', function () {
  var imp = Core.parseClashProxies(IMPORT_YAML);
  assert.strictEqual(imp.length, 5);
  var d0 = imp[0].details;
  assert.strictEqual(d0.clientFingerprint, 'chrome');
  assert.strictEqual(d0.transportServiceName, 'svc1');
  assert.deepStrictEqual(d0.alpn, ['h2', 'http/1.1']);
  var d1 = imp[1].details;
  assert.strictEqual(d1.servername, 'sni.b.com');
  assert.strictEqual(d1.clientFingerprint, 'firefox');
  assert.strictEqual(d1.password, '123456');
  assert.deepStrictEqual(d1.alpn, ['h2', 'http/1.1']);
  assert.strictEqual(imp[2].details.transportMode, 'packet-up');
  assert.strictEqual(imp[3].details.cipher, 'aes-128-gcm');
  assert.strictEqual(imp[3].details.transportPath, '/ws');
  assert.strictEqual(imp[3].details.transportHost, 'hd.com');
  assert.strictEqual(imp[4].details.congestionController, 'bbr');
  assert.deepStrictEqual(imp[4].details.alpn, ['h3']);
});

test('2.2 导入节点再导出 YAML 时字段完整且 alpn 不是 [object Object]', function () {
  var imp = Core.parseClashProxies(IMPORT_YAML);
  var y0 = yamlOf(Object.assign({ groupName: '全部节点', location: '日本' }, imp[0]));
  mustInclude(y0, 'client-fingerprint: chrome');
  mustInclude(y0, 'grpc-service-name: svc1');
  mustInclude(y0, 'alpn: [h2, http/1.1]');
  mustInclude(y0, 'servername: sni.a.com');
  assert.ok(y0.indexOf('[object Object]') === -1);

  var y1 = yamlOf(Object.assign({ groupName: '全部节点', location: '日本' }, imp[1]));
  mustInclude(y1, 'sni: sni.b.com');
  mustInclude(y1, 'client-fingerprint: firefox');
  mustInclude(y1, 'alpn: [h2, http/1.1]');

  var y2 = yamlOf(Object.assign({ groupName: '全部节点', location: '日本' }, imp[2]));
  mustInclude(y2, 'mode: packet-up');
  mustInclude(y2, 'xhttp-opts:');

  var y3 = yamlOf(Object.assign({ groupName: '全部节点', location: '日本' }, imp[3]));
  mustInclude(y3, 'cipher: aes-128-gcm');
  mustInclude(y3, 'Host: hd.com');

  var y4 = yamlOf(Object.assign({ groupName: '全部节点', location: '日本' }, imp[4]));
  mustInclude(y4, 'sni: sni.e.com');
  mustInclude(y4, 'congestion-controller: bbr');
  mustInclude(y4, 'alpn: [h3]');
});

// ---------------------------------------------------------------------------
// 4) 分享链接复制：往返不丢 fp / scy / serviceName / mode / congestion
// ---------------------------------------------------------------------------
test('4.1 vless grpc：fp 与 serviceName 往返保留', function () {
  var p1 = Core.parseShareLink('vless://uuid-1@example.com:443?security=tls&sni=a.com&fp=chrome&type=grpc&serviceName=mygrpc#G');
  assert.strictEqual(p1.ok, true);
  var link = Core.buildShareLink(Object.assign({ groupName: '全部节点', location: '日本' }, p1));
  mustInclude(link, 'fp=chrome');
  mustInclude(link, 'serviceName=mygrpc');
  var p2 = Core.parseShareLink(link);
  assert.strictEqual(p2.details.clientFingerprint, 'chrome');
  assert.strictEqual(p2.details.transportServiceName, 'mygrpc');
});
test('4.2 vless xhttp：mode 往返保留', function () {
  var p1 = Core.parseShareLink('vless://uuid-1@example.com:443?security=tls&sni=a.com&type=xhttp&path=%2Fx&host=h.com&mode=packet-up#X');
  var link = Core.buildShareLink(Object.assign({ groupName: '全部节点', location: '日本' }, p1));
  mustInclude(link, 'mode=packet-up');
  assert.strictEqual(Core.parseShareLink(link).details.transportMode, 'packet-up');
});
test('4.3 vmess：cipher(scy) 与 fp 往返保留', function () {
  var body = { v: '2', ps: 'VM', add: 'example.com', port: '443', id: 'uuid-1', aid: '0', scy: 'aes-128-gcm', net: 'ws', type: 'none', host: 'cdn.example.com', path: '/ws', tls: 'tls', sni: 'v.example.com', fp: 'chrome' };
  var link = 'vmess://' + Buffer.from(JSON.stringify(body)).toString('base64');
  var p1 = Core.parseShareLink(link);
  assert.strictEqual(p1.ok, true);
  assert.strictEqual(p1.details.cipher, 'aes-128-gcm');
  var out = Core.buildShareLink(Object.assign({ groupName: '全部节点', location: '日本' }, p1));
  var json = JSON.parse(Buffer.from(out.replace(/^vmess:\/\//, ''), 'base64').toString('utf8'));
  assert.strictEqual(json.scy, 'aes-128-gcm');
  assert.strictEqual(json.fp, 'chrome');
  assert.strictEqual(json.sni, 'v.example.com');
  var p2 = Core.parseShareLink(out);
  assert.strictEqual(p2.details.cipher, 'aes-128-gcm');
});
test('4.4 tuic / anytls：congestion、fp 从规范字段导出', function () {
  var t = baseNode('tuic', { uuid: 'u', password: 'p', servername: 't.com', congestionController: 'bbr', alpn: ['h3'] });
  var tl = Core.buildShareLink(t);
  mustInclude(tl, 'congestion_control=bbr');
  mustInclude(tl, 'sni=t.com');
  mustInclude(tl, 'alpn=h3');
  var a = baseNode('anytls', { password: 'p', servername: 'a.com', clientFingerprint: 'chrome' });
  var al = Core.buildShareLink(a);
  mustInclude(al, 'fp=chrome');
  mustInclude(al, 'sni=a.com');
});
test('4.5 旧字段别名（fingerprint/xhttpMode/congestionControl）仍可读取', function () {
  var n1 = baseNode('vless', { uuid: 'u', servername: 'a.com', fingerprint: 'chrome', xhttpMode: 'stream-one', network: 'xhttp' });
  var l1 = Core.buildShareLink(n1);
  mustInclude(l1, 'fp=chrome');
  mustInclude(l1, 'mode=stream-one');
  var n2 = baseNode('tuic', { uuid: 'u', password: 'p', congestionControl: 'bbr' });
  mustInclude(Core.buildShareLink(n2), 'congestion_control=bbr');
});

// ---------------------------------------------------------------------------
// 3) 分组 / 订阅名校验
// ---------------------------------------------------------------------------
test('3.1 自定义分组拒绝保留名、特殊字符，合法名可用', function () {
  var st = Core.emptyState();
  ['AI', 'YouTube', '香港', '手动选择', '全部节点', 'DIRECT', 'REJECT', 'PASS', 'GLOBAL'].forEach(function (bad) {
    var r = Core.addGroup(st, bad);
    assert.strictEqual(r.ok, false, '应拒绝: ' + bad);
  });
  ['A,B', 'A|B', 'A[B]', 'A{B}', 'A#B', 'A:B', 'A"B', "A'B", 'A\\B', 'A\nB', 'A*B', 'A&B', 'A?B'].forEach(function (bad) {
    var r = Core.addGroup(st, bad);
    assert.strictEqual(r.ok, false, '应拒绝特殊字符: ' + JSON.stringify(bad));
  });
  assert.strictEqual(Core.addGroup(st, '  我的分组  ').ok, true);
  assert.deepStrictEqual(st.groups, ['我的分组']);
  assert.strictEqual(Core.addGroup(st, '我的分组').ok, false);
});
test('3.2 分组重命名同样校验，并同步节点', function () {
  var st = Core.emptyState();
  Core.addGroup(st, '旧组');
  Core.addNode(st, baseNode('trojan', { password: 'p', servername: 'a.com' }, { groupName: '旧组' }));
  assert.strictEqual(Core.renameGroup(st, '旧组', 'AI').ok, false);
  assert.strictEqual(Core.renameGroup(st, '旧组', 'A,B').ok, false);
  var r = Core.renameGroup(st, '旧组', '新组');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(st.nodes[0].groupName, '新组');
  assert.deepStrictEqual(st.groups, ['新组']);
});
test('3.3 订阅名拒绝保留名、特殊字符和与分组重名', function () {
  var st = Core.emptyState();
  Core.addGroup(st, '已有组');
  assert.strictEqual(Core.addSubscription(st, 'AI', 'https://sub.example.com/1').ok, false);
  assert.strictEqual(Core.addSubscription(st, 'A,B', 'https://sub.example.com/2').ok, false);
  assert.strictEqual(Core.addSubscription(st, '已有组', 'https://sub.example.com/3').ok, false);
  var ok = Core.addSubscription(st, '我的订阅', 'https://sub.example.com/4');
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(Core.addSubscription(st, '我的订阅', 'https://sub.example.com/5').ok, false);
  assert.strictEqual(Core.addSubscription(st, '另一个', 'https://sub.example.com/4').ok, false);
  assert.strictEqual(Core.validateSubscriptionName(st, 'AI', null).ok, false);
  assert.strictEqual(Core.validateSubscriptionName(st, '已有组', null).ok, false);
  assert.strictEqual(Core.validateSubscriptionName(st, '我的订阅', ok.sub.id).ok, true);
  // 重命名到合法名
  assert.strictEqual(Core.validateSubscriptionName(st, '订阅二', ok.sub.id).ok, true);
});
test('3.4 旧数据里的非法订阅名不会生成冲突分组', function () {
  var st = Core.emptyState();
  st.subscriptions = [
    { id: 'a', name: 'AI', url: 'https://a.example.com' },
    { id: 'b', name: 'A,B', url: 'https://b.example.com' },
    { id: 'c', name: '正常订阅', url: 'https://c.example.com' }
  ];
  assert.deepStrictEqual(Core.subscriptionGroupNames(st), ['正常订阅']);
});

// ---------------------------------------------------------------------------
// 5) 本地数据损坏不静默覆盖
// ---------------------------------------------------------------------------
function fakeStorage(initial) {
  var map = Object.assign({}, initial || {});
  return {
    map: map,
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null; },
    setItem: function (k, v) { map[k] = String(v); }
  };
}
test('5.1 损坏 JSON：返回空状态、保留原文并另存备份', function () {
  var fsStore = fakeStorage({ k: '{broken json' });
  var res = Core.loadStateFromStorage(fsStore, 'k');
  assert.strictEqual(res.issue && res.issue.kind, 'corrupt');
  assert.strictEqual(res.state.nodes.length, 0);
  assert.strictEqual(fsStore.map.k, '{broken json', '原 key 不能被覆盖');
  assert.ok(res.issue.backupKey && res.issue.backupKey.indexOf('k.corrupt.') === 0);
  assert.strictEqual(fsStore.map[res.issue.backupKey], '{broken json');
});
test('5.2 结构不合法（缺数组）：同样备份不覆盖', function () {
  var raw = '{"nodes":[],"groups":[]}';
  var fsStore = fakeStorage({ k: raw });
  var res = Core.loadStateFromStorage(fsStore, 'k');
  assert.strictEqual(res.issue && res.issue.kind, 'corrupt');
  assert.strictEqual(fsStore.map.k, raw);
  assert.strictEqual(fsStore.map[res.issue.backupKey], raw);
});
test('5.3 正常数据与空数据不产生 issue/备份', function () {
  var st = Core.emptyState();
  st.nodes.push(baseNode('trojan', { password: 'p', servername: 'a.com' }));
  var fsStore = fakeStorage({ k: JSON.stringify(st) });
  var res = Core.loadStateFromStorage(fsStore, 'k');
  assert.strictEqual(res.issue, null);
  assert.strictEqual(res.state.nodes.length, 1);
  assert.deepStrictEqual(Object.keys(fsStore.map), ['k']);
  var emptyStore = fakeStorage({});
  var res2 = Core.loadStateFromStorage(emptyStore, 'k');
  assert.strictEqual(res2.issue, null);
  assert.strictEqual(res2.state.nodes.length, 0);
});
test('5.4 读取本地存储抛异常时返回 read issue（不崩溃）', function () {
  var badStore = { getItem: function () { throw new Error('denied'); }, setItem: function () {} };
  var res = Core.loadStateFromStorage(badStore, 'k');
  assert.strictEqual(res.issue && res.issue.kind, 'read');
  assert.strictEqual(res.state.nodes.length, 0);
});
test('5.5 normalizeDetails 迁移旧别名', function () {
  var d = { sni: 's.com', fingerprint: 'chrome', serviceName: 'svc', xhttpMode: 'auto', congestionControl: 'bbr', alpn: 'h2, http/1.1' };
  Core.normalizeDetails(d);
  assert.strictEqual(d.servername, 's.com');
  assert.strictEqual(d.clientFingerprint, 'chrome');
  assert.strictEqual(d.transportServiceName, 'svc');
  assert.strictEqual(d.transportMode, 'auto');
  assert.strictEqual(d.congestionController, 'bbr');
  assert.deepStrictEqual(d.alpn, ['h2', 'http/1.1']);
  ['sni', 'fingerprint', 'serviceName', 'xhttpMode', 'congestionControl'].forEach(function (k) {
    assert.ok(!(k in d), '旧字段应已清理: ' + k);
  });
});

// ---------------------------------------------------------------------------
// 6) 内网域名：走系统 DNS（nameserver-policy: system）并跳过 fake-ip
// ---------------------------------------------------------------------------
test('6.1 parseIntranetDomains 规范化：纯域名补 +.、去重、小写，非法项报错', function () {
  var r = Core.parseIntranetDomains('hb.com\n+.Corp.Example.com, *.intra.example.com\n10.0.0.1\nhttp://bad');
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.list, ['+.hb.com', '+.corp.example.com', '*.intra.example.com']);
  assert.deepStrictEqual(r.bad, ['10.0.0.1', 'http://bad']);
  assert.ok(r.error.indexOf('10.0.0.1') !== -1);
  var ok = Core.parseIntranetDomains('hb.com\n+.hb.com\nportal.hb.com');
  assert.strictEqual(ok.ok, true);
  assert.deepStrictEqual(ok.list, ['+.hb.com', '+.portal.hb.com']);
  assert.deepStrictEqual(Core.parseIntranetDomains([]).list, []);
  assert.deepStrictEqual(Core.parseIntranetDomains('').list, []);
});
test('6.2 bettbox 方案：内网域名进 nameserver-policy=system 且加入 fake-ip-filter', function () {
  var st = Core.emptyState();
  st.settings.intranetDomains = ['hb.com', '*.corp.example.com'];
  var y = Core.generateFullYaml(st);
  mustInclude(y, '    rule-set:private: system\n    "+.hb.com": system\n    "*.corp.example.com": system\n');
  mustInclude(y, 'rule-set:googlefcm, "+.hb.com", "*.corp.example.com"]');
  var y0 = Core.generateFullYaml(Core.emptyState());
  assert.ok(y0.indexOf('rule-set:googlefcm]') !== -1, '未填内网域名时 fake-ip-filter 应保持原样');
});
test('6.3 classic 方案：防泄漏 DNS（仅回环监听、IP 型 DoH 引导、fallback 全加密走默认代理、内网域名例外）', function () {
  var st = Core.emptyState();
  st.settings = { dnsScheme: 'classic', intranetDomains: ['+.hb.com'] };
  var y = Core.generateFullYaml(st);
  var dnsStart = y.indexOf('dns:\n');
  var dnsEnd = y.indexOf('\nhosts:', dnsStart);
  var dns = y.slice(dnsStart, dnsEnd === -1 ? y.indexOf('\nproxies:', dnsStart) : dnsEnd);
  mustInclude(dns, '  listen: 127.0.0.1:53\n');
  assert.ok(dns.indexOf('listen: 0.0.0.0:53') === -1, '不应监听 0.0.0.0:53');
  mustInclude(dns, '  default-nameserver: ["https://223.5.5.5/dns-query#DIRECT", "https://1.12.12.12/dns-query#DIRECT"]\n');
  assert.ok(!/^\s+-\s+\d+\.\d+\.\d+\.\d+\s*$/m.test(dns), 'DNS 段不应含明文 UDP 服务器');
  mustInclude(dns, '  fake-ip-filter: ["*", rule-set:cn,');
  mustInclude(dns, '"+.hb.com"]\n');
  mustInclude(dns, '  nameserver-policy:\n    "*": system\n    rule-set:private: system\n    "+.hb.com": system\n');
  mustInclude(dns, '  nameserver: ["https://223.5.5.5/dns-query#DIRECT", "https://1.12.12.12/dns-query#DIRECT"]\n');
  mustInclude(dns, '  proxy-server-nameserver: ["https://223.5.5.5/dns-query#DIRECT", "https://1.12.12.12/dns-query#DIRECT"]\n');
  mustInclude(dns, '  direct-nameserver: ["https://223.5.5.5/dns-query#DIRECT", "https://1.12.12.12/dns-query#DIRECT"]\n');
  mustInclude(dns, '  direct-nameserver-follow-policy: true\n');
  mustInclude(dns, '  fallback: ["https://1.1.1.1/dns-query#默认代理", "https://1.0.0.1/dns-query#默认代理", "tls://8.8.8.8:853#默认代理", "tls://8.8.4.4:853#默认代理"]\n');
  assert.ok(dns.indexOf('tls://dns.google') === -1, 'fallback 不应依赖域名 DNS');
  // 不填内网域名也保持相同的防泄漏 DNS 结构（仅少了内网域名条目）
  var y0 = Core.generateFullYaml({ nodes: [], groups: [], subscriptions: [], rules: [], settings: { dnsScheme: 'classic' } });
  var d0 = y0.slice(y0.indexOf('dns:\n'), y0.indexOf('\nhosts:', y0.indexOf('dns:\n')));
  mustInclude(d0, '  listen: 127.0.0.1:53\n');
  mustInclude(d0, '  nameserver-policy:\n    "*": system\n    rule-set:private: system\n');
  assert.ok(d0.indexOf('+.hb.com') === -1);
});

// ---------------------------------------------------------------------------
// 7) TUN 开关：启用 / 自动路由 / 严格路由
// ---------------------------------------------------------------------------
test('7.1 TUN 默认开关：enable / auto-route / strict-route / route-exclude-address 默认都开', function () {
  var y = Core.generateFullYaml(Core.emptyState());
  mustInclude(y, 'tun:\n  enable: true\n  stack: mixed\n');
  mustInclude(y, '  auto-route: true\n  auto-redirect: true\n  strict-route: true\n  route-exclude-address:\n    - 10.0.0.0/8\n    - 100.64.0.0/10\n    - 127.0.0.0/8\n    - 169.254.0.0/16\n    - 172.16.0.0/12\n    - 192.168.0.0/16\n    - 224.0.0.0/4\n    - 240.0.0.0/4\n    - "::1/128"\n    - "fc00::/7"\n    - "fe80::/10"\n    - "ff00::/8"\n  auto-detect-interface: true\n');
});
test('7.2 TUN 开关写入配置：关闭 TUN 只留 enable: false；关自动路由时严格路由与局域网排除都不输出', function () {
  var st = Core.emptyState();
  st.settings = { tunEnable: false };
  var y = Core.generateFullYaml(st);
  mustInclude(y, 'tun:\n  enable: false\n\n');
  assert.ok(y.indexOf('dns-hijack') === -1, '关闭 TUN 时不应输出 dns-hijack');
  assert.ok(y.indexOf('route-exclude-address') === -1, '关闭 TUN 时不应输出 route-exclude-address');

  var st2 = Core.emptyState();
  st2.settings = { tunStrictRoute: false };
  var y2 = Core.generateFullYaml(st2);
  mustInclude(y2, '  auto-route: true\n  auto-redirect: true\n  strict-route: false\n  route-exclude-address:\n');

  var st3 = Core.emptyState();
  st3.settings = { tunAutoRoute: false, tunStrictRoute: true };
  var y3 = Core.generateFullYaml(st3);
  mustInclude(y3, '  auto-route: false\n  auto-redirect: false\n  strict-route: false\n  auto-detect-interface: true\n');
  assert.ok(y3.indexOf('route-exclude-address') === -1, '关闭自动路由时不应输出 route-exclude-address');
});
test('7.3 局域网排除：默认含全部私有/链路本地/组播段，tunBypassLan=false 可不输出', function () {
  assert.deepStrictEqual(Core.LAN_ROUTE_EXCLUDE, [
    '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.168.0.0/16',
    '224.0.0.0/4', '240.0.0.0/4', '::1/128', 'fc00::/7', 'fe80::/10', 'ff00::/8'
  ]);
  var st = Core.emptyState();
  st.settings = { tunBypassLan: false };
  var y = Core.generateFullYaml(st);
  assert.ok(y.indexOf('route-exclude-address') === -1);
  mustInclude(y, '  strict-route: true\n  auto-detect-interface: true\n');
});

// ---------------------------------------------------------------------------
// 8) 策略组默认选择
// ---------------------------------------------------------------------------
test('8.1 FCM 默认选择默认代理、Apple 默认选择直连，且两者仍保留直连选项', function () {
  var y = Core.generateFullYaml(Core.emptyState());
  function lineOf(name) {
    var arr = y.split('\n').filter(function (l) { return l.indexOf('  - {name: ' + name + ', type: select') === 0; });
    assert.strictEqual(arr.length, 1, name + ' 策略组应恰有一行');
    return arr[0];
  }
  function membersOf(line) {
    var m = /proxies: \[([^\]]*)\]/.exec(line);
    return m ? m[1].split(', ') : [];
  }
  var fcm = lineOf('FCM');
  assert.ok(fcm.indexOf(', default-selected: 默认代理,') !== -1, 'FCM 应默认选择默认代理: ' + fcm);
  assert.ok(membersOf(fcm).indexOf('直连') !== -1, 'FCM 应保留直连选项');
  var apple = lineOf('Apple');
  assert.ok(apple.indexOf(', default-selected: 直连,') !== -1, 'Apple 应默认选择直连: ' + apple);
  assert.ok(membersOf(apple).indexOf('直连') !== -1, 'Apple 应保留直连选项');
});

// ---------------------------------------------------------------------------
// 9) 软件内更新：安装包下载到系统默认下载目录，日志留在应用数据目录
// ---------------------------------------------------------------------------
test('9.1 更新安装包写入系统下载目录（getPath downloads），日志仍写 userData/updates', function () {
  var src = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  assert.ok(src.indexOf("app.getPath('downloads')") !== -1, '应使用 app.getPath(\'downloads\') 作为下载目录');
  assert.ok(src.indexOf('path.join(downloadsDir(), safe)') !== -1, '安装包应写入 downloadsDir()');
  assert.ok(src.indexOf('shell.openPath(downloadsDir())') !== -1, '打开安装包文件夹应打开系统下载目录');
  assert.ok(src.indexOf("path.join(app.getPath('userData'), 'updates')") !== -1, 'update.log 仍应保存在 userData/updates');
  assert.ok(!/updatesDir\(/.test(src), '不应残留旧的 updatesDir() 引用');
});

// ---------------------------------------------------------------------------
// 10) 剩余审计项：MATCH 死规则、订阅强制 skip-cert-verify、更新包 SHA-256 校验
// ---------------------------------------------------------------------------
test('10.1 更新包 SHA-256 校验模块：digest 规范化、匹配/不匹配/缺失/文件不存在', function () {
  var uv = require(path.join(__dirname, '..', 'electron', 'update-verify.js'));
  var crypto = require('crypto');
  var h = crypto.createHash('sha256').update('hello update').digest('hex');
  assert.strictEqual(uv.normalizeDigest('sha256:' + h.toUpperCase()), h);
  assert.strictEqual(uv.normalizeDigest('sha256:' + h + ' extra'), '');
  assert.strictEqual(uv.normalizeDigest('md5:abc'), '');
  assert.strictEqual(uv.normalizeDigest(null), '');
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'update-verify-'));
  var file = path.join(dir, 'pkg.bin');
  fs.writeFileSync(file, 'hello update');
  assert.strictEqual(uv.sha256File(file), h);
  assert.strictEqual(uv.verifyFileDigest(file, 'sha256:' + h).ok, true);
  var bad = uv.verifyFileDigest(file, 'sha256:' + new Array(65).join('0'));
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(bad.reason, 'mismatch');
  assert.strictEqual(uv.verifyFileDigest(file, '').reason, 'invalid-digest');
  assert.strictEqual(uv.verifyFileDigest(path.join(dir, 'missing.bin'), 'sha256:' + h).reason, 'read-error');
  fs.unlinkSync(file);
  fs.rmdirSync(dir);
});
test('10.2 更新下载链路强制传递并校验 digest，校验通过前不启动安装包', function () {
  var src = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  var preload = fs.readFileSync(path.join(__dirname, '..', 'electron', 'preload.js'), 'utf8');
  var app = fs.readFileSync(path.join(__dirname, '..', 'www', 'js', 'app.js'), 'utf8');
  assert.ok(src.indexOf("require('./update-verify')") !== -1, 'main.js 应引入 update-verify');
  assert.ok(src.indexOf('const expected = normalizeDigest(digest);') !== -1, 'main.js 应规范化并校验 digest');
  assert.ok(src.indexOf("const part = dest + '.part';") !== -1, '下载应先写 .part 文件');
  assert.ok(src.indexOf('verifyFileDigest(part, digest)') !== -1, '下载完成应校验 .part 的 SHA-256');
  assert.ok(src.indexOf('fs.renameSync(part, dest)') !== -1, '校验通过后才重命名为正式文件名');
  assert.ok(src.indexOf('missing or invalid sha256 digest') !== -1 && src.indexOf('update sha256 mismatch') !== -1);
  assert.ok(src.indexOf('verifyFileDigest(dest, digest)') !== -1, '复用已有安装包前也应重新校验哈希');
  assert.ok(/function \(url, filename, size, digest\)/.test(preload), 'preload nativeUpdate 应传递 digest');
  assert.ok(/function \(filename, size, digest\)/.test(preload), 'preload nativeUpdateDownloaded 应传递 digest');
  assert.ok(app.indexOf('asset.size, asset.digest') !== -1, '下载更新时页面应传入 asset.digest');
  assert.ok(app.indexOf('dAsset.size, dAsset.digest') !== -1, '检查已下载时页面应传入 asset.digest');
});
test('10.3 MATCH 死规则：默认规则 MATCH 收尾、生成配置截断 MATCH 之后自定义规则', function () {
  var defs = Core.defaultRules();
  assert.strictEqual(defs.length, 39, '默认规则应为 39 条（移除原 MATCH 后的死规则）');
  assert.strictEqual(defs[defs.length - 1].type, 'MATCH');
  assert.strictEqual(Core.countRulesAfterMatch(defs), 0);
  var rules = [
    { type: 'DOMAIN', payload: 'before-match.example', target: 'DIRECT' },
    { type: 'MATCH', payload: '', target: '默认代理' },
    { type: 'DOMAIN', payload: 'dead-after-match.example', target: 'DIRECT', name: 'should-be-trimmed' }
  ];
  assert.strictEqual(Core.countRulesAfterMatch(rules), 1);
  assert.strictEqual(Core.rulesForExport(rules).length, 2);
  // 旧数据迁移只清理带 builtin 标记的旧内置死规则，用户自加的同签名规则保留
  var cleaned = Core.stripRetiredBuiltinRules([
    { type: 'NETWORK', payload: 'UDP', target: 'REJECT', builtin: true },
    { type: 'NETWORK', payload: 'UDP', target: 'REJECT', builtin: false },
    { type: 'MATCH', payload: '', target: '默认代理', builtin: true }
  ]);
  assert.strictEqual(cleaned.length, 2);
  assert.strictEqual(cleaned[0].builtin, false);
  assert.strictEqual(cleaned[1].type, 'MATCH');
  var st = Core.emptyState();
  st.rules = rules;
  var y = Core.generateFullYaml(st);
  assert.ok(y.indexOf('before-match.example') !== -1, 'MATCH 之前的用户规则应保留');
  assert.ok(y.indexOf('dead-after-match.example') === -1, 'MATCH 之后的规则不应写入 YAML');
  assert.ok(y.indexOf('should-be-trimmed') === -1, 'MATCH 之后规则的名称注释也不应写入');
  mustInclude(y, '  - MATCH,默认代理\n');
});
test('10.4 订阅 proxy-providers 不再强制 skip-cert-verify；节点自身的 skipCertVerify 仍输出', function () {
  var st = Core.emptyState();
  Core.addSubscription(st, '我的订阅', 'https://sub.example.com/sub');
  var y = Core.generateFullYaml(st);
  var p = y.slice(y.indexOf('proxy-providers:'), y.indexOf('global-ua:'));
  assert.ok(p.indexOf('skip-cert-verify') === -1, 'proxy-providers override 不应强制 skip-cert-verify');
  mustInclude(p, '    override:\n      udp: true\n');
  var st2 = Core.emptyState();
  st2.nodes.push({ id: 'n1', groupName: '全部节点', location: '日本', server: 'example.com', port: 443, type: 'trojan', details: { password: 'p', servername: 'a.com', skipCertVerify: true } });
  var y2 = Core.generateFullYaml(st2);
  mustInclude(y2, '    skip-cert-verify: true\n');
});

test('11.1 NSIS 逐文件实时明细：模板补丁脚本、复制函数、版本锁定与 postinstall', function () {
  var patch = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'patch-nsis.js'), 'utf8');
  var nsh = fs.readFileSync(path.join(__dirname, '..', 'build', 'installer-details.nsh'), 'utf8');
  var pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.ok(patch.indexOf('Call YmlCopyExtractedTree') !== -1, '补丁应把 7z 整目录复制替换为逐文件复制函数');
  assert.ok(patch.indexOf('extractAppPackage.nsh') !== -1);
  assert.ok(nsh.indexOf('Function YmlCopyDir') !== -1 && nsh.indexOf('Function YmlCopyExtractedTree') !== -1, '应定义逐文件复制函数');
  assert.ok(nsh.indexOf('YML_DETAILS_INCLUDED') !== -1, '明细脚本应有 include guard，安装器与 portable 共用不重复定义');
  assert.ok(patch.indexOf('installer-details.nsh') !== -1 && patch.indexOf('yml-include-details') !== -1, '模板应自己 include 明细函数（portable 不注入 nsis.include）');
  assert.ok(nsh.indexOf('[写入新版]') !== -1, '每写入一个文件应立即打印明细');
  assert.ok(nsh.indexOf('IfErrors yml_copy_file_failed') !== -1, '复制失败应保留错误标志供模板重试');
  assert.ok(nsh.indexOf('YmlShowInstallDetails') === -1, '不应残留安装完成后再统一扫描的旧实现');
  assert.strictEqual(pkg.devDependencies['electron-builder'], '24.13.3', 'electron-builder 应锁定版本以匹配补丁');
  assert.strictEqual(pkg.scripts.postinstall, 'node scripts/patch-nsis.js', 'postinstall 应自动应用补丁');
});

// ---------------------------------------------------------------------------
// 12) 分流预览与拖动排序：全部分组实时成员 + 分组顺序 + 节点顺序
// ---------------------------------------------------------------------------
function previewState() {
  var st = Core.emptyState();
  Core.addGroup(st, '我的组');
  Core.addSubscription(st, '我的订阅', 'https://sub.example.com/sub');
  [
    baseNode('trojan', { password: 'p', servername: 'a.com' }, { groupName: '我的组', location: '日本', server: 'jp1.example.com', port: 443 }),
    baseNode('trojan', { password: 'p', servername: 'a.com' }, { groupName: '全部节点', location: '日本', server: 'jp2.example.com', port: 443 }),
    baseNode('trojan', { password: 'p', servername: 'a.com' }, { groupName: '全部节点', location: '香港', server: 'hk1.example.com', port: 443 }),
    baseNode('trojan', { password: 'p', servername: 'a.com' }, { groupName: '全部节点', location: '美国', server: 'us1.example.com', port: 443 })
  ].forEach(function (n) { var r = Core.addNode(st, n); assert.strictEqual(r.ok, true, r.error); });
  return st;
}
function groupNamesFromYaml(y) {
  var start = y.indexOf('proxy-groups:\n');
  var end = y.indexOf('\nrules:', start);
  return y.slice(start, end).split('\n').filter(function (l) { return l.indexOf('  - {name: ') === 0; }).map(function (l) {
    return l.match(/^  - \{name: ([^,]+),/)[1];
  });
}
test('12.1 previewGroups 实时预览全部分流组及成员/选项', function () {
  var st = previewState();
  var groups = Core.previewGroups(st);
  var byName = {};
  groups.forEach(function (g) { byName[g.name] = g; });
  // 默认代理 + 手动选择 + 自定义组 + 订阅组 + 14 个服务组 + AdBlock + 直连 + 11 个地区组 + 其他节点 = 32
  assert.strictEqual(groups.length, 32);
  assert.strictEqual(byName['默认代理'].options.join(','), Core.POLICY_GROUPS.filter(function (p) { return p.name !== '默认代理' && p.name !== '手动选择'; }).map(function (p) { return p.name; }).join(',') + ',手动选择');
  // 自定义分组节点：只包含组名前缀匹配的节点
  assert.strictEqual(byName['我的组'].nodes.length, 1);
  assert.ok(byName['我的组'].nodes[0].name.indexOf('我的组|日本|jp1.example.com|443') === 0);
  // 地区组实时成员（包含自定义分组的同名地区节点，与导出 filter 语义一致）
  assert.strictEqual(byName['日本'].nodes.length, 2);
  assert.strictEqual(byName['香港'].nodes.length, 1);
  // 手动选择：排除自定义分组节点，并列出下级分组选项
  assert.strictEqual(byName['手动选择'].nodes.length, 3);
  assert.ok(byName['手动选择'].nodes.every(function (n) { return n.name.indexOf('我的组|') !== 0; }));
  assert.deepStrictEqual(byName['手动选择'].options, ['我的组', '我的订阅']);
  // 订阅分组与说明
  assert.strictEqual(byName['我的订阅'].kind, 'subscription');
  assert.ok(byName['日本'].providerNotes.length === 1);
  // 服务组选项与默认项
  assert.ok(byName['AI'].options.indexOf('直连') === -1);
  assert.ok(byName['FCM'].options.indexOf('直连') !== -1);
  assert.strictEqual(byName['FCM'].defaultSelected, '默认代理');
  assert.strictEqual(byName['Apple'].defaultSelected, '直连');
  assert.strictEqual(byName['直连'].defaultSelected, '🇨🇳 直连 | IPv4优先');
  // 地区组类型跟随设置
  st.settings.regionGroupType = 'url-test';
  assert.strictEqual(Core.previewGroups(st).filter(function (g) { return g.name === '日本'; })[0].groupType, 'url-test');
});
test('12.2 moveGroup 拖动分组顺序：预览与导出 proxy-groups 同步变化', function () {
  var st = previewState();
  var y0 = Core.generateFullYaml(st);
  var names0 = Core.previewGroups(st).map(function (g) { return g.name; });
  assert.deepStrictEqual(groupNamesFromYaml(y0), names0, '默认情况下导出分组顺序应与预览一致');
  assert.ok(names0.indexOf('香港') < names0.indexOf('日本'));
  var res = Core.moveGroup(st, '香港', '日本', true);
  assert.strictEqual(res.ok, true, res.error);
  assert.ok(st.settings.groupOrder.indexOf('香港') === st.settings.groupOrder.indexOf('日本') + 1);
  var names1 = Core.previewGroups(st).map(function (g) { return g.name; });
  assert.strictEqual(names1.indexOf('香港'), names1.indexOf('日本') + 1);
  var y1 = Core.generateFullYaml(st);
  assert.deepStrictEqual(groupNamesFromYaml(y1), names1, '拖动分组后导出顺序应同步');
  // 移动到最前面（before）
  assert.strictEqual(Core.moveGroup(st, '其他节点', '默认代理', false).ok, true);
  assert.strictEqual(Core.previewGroups(st)[0].name, '其他节点');
  // 无效移动 / 重命名后顺序保持
  assert.strictEqual(Core.moveGroup(st, '不存在的组', '日本', false).ok, false);
  assert.strictEqual(Core.moveGroup(st, '日本', '日本', false).ok, false);
  var beforeRename = Core.effectiveGroupOrder(st).slice();
  var rr = Core.renameGroup(st, '我的组', '新名字组');
  assert.strictEqual(rr.ok, true, rr.error);
  var afterRename = Core.effectiveGroupOrder(st);
  var oldIdx = beforeRename.indexOf('我的组');
  assert.strictEqual(afterRename.indexOf('新名字组'), oldIdx, '分组改名后应保持原顺序位置');
});
test('12.3 reorderGroupNode 拖动节点顺序：更新 state.nodes 与导出 proxies 顺序，不影响其他节点', function () {
  var st = previewState();
  var ids = st.nodes.map(function (n) { return n.id; });
  // 初始：jp1(自定义组), jp2, hk1, us1
  assert.strictEqual(st.nodes.length, 4);
  // 在「日本」组（成员 jp1, jp2）中把 jp2 拖到 jp1 之前 -> 仅交换 #0 与 #1 两个槽位
  var jp = Core.previewGroups(st).filter(function (g) { return g.name === '日本'; })[0];
  assert.deepStrictEqual(jp.nodes.map(function (n) { return n.id; }), [ids[0], ids[1]]);
  var res = Core.reorderGroupNode(st, [ids[0], ids[1]], ids[1], ids[0], false);
  assert.strictEqual(res.ok, true, res.error);
  assert.deepStrictEqual(st.nodes.map(function (n) { return n.id; }), [ids[1], ids[0], ids[2], ids[3]]);
  var jp2 = Core.previewGroups(st).filter(function (g) { return g.name === '日本'; })[0];
  assert.deepStrictEqual(jp2.nodes.map(function (n) { return n.id; }), [ids[1], ids[0]]);
  // 非成员节点位置不变：hk1 仍在 #2，us1 仍在 #3
  assert.strictEqual(st.nodes[2].id, ids[2]);
  assert.strictEqual(st.nodes[3].id, ids[3]);
  // 导出 proxies 顺序随 state.nodes：jp2 应排在 jp1 之前
  var y = Core.generateFullYaml(st);
  var yaml = y.slice(y.indexOf('\nproxies:'), y.indexOf('\nproxy-groups:'));
  assert.ok(yaml.indexOf('jp2.example.com') !== -1 && yaml.indexOf('jp1.example.com') !== -1);
  assert.ok(yaml.indexOf('jp2.example.com') < yaml.indexOf('jp1.example.com'), 'YAML proxies 顺序应与拖动后的节点顺序一致');
  // after 语义：在「手动选择」里把 hk1 拖到 us1 之后 -> 手动选择成员顺序变化，但只重排这些成员占用的槽位
  var manualIds = Core.policyGroupMembers(st, '手动选择').map(function (n) { return n.id; });
  assert.deepStrictEqual(manualIds, [ids[1], ids[2], ids[3]]);
  var res2 = Core.reorderGroupNode(st, manualIds, ids[2], ids[3], true);
  assert.strictEqual(res2.ok, true, res2.error);
  assert.deepStrictEqual(Core.policyGroupMembers(st, '手动选择').map(function (n) { return n.id; }), [ids[1], ids[3], ids[2]]);
  // 防御：不在成员中的节点 / 相同节点 / 空列表
  assert.strictEqual(Core.reorderGroupNode(st, manualIds, ids[0], ids[1], false).ok, false);
  assert.strictEqual(Core.reorderGroupNode(st, manualIds, ids[1], ids[1], false).ok, false);
  assert.strictEqual(Core.reorderGroupNode(st, [], ids[1], ids[2], false).ok, false);
});

// ---------------------------------------------------------------------------
// 13) Cloudflare 部署配置
// ---------------------------------------------------------------------------
test('13.1 Cloudflare 部署配置：wrangler 名称与项目名一致、依赖固定、README 一键部署指向本仓库', function () {
  var root = path.join(__dirname, '..');
  var w = JSON.parse(fs.readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8'));
  var pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.strictEqual(w.name, pkg.name, 'wrangler.jsonc 的 name 必须与 package.json/项目名一致');
  assert.strictEqual(w.name, 'node-yml-config-tool');
  assert.strictEqual(w.assets && w.assets.directory, './www');
  assert.strictEqual(w.main, 'worker/index.mjs', '应声明 /api/sub Worker 入口');
  assert.ok(fs.existsSync(path.join(root, w.main)), 'Worker 入口文件应存在');
  assert.ok(Array.isArray(w.assets.run_worker_first) && w.assets.run_worker_first.indexOf('/api/*') !== -1, 'Worker 应接管 /api/* 路由');
  assert.ok(w.assets.run_worker_first.indexOf('/s/*') !== -1, 'Worker 应接管短链接 /s/* 路由');
  assert.ok(w.durable_objects && Array.isArray(w.durable_objects.bindings) && w.durable_objects.bindings.some(function (b) { return b.name === 'SUB_DO' && b.class_name === 'SubStore'; }), '应声明 SUB_DO Durable Object 绑定');
  assert.ok(Array.isArray(w.migrations) && w.migrations.some(function (m) { return m.tag === 'v1' && Array.isArray(m.new_sqlite_classes) && m.new_sqlite_classes.indexOf('SubStore') !== -1; }), '应声明 SubStore 的 SQLite Durable Object 迁移');
  assert.ok(w.compatibility_date, 'wrangler 配置应有 compatibility_date');
  assert.ok(pkg.devDependencies && pkg.devDependencies.wrangler, '应声明 wrangler 依赖以固定构建版本');
  assert.strictEqual(pkg.scripts && pkg.scripts.deploy, 'wrangler deploy');
  var readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.ok(readme.indexOf('https://deploy.workers.cloudflare.com/?url=https://github.com/Vardven/node-yml-config-tool') !== -1,
    'README 一键部署链接应带仓库 URL 参数');
  assert.ok(!/(^|[^!])\[Deploy to Cloudflare\]\(https:\/\/deploy\.workers\.cloudflare\.com\/button\)/.test(readme),
    '不能把按钮图片地址当作点击跳转链接');
});

// ---------------------------------------------------------------------------
// 14) 网页版快捷模式：模板（精简/标准/完整）与订阅 Worker
// ---------------------------------------------------------------------------
test('14.1 模板：精简/标准/完整档位的规则、服务组与统计', function () {
  var lite = Core.defaultRules('lite');
  var std = Core.defaultRules('standard');
  var full = Core.defaultRules('full');
  assert.strictEqual(lite.length, 7);
  assert.strictEqual(std.length, 28);
  assert.strictEqual(full.length, 39);
  function uniqueSets(rules) {
    var s = {}; rules.forEach(function (r) { if (r.type === 'RULE-SET') s[r.payload] = true; }); return Object.keys(s).length;
  }
  assert.strictEqual(uniqueSets(lite), 6);
  assert.strictEqual(uniqueSets(std), 25);
  assert.strictEqual(uniqueSets(full), 36);
  assert.ok(!std.some(function (r) { return ['Steam', 'TikTok', 'Twitter', 'Meta', 'Netflix', 'Crypto'].indexOf(r.target) !== -1; }), '标准版不应包含不常用服务规则');
  assert.ok(std.some(function (r) { return r.target === 'FCM'; }), '标准版应保留 FCM');
  var st = Core.emptyState();
  assert.strictEqual(Core.previewGroups(st).length, 30);
  Core.applyTemplate(st, 'lite');
  assert.strictEqual(Core.previewGroups(st).length, 16);
  assert.strictEqual(Core.templateStats(st, 'lite').groups, 16);
  assert.strictEqual(Core.templateStats(st, 'lite').ruleSets, 6);
  assert.strictEqual(Core.templateStats(st, 'standard').groups, 24);
  assert.strictEqual(Core.templateStats(st, 'full').groups, 30);
  assert.strictEqual(st.rules.length, 7);
  var y = Core.generateFullYaml(st);
  assert.ok(y.indexOf('name: AI,') === -1 && y.indexOf('rule-set:ai:') === -1, '精简版不应输出 AI 组与对应 DNS 策略');
  assert.ok(y.indexOf('name: 默认代理,') !== -1 && y.indexOf('name: 直连,') !== -1);
  Core.applyTemplate(st, 'standard');
  assert.strictEqual(Core.previewGroups(st).length, 24);
  var y2 = Core.generateFullYaml(st);
  assert.ok(y2.indexOf('name: Steam,') === -1 && y2.indexOf('name: AI,') !== -1);
  assert.ok(y2.indexOf('rule-set:tiktok:') === -1 && y2.indexOf('rule-set:ai:') !== -1);
});

test('14.2 applyTemplate：保留目标有效的自定义规则、丢弃失效规则、清空分组顺序', function () {
  var st = previewState();
  st.rules.push({ type: 'DOMAIN-SUFFIX', payload: 'example.org', target: 'Steam', builtin: false });
  st.rules.push({ type: 'DOMAIN', payload: 'my.example', target: '我的组', builtin: false });
  st.settings.groupOrder = ['我的组', '默认代理'];
  var res = Core.applyTemplate(st, 'lite');
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.dropped, 1);
  assert.deepStrictEqual(st.settings.groupOrder, []);
  assert.ok(!st.rules.some(function (r) { return r.payload === 'example.org'; }), '指向被裁掉服务的规则应丢弃');
  var custom = st.rules.filter(function (r) { return r.payload === 'my.example'; });
  assert.strictEqual(custom.length, 1, '指向自定义分组的规则应保留');
  assert.ok(st.rules.indexOf(custom[0]) < st.rules.map(function (r) { return r.type; }).indexOf('MATCH'), '自定义规则应在 MATCH 之前');
  assert.strictEqual(st.rules.filter(function (r) { return r.builtin; }).length, 7);
  assert.strictEqual(Core.applyTemplate(st, 'bogus').ok, false);
  assert.strictEqual(Core.applyTemplate(st, 'lite').ok, true, '再次应用不应残留旧的内置规则');
  assert.strictEqual(st.rules.length, 8);
});

test('14.3 订阅 Worker：内嵌长链与短链（DO 加密存储）编解码、非法输入拒绝', function () {
  var root = path.join(__dirname, '..');
  var workerUrl = require('url').pathToFileURL(path.join(root, 'worker', 'index.mjs')).href;
  var script = [
    'import worker, { SubStore } from ' + JSON.stringify(workerUrl) + ';',
    'function b64url(bytes){let bin="";for(let i=0;i<bytes.length;i++)bin+=String.fromCharCode(bytes[i]);return btoa(bin).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/,"");}',
    'async function gz(text){const cs=new CompressionStream("gzip");const w=cs.writable.getWriter();w.write(new TextEncoder().encode(text));w.close();return new Uint8Array(await new Response(cs.readable).arrayBuffer());}',
    'class MemStorage{constructor(){this.m=new Map();}async put(k,v){this.m.set(k,v);}async get(k){return this.m.get(k);}async deleteAll(){this.m.clear();}}',
    'function makeEnv(){const map=new Map();return {_map:map,SUB_DO:{idFromName:(n)=>n,get:(id)=>{if(!map.has(id)){const st=new MemStorage();const inst=new SubStore({storage:st},{});map.set(id,inst);inst._storage=st;}const inst=map.get(id);return {fetch:(req)=>inst.fetch(req)};}}}};',
    'const yaml="proxies:\\n  - {name: test, type: trojan}\\n";',
    'const g="g"+b64url(await gz(yaml));',
    'const r1=await worker.fetch(new Request("https://x.test/api/sub?c="+g));',
    'if(r1.status!==200||(await r1.text())!==yaml) throw new Error("gzip roundtrip failed");',
    'if(!/text\\/yaml/.test(r1.headers.get("content-type")||"")) throw new Error("bad content-type");',
    'const p="p"+b64url(new TextEncoder().encode(yaml));',
    'const r2=await worker.fetch(new Request("https://x.test/api/sub?c="+p));',
    'if(r2.status!==200||(await r2.text())!==yaml) throw new Error("plain roundtrip failed");',
    'if((await worker.fetch(new Request("https://x.test/api/sub?c=bad"))).status!==400) throw new Error("bad payload should 400");',
    'if((await worker.fetch(new Request("https://x.test/api/sub?c="+g,{method:"HEAD"}))).status!==200) throw new Error("HEAD should 200");',
    'if((await worker.fetch(new Request("https://x.test/api/sub",{method:"POST",body:"eabc"}))).status!==503) throw new Error("POST without DO should 503");',
    'const env=makeEnv();',
    'const keyBytes=crypto.getRandomValues(new Uint8Array(32));',
    'const iv=crypto.getRandomValues(new Uint8Array(12));',
    'const ck=await crypto.subtle.importKey("raw",keyBytes,{name:"AES-GCM"},false,["encrypt"]);',
    'const ct=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv},ck,await gz(yaml)));',
    'const all=new Uint8Array(12+ct.length);all.set(iv,0);all.set(ct,12);',
    'const payload="e"+b64url(all);',
    'const xo=await worker.fetch(new Request("https://x.test/api/sub",{method:"POST",headers:{Origin:"https://evil.test"},body:payload}),env);',
    'if(xo.status!==403) throw new Error("cross-origin POST should 403");',
    'const pr=await worker.fetch(new Request("https://x.test/api/sub",{method:"POST",headers:{Origin:"https://x.test"},body:payload}),env);',
    'if(pr.status!==201) throw new Error("short create failed "+pr.status);',
    'const pj=await pr.json(); if(!/^[A-Za-z0-9_-]{16,32}$/.test(pj.id||"")) throw new Error("bad id");',
    'const kn=b64url(keyBytes);',
    'const sr=await worker.fetch(new Request("https://x.test/s/"+pj.id+"?k="+kn),env);',
    'if(sr.status!==200||(await sr.text())!==yaml) throw new Error("short roundtrip failed");',
    'if(!/text\\/yaml/.test(sr.headers.get("content-type")||"")) throw new Error("short bad content-type");',
    'const hr=await worker.fetch(new Request("https://x.test/s/"+pj.id+"?k="+kn,{method:"HEAD"}),env);',
    'if(hr.status!==200||(await hr.text())!=="") throw new Error("short HEAD failed");',
    'const wr=await worker.fetch(new Request("https://x.test/s/"+pj.id+"?k="+b64url(new Uint8Array(32))),env);',
    'if(wr.status!==400) throw new Error("wrong key should 400");',
    'if((await worker.fetch(new Request("https://x.test/s/"+pj.id),env)).status!==400) throw new Error("missing key should 400");',
    'if((await worker.fetch(new Request("https://x.test/s/AAAAAAAAAAAAAAAAAAAAAA"),env)).status!==404) throw new Error("unknown id should 404");',
    'if((await worker.fetch(new Request("https://x.test/api/sub",{method:"POST",body:"gnot-encrypted"}),env)).status!==400) throw new Error("bad POST payload should 400");',
    'const big=await worker.fetch(new Request("https://x.test/api/sub",{method:"POST",body:"e"+"A".repeat(110001)}),env);',
    'if(big.status!==413) throw new Error("oversized POST should 413");',
    'const recId="sub:"+pj.id;',
    'const rec=JSON.parse(await env._map.get(recId)._storage.get("record"));',
    'if(rec.p!==payload) throw new Error("stored payload should be ciphertext only");',
    'rec.t=Date.now()-91*24*60*60*1000; await env._map.get(recId)._storage.put("record",JSON.stringify(rec));',
    'if((await worker.fetch(new Request("https://x.test/s/"+pj.id+"?k="+kn),env)).status!==410) throw new Error("expired should 410");',
    'console.log("WORKER_OK");'
  ].join('\n');
  var out = cp.execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.ok(out.indexOf('WORKER_OK') !== -1, 'Worker 测试输出异常: ' + out);
});

test('14.4 快捷模式订阅源自定义名称：proxy-providers 键与订阅分组名可自定义，重名/保留名校验', function () {
  var st = Core.emptyState();
  var r1 = Core.addSubscription(st, '机场A', 'https://a.example.com/sub');
  assert.strictEqual(r1.ok, true, r1.error);
  var r2 = Core.addSubscription(st, '自用 节点', 'https://b.example.com/sub');
  assert.strictEqual(r2.ok, true, r2.error);
  var dup = Core.addSubscription(st, '机场A', 'https://c.example.com/sub');
  assert.strictEqual(dup.ok, false, '重名订阅应拒绝');
  var reserved = Core.addSubscription(st, 'DIRECT', 'https://d.example.com/sub');
  assert.strictEqual(reserved.ok, false, '保留名应拒绝');
  var y = Core.generateFullYaml(st);
  assert.ok(y.indexOf('"机场A":') !== -1, '自定义名称应作为 proxy-providers 键');
  assert.ok(y.indexOf('"自用 节点":') !== -1, '含空格的自定义名称应正确引用');
  var names = Core.previewGroups(st).map(function (g) { return g.name; });
  assert.ok(names.indexOf('机场A') !== -1 && names.indexOf('自用 节点') !== -1, '预览分组应使用自定义订阅名');
  var appSrc = fs.readFileSync(path.join(__dirname, '..', 'www', 'js', 'app.js'), 'utf8');
  assert.ok(appSrc.indexOf('data-sfield="name"') !== -1, '节点源应有订阅名称输入框');
  assert.ok(appSrc.indexOf('validateSubscriptionName(state, desiredName, sub.id)') !== -1, '改名应走订阅名校验');
});

// ---------------------------------------------------------------------------
// 15) 统一界面结构：单套自适应工作台（无快捷/高级重复实现）
// ---------------------------------------------------------------------------
test('15.1 统一界面结构：单套自适应工作台（左预览 + 右工作区 + 移动底部导航），无重复模式', function () {
  var root = path.join(__dirname, '..');
  var html = fs.readFileSync(path.join(root, 'www', 'index.html'), 'utf8');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  var css = fs.readFileSync(path.join(root, 'www', 'css', 'style.css'), 'utf8');
  // 单一应用壳：旧的 quick-app / adv-app 与双模式切换已移除
  assert.ok(html.indexOf('id="app"') !== -1, '应有统一应用容器 #app');
  assert.ok(html.indexOf('id="quick-app"') === -1 && html.indexOf('id="adv-app"') === -1, '旧的快捷/高级两套界面应移除');
  assert.ok(appSrc.indexOf('renderQuickPreview') === -1 && appSrc.indexOf('renderAdvPreview') === -1, '不应保留重复的预览渲染函数');
  assert.ok(appSrc.indexOf('renderQuickSources') === -1 && appSrc.indexOf('renderAdvSources') === -1, '不应保留重复的节点源渲染函数');
  assert.ok(appSrc.indexOf('setUiMode') === -1 && appSrc.indexOf('mode-quick') === -1, '不应保留双模式切换逻辑');
  assert.ok(appSrc.indexOf('function renderPreview()') !== -1 && appSrc.indexOf('function renderSources()') !== -1 && appSrc.indexOf('function renderAll()') !== -1, '应有唯一的总渲染入口');
  // DOM 顺序：预览在前，工作区在后
  var pv = html.indexOf('id="preview-pane"');
  var wb = html.indexOf('class="workbench"');
  assert.ok(pv !== -1 && wb !== -1 && pv < wb, 'DOM 顺序应为预览在前、工作区在后');
  // 工作区四个页面 + 移动底部导航五个入口
  ['generate', 'nodes', 'routing', 'settings'].forEach(function (name) {
    assert.ok(html.indexOf('data-tab="' + name + '"') !== -1, '缺少工作区标签 ' + name);
    assert.ok(html.indexOf('id="pane-' + name + '"') !== -1, '缺少页面 #pane-' + name);
  });
  ['preview', 'generate', 'nodes', 'routing', 'settings'].forEach(function (name) {
    assert.ok(html.indexOf('data-nav="' + name + '"') !== -1, '缺少底部导航 ' + name);
  });
  // 页面不得有重复 id；app.js 引用的元素 id 必须全部真实存在
  var ids = {};
  var dup = [];
  var re = /id="([^"]+)"/g, m;
  while ((m = re.exec(html))) { if (ids[m[1]]) dup.push(m[1]); ids[m[1]] = true; }
  assert.deepStrictEqual(dup, [], 'index.html 存在重复 id: ' + dup.join(', '));
  var missing = [];
  var re2 = /\$\('([^']+)'\)/g;
  var dynamicIds = { toast: true, 'cand-count': true }; // toast 动态创建；cand-count 在候选列表中动态生成
  while ((m = re2.exec(appSrc))) { if (!dynamicIds[m[1]] && !ids[m[1]]) missing.push(m[1]); }
  assert.deepStrictEqual(missing, [], 'app.js 引用了不存在的元素 id: ' + missing.join(', '));
  // 核心功能入口全部保留
  ['sources', 'templates', 'generate-btn', 'template-gallery-btn', 'open-add-node', 'node-search', 'node-group-filter', 'node-type-filter',
    'node-list', 'batch-all-btn', 'batch-none-btn', 'batch-del-btn', 'group-list', 'policy-list', 'rule-list', 'rule-warn',
    'dns-scheme', 'hosts-optimize', 'tun-enable', 'tun-auto-route', 'tun-strict-route', 'tun-bypass-lan', 'region-group-type', 'lang-select',
    'intranet-domains', 'export-json-btn', 'import-json-input', 'copy-links-btn', 'download-links-btn',
    'download-yaml-btn', 'copy-yaml-btn', 'sublink-btn', 'node-modal', 'quick-template-modal', 'quick-sub-modal', 'update-modal',
    'yaml-preview', 'stats', 'preview-groups', 'preview-node-list', 'group-chips', 'bottom-nav',
    'rule-type', 'rule-provider', 'rule-target', 'rule-noresolve', 'add-rule-btn', 'reset-rules-btn', 'new-group-name', 'add-group-btn',
    'nm-tab-manual', 'nm-tab-import', 'nm-pane-manual', 'nm-pane-import', 'f-group-select', 'f-type', 'sub-content', 'sub-candidates'
  ].forEach(function (id) { assert.ok(ids[id], '缺少功能元素 #' + id); });
  // 设计系统与响应式适配
  assert.ok(css.indexOf('data-theme="dark"') !== -1 && css.indexOf('--primary:') !== -1, '应包含明暗主题变量');
  assert.ok(css.indexOf('.bottom-nav') !== -1 && css.indexOf('.preview-pane') !== -1 && css.indexOf('.wb-tabs') !== -1, '应包含桌面/移动布局样式');
  assert.ok(/viewport-fit=cover/.test(html), '移动端应适配安全区 viewport-fit=cover');
  assert.ok(/env\(safe-area-inset-bottom\)/.test(css), '移动底部导航应适配安全区');
  // 7 种语言关键新词条齐全
  var vm = require('vm');
  var ctx = { window: {}, localStorage: { getItem: function () { return null; }, setItem: function () {} }, document: { documentElement: {} }, NodeFilter: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'www', 'js', 'i18n.js'), 'utf8'), ctx);
  ['zh-TW', 'en', 'ru', 'fa', 'ja', 'ko'].forEach(function (lang) {
    ctx.window.i18nSetLang(lang);
    ['配置预览', '导入源', '配置模板', '数据与备份', '编辑节点', '还没有任何节点', '规则类型', '目标策略组'].forEach(function (k) {
      assert.notStrictEqual(ctx.window.t(k), k, lang + ' 缺少翻译：' + k);
    });
  });
});

// ---------------------------------------------------------------------------
// 16) 桌面端（Electron）窗口、菜单与安全
// ---------------------------------------------------------------------------
test('16.1 桌面端主进程：窗口状态记忆、单实例、快捷键菜单与导航安全', function () {
  var root = path.join(__dirname, '..');
  var mainSrc = fs.readFileSync(path.join(root, 'electron', 'main.js'), 'utf8');
  var preload = fs.readFileSync(path.join(root, 'electron', 'preload.js'), 'utf8');
  assert.ok(mainSrc.indexOf('requestSingleInstanceLock') !== -1 && mainSrc.indexOf('second-instance') !== -1, '应有单实例锁与二次启动聚焦');
  assert.ok(mainSrc.indexOf('window-state.json') !== -1 && mainSrc.indexOf('saveWindowState') !== -1 && mainSrc.indexOf('stateIsVisible') !== -1, '应持久化并校验窗口位置大小');
  assert.ok(mainSrc.indexOf('buildMenu()') !== -1 && mainSrc.indexOf('setMenuBarVisibility(false)') !== -1, '应有快捷键菜单且隐藏原生菜单栏');
  assert.ok(mainSrc.indexOf('will-navigate') !== -1 && mainSrc.indexOf('setWindowOpenHandler') !== -1, '外链导航应交给系统浏览器');
  assert.ok(mainSrc.indexOf('before-input-event') !== -1 && mainSrc.indexOf('app.isPackaged') !== -1, '打包后应禁用调试快捷键');
  assert.ok(mainSrc.indexOf('contextIsolation: true') !== -1 && mainSrc.indexOf('nodeIntegration: false') !== -1, '窗口应保持隔离配置');
  assert.ok(mainSrc.indexOf('normalizeDigest') !== -1 && mainSrc.indexOf('verifyFileDigest') !== -1, '更新哈希校验逻辑应保留');
  assert.ok(preload.indexOf('nativeUpdate') !== -1 && preload.indexOf('nativePlatform') !== -1 && preload.indexOf('nativeFetch') !== -1, 'preload 原生能力应保留');
});

// ---------------------------------------------------------------------------
// 17) 移动端（Capacitor / PWA / 移动浏览器）
// ---------------------------------------------------------------------------
test('17.1 移动端适配：PWA 清单、Capacitor 安全配置、安全区/触控样式与返回键关闭弹窗', function () {
  var root = path.join(__dirname, '..');
  var manifest = JSON.parse(fs.readFileSync(path.join(root, 'www', 'manifest.webmanifest'), 'utf8'));
  assert.strictEqual(manifest.display, 'standalone', 'PWA 应独立显示');
  assert.strictEqual(manifest.theme_color, '#2563eb', '主题色应与应用主色一致');
  assert.strictEqual(manifest.background_color, '#eef3fa', '背景色应与新设计一致');
  assert.strictEqual(manifest.scope, './', 'PWA 作用域应为相对路径');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2 && manifest.icons.some(function (i) { return i.purpose === 'maskable'; }), '清单应包含普通与 maskable 图标');
  var cap = JSON.parse(fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf8'));
  assert.strictEqual(cap.webDir, 'www', 'Capacitor 静态目录应为 www');
  assert.strictEqual(cap.server.androidScheme, 'https', 'Android 应使用 https scheme');
  assert.strictEqual(cap.android.allowMixedContent, false, '禁止混合内容');
  assert.strictEqual(cap.android.webContentsDebuggingEnabled, false, '发布配置关闭 WebView 调试');
  var css = fs.readFileSync(path.join(root, 'www', 'css', 'style.css'), 'utf8');
  ['env(safe-area-inset-top)', 'env(safe-area-inset-left)', 'touch-action: manipulation', '.modal::before', 'prefers-reduced-motion', '.bn-item.active'].forEach(function (k) {
    assert.ok(css.indexOf(k) !== -1, '缺少移动端样式：' + k);
  });
  var html = fs.readFileSync(path.join(root, 'www', 'index.html'), 'utf8');
  assert.ok(html.indexOf('viewport-fit=cover') !== -1 && html.indexOf('apple-mobile-web-app-capable') !== -1 && html.indexOf('format-detection') !== -1, '页面应包含移动端/PWA 元信息');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  assert.ok(appSrc.indexOf('modalHistoryPushed') !== -1 && appSrc.indexOf("window.addEventListener('popstate'") !== -1 && appSrc.indexOf("history.pushState({ modal: id }") !== -1, '弹窗应接入浏览器/硬件返回键关闭逻辑');
});

// ---------------------------------------------------------------------------
// 18) 我的模板（本机保存）与订阅链接检测 / 导入
// ---------------------------------------------------------------------------
test('18.1 我的模板：只保留本机自定义模板（不再重复内置模板），保存并恢复自定义分组', function () {
  var root = path.join(__dirname, '..');
  var html = fs.readFileSync(path.join(root, 'www', 'index.html'), 'utf8');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  assert.ok(html.indexOf('id="template-gallery-btn" class="btn lg">我的模板</button>') !== -1, '底部按钮应为「我的模板」');
  assert.ok(html.indexOf('<h3 id="tpl-modal-title">我的模板</h3>') !== -1, '弹窗标题应为「我的模板」');
  assert.ok(html.indexOf('quick-template-builtins') === -1, '弹窗内不应再重复列出内置模板');
  assert.ok(html.indexOf('模板广场') === -1, '界面不应残留「模板广场」');
  assert.ok(appSrc.indexOf('quick-template-builtins') === -1 && appSrc.indexOf('data-tpl-apply') === -1, 'app.js 不应再渲染/绑定内置模板弹窗列表');
  assert.ok(appSrc.indexOf('groups: (state.groups || []).slice()') !== -1, '保存模板应包含自定义分组');
  assert.ok(appSrc.indexOf('applyCustomTemplate') !== -1 && appSrc.indexOf('rec.groups.forEach') !== -1, '应用模板应恢复保存的自定义分组');
  var vm = require('vm');
  var ctx = { window: {}, localStorage: { getItem: function () { return null; }, setItem: function () {} }, document: { documentElement: {} }, NodeFilter: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'www', 'js', 'i18n.js'), 'utf8'), ctx);
  ['zh-TW', 'en', 'ru', 'fa', 'ja', 'ko'].forEach(function (lang) {
    ctx.window.i18nSetLang(lang);
    ['我的模板', '保存当前配置为模板', '已保存的模板'].forEach(function (k) {
      assert.notStrictEqual(ctx.window.t(k), k, lang + ' 缺少翻译：' + k);
    });
  });
});
test('18.2 订阅链接只检测有效性与节点数，导入复用检测结果', function () {
  assert.strictEqual(Core.extractSubUrl('https://example.com/sub?token=abc'), 'https://example.com/sub?token=abc');
  assert.strictEqual(Core.extractSubUrl('  https://example.com/sub?token=abc\n'), 'https://example.com/sub?token=abc');
  assert.strictEqual(Core.extractSubUrl('https://example.com/sub\n?token=abc'), 'https://example.com/sub?token=abc');
  assert.strictEqual(Core.extractSubUrl('vless://u@1.2.3.4:443?type=tcp#x'), null);
  assert.strictEqual(Core.extractSubUrl('proxies:\n  - {name: a, type: ss}'), null);
  assert.strictEqual(Core.extractSubUrl(''), null);
  var root = path.join(__dirname, '..');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  assert.ok(appSrc.indexOf('function renderSubDetected') !== -1 && appSrc.indexOf('sub-import-all-btn') !== -1, '订阅有效时应显示摘要（有效 + 节点数 + 导入全部）');
  assert.ok(appSrc.indexOf('订阅无效：拉取失败') !== -1 && appSrc.indexOf('订阅无效：未解析到节点') !== -1, '应给出明确的无效原因');
  // 输入为订阅链接时，点击「导入为节点」走检测/缓存分支，不再把 URL 文本当内容解析报「没有解析出节点」
  var idx = appSrc.indexOf("$('import-content-btn').addEventListener");
  var block = appSrc.slice(idx, idx + 2200);
  assert.ok(block.indexOf('Core.extractSubUrl(text)') !== -1 && block.indexOf('subPending.mode') !== -1, '导入按钮应支持订阅链接检测结果');
  // 解析订阅（URL）不铺开候选节点列表，只渲染摘要；并用序号丢弃过期响应
  var pidx = appSrc.indexOf("$('parse-sub-btn').addEventListener");
  var pblock = appSrc.slice(pidx, pidx + 2600);
  assert.ok(pblock.indexOf('renderSubDetected') !== -1 && pblock.indexOf('subDetectSeq') !== -1, '解析订阅应对 URL 只展示摘要并防止过期响应覆盖');
});

// ---------------------------------------------------------------------------
// 19) 订阅检测按钮、订阅节点可见性与源↔节点同步
// ---------------------------------------------------------------------------
test('19.1 订阅检测：生成页订阅源有检测按钮，节点管理可查看订阅状态与节点清单', function () {
  var root = path.join(__dirname, '..');
  var html = fs.readFileSync(path.join(root, 'www', 'index.html'), 'utf8');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  var css = fs.readFileSync(path.join(root, 'www', 'css', 'style.css'), 'utf8');
  assert.ok(html.indexOf('id="sub-nodes-section"') !== -1 && html.indexOf('id="sub-node-list"') !== -1, '节点管理应有订阅节点区域');
  assert.ok(appSrc.indexOf("data-sact=\"check\"") !== -1, '订阅源卡片应渲染「检测」按钮');
  assert.ok(appSrc.indexOf('function checkSubscriptionSource') !== -1, '应有订阅检测逻辑');
  assert.ok(appSrc.indexOf('function renderSubNodesSection') !== -1 && appSrc.indexOf('data-subcheck') !== -1 && appSrc.indexOf('data-subtoggle') !== -1, '节点管理订阅区应支持检测与查看节点');
  assert.ok(appSrc.indexOf('subNodesCache') !== -1 && appSrc.indexOf('src.check = { url: url, ok:') !== -1, '检测结果与订阅地址绑定');
  assert.ok(appSrc.indexOf('renderSubNodesSection()') !== -1 && appSrc.indexOf('subCheckByName') !== -1, '节点管理与预览应展示检测结果');
  assert.ok(css.indexOf('.sub-nodes') !== -1 && css.indexOf('.sub-card') !== -1 && css.indexOf('.src-check-btn') !== -1, '应有订阅节点/检测按钮样式');
  var vm = require('vm');
  var ctx = { window: {}, localStorage: { getItem: function () { return null; }, setItem: function () {} }, document: { documentElement: {} }, NodeFilter: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'www', 'js', 'i18n.js'), 'utf8'), ctx);
  ['zh-TW', 'en', 'ru', 'fa', 'ja', 'ko'].forEach(function (lang) {
    ctx.window.i18nSetLang(lang);
    ['检测', '订阅节点', '未检测', '查看节点', '订阅无效', '有效 · {0} 节点'].forEach(function (k) {
      assert.notStrictEqual(ctx.window.t(k), k, lang + ' 缺少翻译：' + k);
    });
  });
});
test('19.2 源与节点同步：预览删除节点、编辑保留来源、删除订阅源同步清理导入节点', function () {
  var root = path.join(__dirname, '..');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  // 预览节点行提供删除按钮，删除写回 state.nodes 并触发 renderAll（节点管理同步）
  assert.ok(appSrc.indexOf('data-pdel=') !== -1 && appSrc.indexOf("$('preview-node-list').addEventListener('click'") !== -1, '预览节点应支持行内删除');
  // 编辑节点时保留快速粘贴源 / 订阅导入来源标记
  assert.ok(appSrc.indexOf("if (state.nodes[idx].quickSourceId) node.quickSourceId = state.nodes[idx].quickSourceId;") !== -1, '编辑节点应保留粘贴源归属');
  assert.ok(appSrc.indexOf("if (state.nodes[idx].originSubUrl) node.originSubUrl = state.nodes[idx].originSubUrl;") !== -1, '编辑节点应保留订阅导入归属');
  // 从订阅链接导入的节点记录来源地址；删除订阅源时一并删除这些本地节点并清理缓存
  assert.ok(appSrc.indexOf('extra.originSubUrl = pending.url') !== -1, '订阅导入节点应记录 originSubUrl');
  assert.ok(appSrc.indexOf('state.nodes = state.nodes.filter(function (n) { return n.originSubUrl !== url; });') !== -1, '删除订阅源应同步删除该订阅导入的本地节点');
  assert.ok(appSrc.indexOf('delete subNodesCache[url]') !== -1, '删除订阅源应清理订阅节点缓存');
  assert.ok(appSrc.indexOf("if (src.check && src.check.url !== url) src.check = null;") !== -1, '订阅链接变化应清除旧检测结果');
  // 粘贴源徽章按实际存活节点数统计（删除单个节点后同步）
  assert.ok(appSrc.indexOf('var live = state.nodes.filter(function (n) { return n.quickSourceId === src.id; }).length;') !== -1, '粘贴源节点数应按实际节点实时统计');
  // 节点管理本地节点行显示来源标记
  assert.ok(appSrc.indexOf('node-origin') !== -1 && appSrc.indexOf("t('粘贴源')") !== -1 && appSrc.indexOf("t('订阅导入')") !== -1, '节点行应显示来源标记');
});

// ---------------------------------------------------------------------------
// 20) 升级数据目录稳定性（1.0.0 → 1.1.0 数据"丢失"回归）
// ---------------------------------------------------------------------------
test('20.1 桌面端 userData 固定回旧目录 node-yml-config-tool，并兼容 1.1.0 新目录数据', function () {
  var root = path.join(__dirname, '..');
  var main = fs.readFileSync(path.join(root, 'electron', 'main.js'), 'utf8');
  assert.ok(main.indexOf("'node-yml-config-tool'") !== -1, '应使用旧版本固定目录名 node-yml-config-tool');
  assert.ok(main.indexOf("'Clash YML 配置工具'") !== -1, '应识别 1.1.0 误创建的新目录');
  assert.ok(main.indexOf('fs.cpSync(renamedDir, legacyDir') !== -1, '旧目录无数据时应从新目录复制迁移');
  assert.ok(main.indexOf("fs.existsSync(path.join(dir, 'Local Storage', 'leveldb'))") !== -1, '应按 Local Storage/leveldb 判断目录是否有数据');
  assert.ok(main.indexOf("app.setPath('userData', userDataDir)") !== -1, '必须显式设置 userData 为稳定目录');
  // app.setPath 必须在 app.setName 之后，避免 setName 的默认目录覆盖显式路径
  assert.ok(main.indexOf('app.setName(') < main.indexOf("app.setPath('userData'"), 'setName 应先于 setPath(userData)');
  // 旧数据（v1.0.0 状态结构）能被当前 loadStateFromStorage 正常读取并迁移
  var legacy = {
    nodes: [{ id: 'n1', groupName: ' 全部节点', location: '美国', server: '203.0.113.10', port: 443, type: 'vless', details: { uuid: 'u', tls: true, sni: 'legacy.example.com', network: 'tcp' } }],
    groups: [], subscriptions: [], rules: null,
    settings: { dnsScheme: 'bettbox', hostsOptimize: true }
  };
  var oldStore = {};
  var io = {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(oldStore, k) ? oldStore[k] : null; },
    setItem: function (k, v) { oldStore[k] = String(v); },
    removeItem: function (k) { delete oldStore[k]; }
  };
  oldStore['node-yml-config-tool-state-v1'] = JSON.stringify(legacy);
  var r = Core.loadStateFromStorage(io, 'node-yml-config-tool-state-v1');
  assert.ok(r && !r.issue && r.state && Array.isArray(r.state.nodes) && r.state.nodes.length === 1, '旧版状态应可加载且不触发损坏备份');
  Core.normalizeDetails(r.state.nodes[0].details);
  assert.strictEqual(r.state.nodes[0].details.servername, 'legacy.example.com', '旧 sni 字段应迁移为 servername');
  var emptyDefault = Core.parseStoredState('').state;
  assert.ok(Array.isArray(emptyDefault.rules) && emptyDefault.rules.length > 0, '空状态应带默认规则');
});

// ---------------------------------------------------------------------------
// 21) 生成页粘贴源：快捷设置分组 + 检测国家
// ---------------------------------------------------------------------------
test('21.1 粘贴源卡片提供分组选择与检测国家，切换分组同步移动节点', function () {
  var root = path.join(__dirname, '..');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  var css = fs.readFileSync(path.join(root, 'www', 'css', 'style.css'), 'utf8');
  assert.ok(appSrc.indexOf('class="src-group-sel"') !== -1 && appSrc.indexOf('data-sgroup=') !== -1, '粘贴源卡片应渲染分组下拉框');
  assert.ok(appSrc.indexOf("data-sact=\"detect\"") !== -1 && appSrc.indexOf("t('检测国家')") !== -1, '粘贴源卡片应渲染「检测国家」按钮');
  assert.ok(appSrc.indexOf('data-newgroupfor=') !== -1 && appSrc.indexOf("data-sact=\"applygroup\"") !== -1, '选择新建分组时应展开行内输入与「应用」');
  assert.ok(appSrc.indexOf('function setSourceGroup') !== -1 && appSrc.indexOf('src.groupName = target;') !== -1, '应有切换分组并移动该源节点的逻辑');
  assert.ok(appSrc.indexOf("n.quickSourceId === src.id") !== -1 && appSrc.indexOf('n.groupName = target') !== -1, '切换分组只影响该粘贴源名下节点');
  assert.ok(appSrc.indexOf('function detectSourceCountries') !== -1 && appSrc.indexOf('lookupServerCountry(server)') !== -1, '应有粘贴源批量检测国家逻辑');
  assert.ok(appSrc.indexOf("if (typeof src.groupName !== 'string' || !src.groupName) src.groupName = Core.ALL_GROUP;") !== -1, '旧数据应补默认分组');
  assert.ok(appSrc.indexOf('groupName: c.fromPrefix ? c.groupName : (targetGroup') !== -1, '内容变化重建节点时应使用该源的目标分组');
  assert.ok(css.indexOf('.src-config') !== -1 && css.indexOf('.src-newgroup-row') !== -1, '应有粘贴源分组/检测行的样式');
  var vm = require('vm');
  var ctx = { window: {}, localStorage: { getItem: function () { return null; }, setItem: function () {} }, document: { documentElement: {} }, NodeFilter: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'www', 'js', 'i18n.js'), 'utf8'), ctx);
  ['zh-TW', 'en', 'ru', 'fa', 'ja', 'ko'].forEach(function (lang) {
    ctx.window.i18nSetLang(lang);
    ['检测国家', '导入到分组', '请先填写新分组名', '分组已更新：{0}', '请先粘贴内容解析出节点', '检测失败：{0}'].forEach(function (k) {
      assert.notStrictEqual(ctx.window.t(k), k, lang + ' 缺少翻译：' + k);
    });
  });
});

// ---------------------------------------------------------------------------
// 22) 订阅拉取修复：Worker 代理 / Clash UA / 各种格式订阅直接导入为本地节点
// ---------------------------------------------------------------------------
test('22.1 Worker /api/fetch-sub：同源校验、内网地址拦截、UA 重试与响应限制', function () {
  var root = path.join(__dirname, '..');
  var workerUrl = require('url').pathToFileURL(path.join(root, 'worker', 'index.mjs')).href;
  var script = [
    'import worker from ' + JSON.stringify(workerUrl) + ';',
    'const calls = [];',
    'globalThis.fetch = async (u, o) => {',
    '  const url = String(u); const ua = (o && o.headers && o.headers["User-Agent"]) || "";',
    '  calls.push({ url, ua });',
    '  if (url.indexOf("needs-v2") !== -1) return new Response(ua.indexOf("Clash") === 0 ? "forbidden" : "vmess://ok", { status: ua.indexOf("Clash") === 0 ? 403 : 200 });',
    '  if (url.indexOf("down") !== -1) throw new Error("boom");',
    '  return new Response("vless://ok", { status: 200, headers: { "Content-Type": "text/plain" } });',
    '};',
    'const H = { "X-Requested-With": "node-yml-config-tool" };',
    'const mk = (u, opt) => new Request(u, opt || {});',
    'const base = "https://site.test/api/fetch-sub?url=";',
    'let r = await worker.fetch(mk(base + encodeURIComponent("https://sub.example.com/a")));',
    'if (r.status !== 403) throw new Error("missing header should 403, got " + r.status);',
    'r = await worker.fetch(mk(base + encodeURIComponent("https://sub.example.com/a"), { headers: Object.assign({ Origin: "https://evil.test" }, H) }));',
    'if (r.status !== 403) throw new Error("cross origin should 403, got " + r.status);',
    'r = await worker.fetch(mk(base + encodeURIComponent("http://127.0.0.1/sub"), { headers: H }));',
    'if (r.status !== 400) throw new Error("private host should 400, got " + r.status);',
    'r = await worker.fetch(mk(base + encodeURIComponent("http://localhost/sub"), { headers: H }));',
    'if (r.status !== 400) throw new Error("localhost should 400, got " + r.status);',
    'r = await worker.fetch(mk(base + encodeURIComponent("ftp://sub.example.com/a"), { headers: H }));',
    'if (r.status !== 400) throw new Error("ftp should 400, got " + r.status);',
    'r = await worker.fetch(mk(base + encodeURIComponent("https://sub.example.com/a"), { method: "POST", headers: H }));',
    'if (r.status !== 405) throw new Error("POST should 405, got " + r.status);',
    'calls.length = 0; r = await worker.fetch(mk(base + encodeURIComponent("https://sub.example.com/a"), { headers: H }));',
    'if (r.status !== 200 || (await r.text()) !== "vless://ok") throw new Error("valid fetch failed");',
    'if (calls[0].ua !== "Clash/1.18.0") throw new Error("should try Clash UA first, got " + calls[0].ua);',
    'calls.length = 0; r = await worker.fetch(mk(base + encodeURIComponent("https://sub.example.com/needs-v2"), { headers: H }));',
    'if (r.status !== 200 || (await r.text()) !== "vmess://ok") throw new Error("UA fallback failed");',
    'if (calls.length < 2 || calls[1].ua !== "v2rayN/6.0") throw new Error("should retry with v2rayN UA, got " + JSON.stringify(calls));',
    'r = await worker.fetch(mk(base + encodeURIComponent("https://sub.example.com/down"), { headers: H }));',
    'if (r.status !== 502) throw new Error("downstream failure should 502, got " + r.status);',
    'console.log("FETCHSUB_OK");'
  ].join('\n');
  var out = cp.execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.ok(out.indexOf('FETCHSUB_OK') !== -1, 'Worker fetch-sub 测试失败: ' + out);
});
test('22.2 订阅检测改为 Clash UA + Worker 代理，订阅源支持直接导入为本地节点', function () {
  var root = path.join(__dirname, '..');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  var main = fs.readFileSync(path.join(root, 'electron', 'main.js'), 'utf8');
  var worker = fs.readFileSync(path.join(root, 'worker', 'index.mjs'), 'utf8');
  // 拉取逻辑：Clash UA 优先，网页走同源 Worker 代理并回退直连
  assert.ok(appSrc.indexOf("var headers = { 'User-Agent': 'Clash/1.18.0' };") !== -1, '应使用 Clash UA 拉取订阅（避免被屏蔽且拿到 Clash 格式）');
  assert.ok(appSrc.indexOf("'/api/fetch-sub?url=' + encodeURIComponent(url)") !== -1, '网页版应通过同源 Worker 代理拉取订阅');
  assert.ok(appSrc.indexOf("'X-Requested-With': 'node-yml-config-tool'") !== -1, '代理请求应带校验头');
  assert.ok(appSrc.indexOf('浏览器跨域限制，请部署到 Cloudflare Workers 或使用桌面端') !== -1, '跨域失败应有明确提示');
  assert.ok(worker.indexOf("url.pathname === '/api/fetch-sub'") !== -1 && worker.indexOf('function isPrivateHost') !== -1, 'Worker 应提供 /api/fetch-sub 并拦截内网地址');
  assert.ok(main.indexOf("'Clash/1.18.0', 'v2rayN/6.0'") !== -1 && main.indexOf("const res = await net.fetch(String(url), { headers: h });") !== -1, '桌面端拉取应支持 UA 重试');
  // 订阅源直接导入为本地节点
  assert.ok(appSrc.indexOf('function importSubscriptionNodes') !== -1 && appSrc.indexOf('data-sact="importnodes"') !== -1, '订阅源应有「导入为本地节点」');
  assert.ok(appSrc.indexOf('src.converted = true;') !== -1 && appSrc.indexOf("if (src.converted && src.convertedUrl === url)") !== -1, '导入后应标记转换并跳过 proxy-provider 导出');
  assert.ok(appSrc.indexOf("var fmt = Core.decodeSubContent(content).yaml ? 'clash' : 'links';") !== -1, '应识别 Clash 配置与链接列表（v2rayN）格式');
  assert.ok(appSrc.indexOf('originSubUrl: url') !== -1, '导入节点应记录订阅来源地址');
  var vm = require('vm');
  var ctx = { window: {}, localStorage: { getItem: function () { return null; }, setItem: function () {} }, document: { documentElement: {} }, NodeFilter: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'www', 'js', 'i18n.js'), 'utf8'), ctx);
  ['zh-TW', 'en', 'ru', 'fa', 'ja', 'ko'].forEach(function (lang) {
    ctx.window.i18nSetLang(lang);
    ['导入为本地节点', '重新导入节点', '链接列表（v2rayN 等）', 'Clash 配置', '已导入为本地节点', '支持 Clash 配置、Base64、v2rayN 与链接列表订阅，解析后转为本地节点', '浏览器跨域限制，请部署到 Cloudflare Workers 或使用桌面端（{0}）'].forEach(function (k) {
      assert.notStrictEqual(ctx.window.t(k), k, lang + ' 缺少翻译：' + k);
    });
  });
});

// ---------------------------------------------------------------------------
// 23) 订阅导入本地节点：订阅名自动建同名分组，已有同名分组直接进入
// ---------------------------------------------------------------------------
test('23.1 订阅名自动创建同名分组，节点归入该分组并可导出为自定义分组', function () {
  var st = Core.emptyState();
  assert.strictEqual(st.groups.indexOf('AWS'), -1);
  var res = Core.resolveImportGroup(st, 'AWS');
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.group, 'AWS');
  assert.strictEqual(res.created, true);
  assert.deepStrictEqual(st.groups, ['AWS']);
  var added = Core.addNode(st, baseNode('trojan', { password: 'p', servername: 'a.example.com' }, { groupName: res.group, location: '美国' }));
  assert.strictEqual(added.ok, true, added.error);
  assert.strictEqual(added.node.groupName, 'AWS');
  assert.strictEqual(Core.buildNodeName(added.node).indexOf('AWS|'), 0);
  var custom = Core.listGroups(st).filter(function (g) { return g.name === 'AWS'; })[0];
  assert.ok(custom && custom.custom === true, 'AWS 应出现在自定义分组中');
  var y = Core.generateFullYaml(st);
  mustInclude(y, 'name: AWS, type: select, include-all: true, filter: "^AWS\\\\|"', '自定义分组导出');
  mustInclude(y, 'name: "AWS|美国|example.com|443"', '节点名以分组名为前缀');
});

test('23.2 已有同名分组时直接复用，不重复创建', function () {
  var st = Core.emptyState();
  assert.strictEqual(Core.addGroup(st, 'AWS').ok, true);
  var before = st.groups.length;
  var res = Core.resolveImportGroup(st, ' AWS ');
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.group, 'AWS');
  assert.strictEqual(res.created, false);
  assert.strictEqual(st.groups.length, before, '不应重复添加同名分组');
  assert.strictEqual(st.groups.filter(function (g) { return g === 'AWS'; }).length, 1);
  // 旧数据里只有节点带分组名、state.groups 未登记时：复用同名并把分组补登记，保证导出
  var legacy = Core.emptyState();
  legacy.nodes.push(baseNode('trojan', { password: 'p' }, { groupName: 'AWS' }));
  var r2 = Core.resolveImportGroup(legacy, 'AWS');
  assert.strictEqual(r2.group, 'AWS');
  assert.strictEqual(r2.created, false);
  assert.strictEqual(legacy.groups.indexOf('AWS') !== -1, true);
});

test('23.3 订阅名为保留名/非法字符/空时回落到「全部节点」', function () {
  ['香港', '直连', '默认代理', '全部节点', '手动选择', 'DIRECT', 'bad|name', 'a,b', ''].forEach(function (bad) {
    var st = Core.emptyState();
    var res = Core.resolveImportGroup(st, bad);
    assert.strictEqual(res.ok, false, bad + ' 应不可用');
    assert.strictEqual(res.group, Core.ALL_GROUP, bad + ' 应回落全部节点');
    assert.strictEqual(st.groups.length, 0, bad + ' 不应创建分组');
  });
});

test('23.4 导入为本地节点按订阅名取分组，并提示分组与多语言文案', function () {
  var root = path.join(__dirname, '..');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  var start = appSrc.indexOf('function importSubscriptionNodes');
  var end = appSrc.indexOf('function detectSourceCountries', start);
  assert.ok(start !== -1 && end > start, '应找到 importSubscriptionNodes');
  var body = appSrc.slice(start, end);
  assert.ok(body.indexOf('flushSourceDebounce();') !== -1, '导入前应刷新订阅名输入');
  assert.ok(body.indexOf('var subName = String((sub && sub.name) || src.name || \'\').trim() || Core.autoSubName(url);') !== -1, '应取订阅名作为分组名');
  assert.ok(body.indexOf('var groupRes = Core.resolveImportGroup(state, subName);') !== -1, '应按订阅名解析/创建分组');
  assert.ok(body.indexOf('groupName: targetGroup') !== -1, '导入节点应写入目标分组');
  assert.ok(body.indexOf('groupName: Core.ALL_GROUP') === -1, '导入节点不应再硬编码进入全部节点');
  assert.ok(appSrc.indexOf("t('分组：{0}', importedGroup)") !== -1, '已导入提示应显示分组');
  var vm = require('vm');
  var ctx = { window: {}, localStorage: { getItem: function () { return null; }, setItem: function () {} }, document: { documentElement: {} }, NodeFilter: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'www', 'js', 'i18n.js'), 'utf8'), ctx);
  ['zh-TW', 'en', 'ru', 'fa', 'ja', 'ko'].forEach(function (lang) {
    ctx.window.i18nSetLang(lang);
    var v = ctx.window.t('分组：{0}', 'AWS');
    assert.notStrictEqual(v, '分组：{0}', lang + ' 缺少翻译：分组：{0}');
    assert.ok(v.indexOf('AWS') !== -1, lang + ' 翻译应保留 {0} 占位符');
  });
});

// ---------------------------------------------------------------------------
// 24) 预览地区/直连分组国旗：使用随应用打包的 SVG，三端显示一致
// ---------------------------------------------------------------------------
test('24.1 地区/直连分组使用本地国旗 SVG，不依赖系统 emoji 字体', function () {
  var root = path.join(__dirname, '..');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  var cssSrc = fs.readFileSync(path.join(root, 'www', 'css', 'style.css'), 'utf8');
  var pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  var cap = JSON.parse(fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf8'));
  assert.ok(appSrc.indexOf('var GROUP_FLAGS = {') !== -1, '应有地区/直连分组国旗映射');
  assert.ok(appSrc.indexOf('function groupIconHtml(name)') !== -1, '应有统一的分组图标渲染函数');
  assert.ok(appSrc.indexOf('\'<img class="gflag" src="assets/flags/\' + code + \'.svg" alt="" draggable="false">\'') !== -1, '国旗应使用本地 SVG <img>');
  assert.strictEqual((appSrc.match(/groupIconHtml\(/g) || []).length >= 3, true, '预览列表与分组管理应共用 groupIconHtml');
  // 不再用旗帜 emoji 作为分组图标（Windows 桌面端 / 网页会退化成 CN、HK 字母）
  ['香港', '日本', '美国', '新加坡', '台湾', '德国', '英国', '韩国', '澳大利亚', '瑞士', '荷兰'].forEach(function (name) {
    var m = new RegExp("'" + name + "': '([^']+)'").exec(appSrc);
    assert.ok(m, '应配置分组国旗：' + name);
    assert.strictEqual(/[\uD83C][\uDDE6-\uDDFF]/.test(m[1]), false, name + ' 不应使用旗帜 emoji');
  });
  var map = { '直连': 'cn', '香港': 'hk', '日本': 'jp', '美国': 'us', '新加坡': 'sg', '台湾': 'cn', '德国': 'de', '英国': 'gb', '韩国': 'kr', '澳大利亚': 'au', '瑞士': 'ch', '荷兰': 'nl' };
  Object.keys(map).forEach(function (name) {
    var code = map[name];
    assert.ok(appSrc.indexOf("'" + name + "': '" + code + "'") !== -1, name + ' 应映射到 ' + code);
    var f = path.join(root, 'www', 'assets', 'flags', code + '.svg');
    assert.ok(fs.existsSync(f), '缺少本地国旗文件：' + code + '.svg');
    var svg = fs.readFileSync(f, 'utf8');
    assert.ok(/^<svg[\s>]/.test(svg) && svg.indexOf('viewBox="0 0 144 144"') !== -1, code + '.svg 应为自包含 SVG');
    assert.strictEqual(/href="https?:|<image\b/i.test(svg), false, code + '.svg 不应依赖外部资源');
  });
  assert.ok(!/GROUP_ICONS\s*=\s*\{[^}]*'香港'/.test(appSrc), '地区分组不应再走 emoji 图标表');
  assert.ok(/\.gicon\s+\.gflag\s*\{[^}]*width:\s*18px/.test(cssSrc) && cssSrc.indexOf('object-fit: contain') !== -1, '应定义预览国旗图片样式');
  assert.ok(pkg.build && Array.isArray(pkg.build.files) && pkg.build.files.indexOf('www/**/*') !== -1, '桌面打包应包含 www/assets/flags');
  assert.strictEqual(cap.webDir, 'www', '移动端 Capacitor 应打包 www/assets/flags');
});

// ---------------------------------------------------------------------------
// 25) 桌面端出口实测：Cloudflare 前置节点（WARP / 中转）通过本机内核走一遍节点定位真实国家
// ---------------------------------------------------------------------------
test('25.1 出口实测模块：内核探测、最小配置自包含与仅本机监听', function () {
  var root = path.join(__dirname, '..');
  var probe = require(path.join(root, 'electron', 'exit-probe.js'));
  var fakeCore = path.join(root, 'electron', 'exit-probe.js');
  assert.strictEqual(probe.findCore({ env: { MIHOMO_BIN: fakeCore, PATH: '' }, platform: 'win32', resourcesPath: '' }), fakeCore, 'MIHOMO_BIN 环境变量优先');
  var yaml = '  - name: "组|日本|a.com|443"\n    type: trojan\n    server: a.com\n    port: 443\n    password: p';
  var cfg = probe.buildConfig(18080, yaml, '组|日本|a.com|443');
  assert.ok(/^mixed-port: 18080$/m.test(cfg), '随机本地端口');
  assert.ok(/^allow-lan: false$/m.test(cfg) && /^bind-address: 127\.0\.0\.1$/m.test(cfg), '只监听本机');
  assert.ok(cfg.indexOf('proxies:\n' + yaml) !== -1, '嵌入待测节点 YAML');
  assert.ok(cfg.indexOf('- "组|日本|a.com|443"') !== -1 && cfg.indexOf('- MATCH,PROBE-OUT') !== -1, '固定 MATCH 到 PROBE-OUT 组');
  assert.ok(cfg.indexOf('PROBE-OUT') !== -1 && cfg.indexOf('mode: rule') !== -1, '规则模式走待测节点');
});
(function exitProbeCheck() {
  var root = path.join(__dirname, '..');
  var bin = process.env.MIHOMO_BIN || 'E:\\Program Files\\Clash Verge\\verge-mihomo.exe';
  if (!fs.existsSync(bin)) {
    try { bin = require(path.join(root, 'electron', 'exit-probe.js')).findCore(); } catch (e) { bin = ''; }
  }
  if (!bin || !fs.existsSync(bin)) { console.log('SKIP  25.2 未找到 mihomo 内核，跳过出口实测集成校验'); return; }
  test('25.2 出口实测集成：本地假出口 + 真实内核，返回真实出口 IP 与国家', function () {
    var probePath = path.join(root, 'electron', 'exit-probe.js');
    var script = [
      "const net = require('net');",
      "const probe = require(" + JSON.stringify(probePath) + ");",
      "function fakeSocks() {",
      "  return new Promise((resolve, reject) => {",
      "    const srv = net.createServer((sock) => {",
      "      let stage = 0; let buf = Buffer.alloc(0);",
      "      sock.on('data', (d) => {",
      "        buf = Buffer.concat([buf, d]);",
      "        if (stage === 0) { if (buf.length < 2) return; const n = buf[1]; if (buf.length < 2 + n) return; buf = buf.slice(2 + n); sock.write(Buffer.from([5, 0])); stage = 1; }",
      "        if (stage === 1) { if (buf.length < 5) return; const atyp = buf[3]; let need = 0;",
      "          if (atyp === 1) need = 10; else if (atyp === 3) { if (buf.length < 5) return; need = 4 + 1 + buf[4] + 2; } else if (atyp === 4) need = 22;",
      "          if (buf.length < need) return; buf = buf.slice(need); sock.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])); stage = 2; }",
      "        if (stage === 2) { if (buf.toString('utf8').indexOf('\\r\\n\\r\\n') === -1) return; stage = 3;",
      "          const body = JSON.stringify({ status: 'success', country: 'Japan', countryCode: 'JP', city: 'Narita', query: '104.28.157.39' });",
      "          sock.write('HTTP/1.1 200 OK\\r\\nContent-Type: application/json\\r\\nContent-Length: ' + Buffer.byteLength(body) + '\\r\\nConnection: close\\r\\n\\r\\n' + body, () => sock.end()); }",
      "      });",
      "      sock.on('error', () => {});",
      "    });",
      "    srv.on('error', reject);",
      "    srv.listen(0, '127.0.0.1', () => resolve({ port: srv.address().port, close: () => srv.close() }));",
      "  });",
      "}",
      "(async () => {",
      "  const fake = await fakeSocks();",
      "  const name = 'FAKE|未知|127.0.0.1|' + fake.port;",
      "  const yaml = '  - name: ' + JSON.stringify(name) + '\\n    type: socks5\\n    server: 127.0.0.1\\n    port: ' + fake.port + '\\n    udp: false';",
      "  const r = await probe.probeExit({ corePath: " + JSON.stringify(bin) + ", nodeYaml: yaml, nodeName: name, timeoutMs: 12000 });",
      "  console.log('PROBE_RESULT ' + JSON.stringify(r));",
      "  fake.close();",
      "  process.exit(r && r.ok && r.countryCode === 'JP' && r.ip === '104.28.157.39' && r.city === 'Narita' ? 0 : 2);",
      "})().catch((e) => { console.log('PROBE_ERR ' + (e && e.stack || e)); process.exit(3); });"
    ].join('\n');
    var r = cp.spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 25000 });
    var out = (r.stdout || '') + (r.stderr || '');
    assert.strictEqual(r.status, 0, '出口实测集成失败:\n' + out);
    assert.ok(out.indexOf('"countryCode":"JP"') !== -1 && out.indexOf('"ip":"104.28.157.39"') !== -1, '应返回真实出口 IP 与日本:\n' + out);
  });
})();
test('25.3 桌面端出口实测接线：主进程 IPC / preload / 前端定位与多语言文案', function () {
  var root = path.join(__dirname, '..');
  var mainSrc = fs.readFileSync(path.join(root, 'electron', 'main.js'), 'utf8');
  var preloadSrc = fs.readFileSync(path.join(root, 'electron', 'preload.js'), 'utf8');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  assert.ok(mainSrc.indexOf("require('./exit-probe.js')") !== -1 && mainSrc.indexOf("ipcMain.handle('probe-exit'") !== -1, '主进程应注册 probe-exit IPC');
  assert.ok(mainSrc.indexOf('function sanitizeProbeNode') !== -1 && mainSrc.indexOf('Core.nodeYaml(node)') !== -1 && mainSrc.indexOf('Core.buildNodeName(node)') !== -1, '主进程应校验节点并用核心生成 YAML/节点名');
  assert.ok(preloadSrc.indexOf('exposeInMainWorld(\'nativeProbeExit\'') !== -1 && preloadSrc.indexOf("ipcRenderer.invoke('probe-exit', node)") !== -1, 'preload 应暴露 nativeProbeExit');
  assert.ok(appSrc.indexOf('function probeExitViaCore') !== -1 && appSrc.indexOf('window.nativeProbeExit(payload)') !== -1, '前端应调用 nativeProbeExit');
  assert.ok(appSrc.indexOf('Core.countryNameByCode(r.countryCode)') !== -1, '出口国家代码应转换为中文地区名');
  assert.ok(appSrc.indexOf('function locateTargets') !== -1 && appSrc.indexOf('if (!window.nativeProbeExit)') !== -1, '应保留网页端/移动端无内核时的原有行为');
  var detect1 = appSrc.indexOf('function detectSourceCountries');
  var detect1End = appSrc.indexOf('// 导入源', detect1);
  assert.ok(appSrc.slice(detect1, detect1End).indexOf('locateTargets(targets,') !== -1, '粘贴源国家检测应走统一 locateTargets');
  var detect2 = appSrc.indexOf('function detectCountries(btn)');
  var detect2End = appSrc.indexOf("$('parse-sub-btn').addEventListener", detect2);
  assert.ok(appSrc.slice(detect2, detect2End).indexOf('locateTargets(targets,') !== -1, '候选节点一键检测国家应走统一 locateTargets');
  assert.strictEqual(Core.countryNameByCode('JP'), '日本');
  var vm = require('vm');
  var ctx = { window: {}, localStorage: { getItem: function () { return null; }, setItem: function () {} }, document: { documentElement: {} }, NodeFilter: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'www', 'js', 'i18n.js'), 'utf8'), ctx);
  var keys = ['未知错误', '出口实测失败：{0}', '未找到本机 Clash / mihomo 内核，无法实测 CDN 节点出口（可用环境变量 MIHOMO_BIN 指定内核路径）'];
  ['zh-TW', 'en', 'ru', 'fa', 'ja', 'ko'].forEach(function (lang) {
    ctx.window.i18nSetLang(lang);
    keys.forEach(function (k) {
      assert.notStrictEqual(ctx.window.t(k, 'X'), k, lang + ' 缺少翻译：' + k);
    });
  });
});

// ---------------------------------------------------------------------------
// 26) 分流规则页改版：名称 + 应用标签 + 规则 + 顺序直观展示，顺序快捷调整，新规则插在局域网后
// ---------------------------------------------------------------------------
test('26.1 规则展示元数据：默认规则全部有可读名称与应用标签，自定义可覆盖与自动归类', function () {
  ['full', 'standard', 'lite'].forEach(function (tpl) {
    Core.defaultRules(tpl).forEach(function (r) {
      var key = r.type + '|' + (r.payload || '');
      assert.ok(Core.RULE_META[key], tpl + ' 缺少规则元数据：' + key);
      var info = Core.ruleDisplayInfo(r);
      assert.ok(info.name && info.tag, tpl + ' 规则缺少名称或标签：' + key);
    });
  });
  assert.deepStrictEqual(
    { name: Core.ruleDisplayInfo({ type: 'RULE-SET', payload: 'ai' }).name, tag: Core.ruleDisplayInfo({ type: 'RULE-SET', payload: 'ai' }).tag },
    { name: 'AI 服务', tag: 'AI' }
  );
  assert.strictEqual(Core.ruleDisplayInfo({ type: 'RULE-SET', payload: 'cryptocurrency' }).tag, '金融');
  assert.strictEqual(Core.ruleDisplayInfo({ type: 'RULE-SET', payload: 'private' }).name, '局域网 / 私有地址');
  assert.strictEqual(Core.ruleDisplayInfo({ type: 'AND', payload: '((NETWORK,UDP),(DST-PORT,443))' }).tag, '全局');
  assert.strictEqual(Core.ruleDisplayInfo({ type: 'MATCH', payload: '' }).name, '兜底规则');
  var c = Core.ruleDisplayInfo({ type: 'RULE-SET', payload: 'ai', name: '我的 AI', tag: '工作' });
  assert.strictEqual(c.name, '我的 AI');
  assert.strictEqual(c.tag, '工作');
  var d = Core.ruleDisplayInfo({ type: 'DOMAIN-SUFFIX', payload: 'cexpm.com' });
  assert.strictEqual(d.name, 'cexpm.com');
  assert.strictEqual(d.tag, '域名');
  assert.strictEqual(Core.ruleDisplayInfo({ type: 'IP-CIDR', payload: '1.2.3.0/24' }).tag, 'IP');
  assert.strictEqual(Core.ruleDisplayInfo({ type: 'GEOIP', payload: 'US' }).tag, 'IP');
});

test('26.2 自定义规则默认插入局域网规则后；顺序号与上下移移动正确', function () {
  var rules = Core.defaultRules('full');
  assert.strictEqual(rules[0].payload, 'private');
  assert.strictEqual(rules[1].payload, 'private_ip');
  assert.strictEqual(Core.customRuleInsertIndex(rules), 2, '应插在 private / private_ip 之后');
  rules.splice(2, 0, { type: 'DOMAIN-SUFFIX', payload: 'cexpm.com', target: 'DIRECT', builtin: false, name: '山西诚骁', tag: '支付平台' });
  assert.strictEqual(Core.customRuleInsertIndex(rules), 3, '后续自定义规则应追加在已有自定义规则之后');
  assert.strictEqual(Core.customRuleInsertIndex(Core.defaultRules('lite')), 2, '精简版同样插在局域网规则之后');
  // 顺序号：从索引 2 移到索引 4（即第 5 位）
  assert.strictEqual(Core.moveRule(rules, 2, 4), true);
  assert.strictEqual(rules[4].payload, 'cexpm.com');
  // 移到最前
  assert.strictEqual(Core.moveRule(rules, 4, 0), true);
  assert.strictEqual(rules[0].payload, 'cexpm.com');
  // 越界 / 原地不动不改动顺序
  assert.strictEqual(Core.moveRule(rules, 0, 999), false);
  assert.strictEqual(Core.moveRule(rules, -1, 2), false);
  assert.strictEqual(Core.moveRule(rules, 3, 3), false);
  assert.strictEqual(rules[0].payload, 'cexpm.com');
  // 无局域网规则时插到最前；不插到 MATCH 之后
  var noLan = [{ type: 'RULE-SET', payload: 'category-ads', builtin: true }, { type: 'MATCH', payload: '', builtin: true }];
  assert.strictEqual(Core.customRuleInsertIndex(noLan), 0);
  var beforeMatch = [{ type: 'RULE-SET', payload: 'private', builtin: true }, { type: 'RULE-SET', payload: 'private_ip', builtin: true }, { type: 'MATCH', payload: '', builtin: true }, { type: 'DOMAIN', payload: 'x.com', builtin: false }];
  assert.strictEqual(Core.customRuleInsertIndex(beforeMatch), 2, '不应插到 MATCH 之后');
});

test('26.3 分流规则页界面：名称/标签/规则/顺序展示、顺序快捷调整与六语翻译', function () {
  var root = path.join(__dirname, '..');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  var cssSrc = fs.readFileSync(path.join(root, 'www', 'css', 'style.css'), 'utf8');
  var htmlSrc = fs.readFileSync(path.join(root, 'www', 'index.html'), 'utf8');
  var rStart = appSrc.indexOf('function renderRules()');
  var rEnd = appSrc.indexOf('function syncRuleType()', rStart);
  var render = appSrc.slice(rStart, rEnd);
  assert.ok(render.indexOf('Core.ruleDisplayInfo(r)') !== -1, '渲染应使用 ruleDisplayInfo');
  assert.ok(render.indexOf('rule-name-input') !== -1 && render.indexOf('rule-tag-input') !== -1, '所有规则（含默认规则）名称与应用标签都应可编辑');
  assert.ok(render.indexOf('type="number"') !== -1 && render.indexOf('rule-order-input') !== -1, '所有规则都应显示可编辑顺序号');
  assert.ok(render.indexOf('data-ract="up"') !== -1 && render.indexOf('data-ract="down"') !== -1 && render.indexOf('rule-order-btns') !== -1, '应提供快捷上移/下移按钮');
  assert.ok(render.indexOf('rule-target-sel') !== -1 && render.indexOf('data-ract="del"') !== -1, '所有规则都应可改目标并可删除');
  assert.ok(render.indexOf('after-match') !== -1, 'MATCH 之后规则高亮');
  assert.ok(render.indexOf("rule-target-tag tone-' + ruleTargetTone(r.target)") !== -1, '目标策略标签应使用配色徽章样式');
  assert.ok(render.indexOf("rule-tag rule-tag-input tone-' + ruleTagTone(info.tag)") !== -1, '应用标签应使用配色徽章样式');
  assert.strictEqual(render.indexOf('rule-default-badge'), -1, '不再显示无用的「默认」标签');
  assert.strictEqual(render.indexOf("esc(t('默认'))"), -1, '规则行不应再渲染默认徽章');
  assert.ok(appSrc.indexOf('function ruleTargetTone(name)') !== -1 && appSrc.indexOf('function ruleTagTone(tag)') !== -1, '应有目标/标签配色函数');
  assert.ok(appSrc.indexOf("'DIRECT': 'green'") !== -1 && appSrc.indexOf("'AI': 'violet'") !== -1 && appSrc.indexOf("'局域网': 'green'") !== -1, '配色表应覆盖常见目标与标签');
  assert.ok(render.indexOf('rule-order-static') === -1 && render.indexOf('rule-target-pill') === -1, '不应再有锁定样式的固定序号/静默目标');
  assert.strictEqual(render.indexOf("var orderBtns = r.builtin ? '' :"), -1, '默认规则不应跳过排序按钮');
  assert.strictEqual(render.indexOf("var delBtn = r.builtin ? '' :"), -1, '默认规则不应跳过删除按钮');
  // 事件接线
  var evStart = appSrc.indexOf("$('rule-list').addEventListener('change'", rEnd);
  var evEnd = appSrc.indexOf("$('reset-rules-btn')", evStart);
  var events = appSrc.slice(evStart, evEnd);
  assert.ok(events.indexOf('rule-order-input') !== -1 && events.indexOf('Core.moveRule(state.rules, from, want - 1)') !== -1, '顺序号 change 应调用 moveRule');
  assert.ok(events.indexOf('rule-tag-input') !== -1 && events.indexOf('state.rules[idx].tag = el.value.trim()') !== -1, '标签输入应保存到规则');
  assert.ok(events.indexOf('state.rules[idx].name = el.value.trim()') !== -1, '名称输入应保存到规则');
  assert.ok(events.indexOf('state.rules[idx].target = el.value; save(); renderRules(); refreshPreviewOnly();') !== -1, '修改目标后应重渲染刷新配色标签');
  assert.ok(/Core\.moveRule\(state\.rules, i, i - 1\)/.test(events) && /Core\.moveRule\(state\.rules, i, i \+ 1\)/.test(events), '上下移应走 moveRule');
  assert.ok(events.indexOf('var insIdx = Core.customRuleInsertIndex(state.rules);') !== -1 && events.indexOf('state.rules.splice(insIdx, 0, newRule)') !== -1, '添加规则应插到局域网规则之后');
  assert.ok(events.indexOf("tag: $('rule-tag') ? $('rule-tag').value.trim() : ''") !== -1, '新规则应保存应用标签');
  // HTML / CSS
  assert.ok(htmlSrc.indexOf('id="rule-tag"') !== -1 && htmlSrc.indexOf('应用标签（可选）') !== -1, '添加规则表单应有应用标签输入');
  assert.ok(htmlSrc.indexOf('新添加的规则默认插在局域网规则之后') !== -1, '提示文案应说明默认插入位置');
  ['.rule-info', '.rule-name', '.rule-tag-input', '.rule-order-input', '.rule-order-btns', '.rule-target-sel', '.rule-target-tag',
    '.rule-item.after-match', '.tone-blue', '.tone-green', '.tone-amber', '.tone-red', '.tone-violet', '.tone-teal', '.tone-slate'].forEach(function (sel) {
    assert.ok(cssSrc.indexOf(sel) !== -1, '缺少样式：' + sel);
  });
  assert.ok(cssSrc.indexOf('color-mix(in srgb, var(--tag-fg)') !== -1 || cssSrc.indexOf('--tag-bg: color-mix') !== -1, '标签应使用半透明同色系徽章样式');
  assert.ok(cssSrc.indexOf('border: 1px solid var(--tag-border)') !== -1, '分流策略标签应有同色描边');
  assert.strictEqual(cssSrc.indexOf('.rule-item.locked'), -1, '不应保留锁定样式');
  assert.strictEqual(cssSrc.indexOf('.rule-order-static'), -1, '不应保留固定序号样式');
  assert.strictEqual(cssSrc.indexOf('.rule-default-badge'), -1, '不应保留无用的默认徽章样式');
  assert.strictEqual(cssSrc.indexOf('.rule-item.builtin-rule'), -1, '默认规则与自定义规则应统一卡片背景');
  // 六种语言翻译
  var vm = require('vm');
  var ctx = { window: {}, localStorage: { getItem: function () { return null; }, setItem: function () {} }, document: { documentElement: {} }, NodeFilter: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'www', 'js', 'i18n.js'), 'utf8'), ctx);
  var keys = ['应用标签', '应用标签（可选）', '如 支付平台 / 新闻资讯', '如 Stripe（仅写入注释，方便辨认）',
    '输入顺序号后按回车快速调整（1 在最前）',
    '所有规则都可自由调整：名称、应用标签、目标策略组可直接修改，也能删除或用「顺序」数字框 / ↑↓ 调整位置（新添加的规则默认插在局域网规则之后）；点「恢复默认规则」可还原内置规则。规则按从上到下匹配，MATCH 是兜底规则，导出时会自动忽略排在它之后的规则。'];
  ['zh-TW', 'en', 'ru', 'fa', 'ja', 'ko'].forEach(function (lang) {
    ctx.window.i18nSetLang(lang);
    keys.forEach(function (k) {
      assert.notStrictEqual(ctx.window.t(k), k, lang + ' 缺少翻译：' + k.slice(0, 24));
    });
  });
});

// ---------------------------------------------------------------------------
// 28) 默认规则不再完全锁定：可改目标/名称/标签/顺序/删除，加载时保留用户调整
// ---------------------------------------------------------------------------
test('28.1 默认规则不再强制锁定：加载不覆盖修改、不补回删除，恢复默认仍可用', function () {
  var root = path.join(__dirname, '..');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  var rules = Core.defaultRules('full');
  rules[0].target = '直连';
  rules[0].name = '我的局域网';
  rules[0].tag = '自用';
  var cat = rules.splice(2, 1)[0];
  rules.splice(5, 0, cat);
  var gi = rules.findIndex(function (r) { return r.payload === 'games_cn'; });
  rules.splice(gi, 1);
  var catIdx = rules.indexOf(cat);
  var out = Core.markBuiltinRules(rules, 'full');
  assert.strictEqual(out.length, rules.length, '加载不应补回被删除的默认规则');
  assert.ok(!out.some(function (r) { return r.payload === 'games_cn'; }), '被删除的默认规则不应恢复');
  assert.strictEqual(out[0].target, '直连', '修改过的目标应保留');
  assert.strictEqual(out[0].name, '我的局域网', '修改过的名称应保留');
  assert.strictEqual(out[0].tag, '自用', '修改过的标签应保留');
  assert.strictEqual(out[0].builtin, true, '修改后的默认规则仍视为内置规则');
  assert.strictEqual(out[catIdx], cat, '调整后的顺序应保留');
  // 旧数据没有 builtin 标记时补标；自定义规则不会被误标
  var legacy = [{ type: 'RULE-SET', payload: 'private' }, { type: 'DOMAIN-SUFFIX', payload: 'cexpm.com' }, { type: 'MATCH', payload: '' }];
  var marked = Core.markBuiltinRules(legacy, 'full');
  assert.strictEqual(marked[0].builtin, true);
  assert.strictEqual(marked[1].builtin, false);
  assert.strictEqual(marked[2].builtin, true);
  // 加载迁移不再强制对齐默认规则、不补回删除
  assert.ok(appSrc.indexOf('Core.markBuiltinRules(s.rules, s.settings.template)') !== -1, '加载应调用 markBuiltinRules');
  assert.strictEqual(appSrc.indexOf('defQueue'), -1, '旧强制对齐逻辑应移除');
  assert.strictEqual(appSrc.indexOf('内置（默认）规则完全锁定'), -1, '不应再有完全锁定注释');
  // 恢复默认规则仍能完整重建 39 条
  var reset = Core.defaultRules('full');
  assert.strictEqual(reset.length, 39);
  assert.strictEqual(reset[0].target, 'DIRECT');
});

// ---------------------------------------------------------------------------
// 27) CDN 节点无法实测出口时，地点名称记为 CF
// ---------------------------------------------------------------------------
test('27.1 检测不了的 Cloudflare 前置节点地点记为 CF，网页端不重复检测、桌面端有内核可重测', function () {
  var root = path.join(__dirname, '..');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  var d1 = appSrc.indexOf('function detectSourceCountries');
  var d1e = appSrc.indexOf('// 导入源', d1);
  assert.ok(d1 !== -1 && d1e > d1, '应找到 detectSourceCountries');
  var b1 = appSrc.slice(d1, d1e);
  assert.ok(b1.indexOf("if (!window.nativeProbeExit) unknownVals.push('CF');") !== -1, '网页/移动端不应重复检测已标记 CF 的节点');
  assert.ok(b1.indexOf("else if (r.status === 'cdn') { n.location = 'CF'; n.name = Core.buildNodeName(n); cdnN++; }") !== -1, '粘贴源 CDN 节点地点应改为 CF 并刷新节点名');
  var d2 = appSrc.indexOf('function detectCountries(btn)');
  var d2e = appSrc.indexOf("$('parse-sub-btn').addEventListener", d2);
  assert.ok(d2 !== -1 && d2e > d2, '应找到 detectCountries');
  var b2 = appSrc.slice(d2, d2e);
  assert.ok(b2.indexOf("c.location === 'CF' && !!window.nativeProbeExit") !== -1, '桌面端有内核时应允许重测 CF 节点');
  assert.ok(b2.indexOf("c.location = 'CF'; c.detectNote = t('CDN 前置，出口国家不确定，地点记为 CF'); cdnN++;") !== -1, '候选节点检测 CDN 应写入 CF 地点与说明');
  assert.strictEqual(Core.buildNodeName({ groupName: '白嫖', location: 'CF', server: 'saas.sin.fan', port: 443 }), '白嫖|CF|saas.sin.fan|443');
  var key = 'CDN 前置，出口国家不确定，地点记为 CF';
  var vm = require('vm');
  var ctx = { window: {}, localStorage: { getItem: function () { return null; }, setItem: function () {} }, document: { documentElement: {} }, NodeFilter: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'www', 'js', 'i18n.js'), 'utf8'), ctx);
  ['zh-TW', 'en', 'ru', 'fa', 'ja', 'ko'].forEach(function (lang) {
    ctx.window.i18nSetLang(lang);
    var v = ctx.window.t(key);
    assert.notStrictEqual(v, key, lang + ' 缺少翻译：' + key);
    assert.ok(v.indexOf('CF') !== -1, lang + ' 翻译应保留 CF');
  });
});

// ---------------------------------------------------------------------------
// 29) 规则卡片各列对齐：名称列自适应、应用标签固定列且宽度一致
// ---------------------------------------------------------------------------
test('29.1 应用标签统一在固定列内并等宽，名称超长省略不挤动标签', function () {
  var root = path.join(__dirname, '..');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  var cssSrc = fs.readFileSync(path.join(root, 'www', 'css', 'style.css'), 'utf8');
  var rStart = appSrc.indexOf('function renderRules()');
  var rEnd = appSrc.indexOf('function syncRuleType()', rStart);
  var render = appSrc.slice(rStart, rEnd);
  assert.ok(/\.rule-head\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+88px/.test(cssSrc), '桌面端表头应为「名称自适应 + 88px 标签列」网格');
  assert.ok(/@media \(max-width: 720px\)[\s\S]*?\.rule-head\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+86px/.test(cssSrc), '移动端标签列应固定 86px');
  assert.ok(/\.rule-list \.rule-tag-input\s*\{[^}]*width:\s*100%\s*!important/.test(cssSrc), '标签输入应撑满固定列（等宽胶囊）');
  assert.ok(/\.rule-list \.rule-name\s*\{[^}]*max-width:\s*100%/.test(cssSrc), '名称应限制在名称列内，不挤动标签列');
  assert.ok(render.indexOf('rule-tag rule-tag-input tone-') !== -1, '标签仍按配色渲染');
  assert.strictEqual(/class="rule-tag rule-tag-input[^"]*"[^>]*style="width:/.test(render), false, '标签不应再使用内容自适应宽度');
  assert.strictEqual(/class="rule-name rule-name-input"[^>]*style="width:/.test(render), true, '名称保留内容自适应宽度（受 max-width 限制）');
});

// ---------------------------------------------------------------------------
// 30) 订阅站点直连规则：网页版自动补当前域名直连，避免客户端开代理更新订阅时 TLS 握手失败
// ---------------------------------------------------------------------------
test('30.1 站点域名直连规则插在局域网后、已覆盖不重复、模板切换保留并进入导出', function () {
  var rules = Core.defaultRules('full');
  var r1 = Core.insertSubHostRule(rules, 'Yml.708808.xyz');
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.added, true);
  assert.strictEqual(r1.index, 2, '应插在 private / private_ip 之后、其它规则之前');
  assert.strictEqual(rules[2].type, 'DOMAIN');
  assert.strictEqual(rules[2].payload, 'yml.708808.xyz', '域名应规范化为小写');
  assert.strictEqual(rules[2].target, 'DIRECT');
  assert.strictEqual(rules[2].name, '订阅站点直连');
  assert.strictEqual(rules[2].tag, '订阅');
  assert.strictEqual(rules[2].auto, true);
  assert.strictEqual(rules[2].builtin, false);
  // 重复调用、已存在 DOMAIN / DOMAIN-SUFFIX / DOMAIN-KEYWORD 覆盖时不重复插入
  var n = rules.length;
  assert.strictEqual(Core.insertSubHostRule(rules, 'yml.708808.xyz').added, false);
  assert.strictEqual(rules.length, n);
  ['DOMAIN', 'DOMAIN-SUFFIX', 'DOMAIN-KEYWORD'].forEach(function (ty) {
    var payload = ty === 'DOMAIN' ? 'yml.708808.xyz' : (ty === 'DOMAIN-SUFFIX' ? '708808.xyz' : '708808');
    var list = [{ type: ty, payload: payload, target: 'DIRECT' }, { type: 'MATCH', payload: '', target: '默认代理' }];
    assert.strictEqual(Core.insertSubHostRule(list, 'yml.708808.xyz').added, false, ty + ' 已覆盖时不应重复');
    assert.strictEqual(list.length, 2);
  });
  // 非法 / 本地地址不插入
  ['', 'localhost', '127.0.0.1', 'bad host', 'http://yml.708808.xyz'].forEach(function (h) {
    var list = Core.defaultRules('lite');
    var before = list.length;
    assert.strictEqual(Core.insertSubHostRule(list, h).ok, false, '非法 host 应拒绝：' + h);
    assert.strictEqual(list.length, before);
  });
  // 无局域网规则时插到最前，且不越过 MATCH
  var onlyMatch = [{ type: 'MATCH', payload: '', target: '默认代理' }];
  var r2 = Core.insertSubHostRule(onlyMatch, 'a.example.com');
  assert.strictEqual(r2.index, 0);
  assert.strictEqual(onlyMatch[0].type, 'DOMAIN');
  assert.strictEqual(onlyMatch[1].type, 'MATCH');
  // 切换模板保留该规则（目标 DIRECT 始终有效）
  var st = Core.emptyState();
  st.rules = Core.defaultRules('full');
  Core.insertSubHostRule(st.rules, 'yml.708808.xyz');
  var tplRes = Core.applyTemplate(st, 'lite');
  assert.strictEqual(tplRes.ok, true);
  var kept = st.rules.filter(function (r) { return r && r.type === 'DOMAIN' && r.payload === 'yml.708808.xyz'; });
  assert.strictEqual(kept.length, 1, '切换模板应保留订阅站点直连规则');
  assert.strictEqual(kept[0].target, 'DIRECT');
  // 导出 YAML：规则在 category-ads 之前、MATCH 之前，目标 DIRECT 有效
  var stExport = Core.emptyState();
  stExport.rules = Core.defaultRules('full');
  Core.insertSubHostRule(stExport.rules, 'yml.708808.xyz');
  var y = Core.generateFullYaml(stExport);
  var idxHost = y.indexOf('- DOMAIN,yml.708808.xyz,DIRECT');
  assert.ok(idxHost !== -1, '导出 YAML 应包含站点直连规则');
  assert.ok(y.indexOf('# 订阅站点直连') !== -1, '导出 YAML 应带规则名称注释');
  assert.ok(idxHost < y.indexOf('- RULE-SET,category-ads'), '站点直连规则应排在广告拦截之前');
  assert.ok(idxHost < y.indexOf('- MATCH,'), '站点直连规则应排在 MATCH 之前');
  // 前端接线：migrateState 自动补规则（仅网页部署域名）、配色与短链提示
  var root = path.join(__dirname, '..');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  var mStart = appSrc.indexOf('function ensureSubHostRule(s)');
  var mEnd = appSrc.indexOf('function migrateState(s)', mStart);
  var ensure = appSrc.slice(mStart, mEnd);
  assert.ok(mStart !== -1 && /Core\.insertSubHostRule\(s\.rules, host\)/.test(ensure), 'ensureSubHostRule 应调用 Core.insertSubHostRule');
  assert.ok(/s\.settings\.subHostRule === host/.test(ensure) && /s\.settings\.subHostRule = host/.test(ensure), '同一站点只自动处理一次，删除后不再加回');
  assert.ok(/location\.hostname/.test(ensure) && /localhost/.test(ensure), '应读取站点域名并排除本地调试地址');
  var migStart = appSrc.indexOf('function migrateState(s)');
  var migEnd = appSrc.indexOf('function save()', migStart);
  var migrate = appSrc.slice(migStart, migEnd);
  assert.ok(/s\.rulesScheme = 'bettbox1'; ensureSubHostRule\(s\); return s;/.test(migrate), '空规则分支应补站点规则');
  assert.ok(/Core\.markBuiltinRules\(s\.rules, s\.settings\.template\);\s*ensureSubHostRule\(s\);/.test(migrate), '常规迁移结束应补站点规则');
  assert.ok(/'订阅': 'teal'/.test(appSrc), '应用标签配色应包含订阅');
  var showStart = appSrc.indexOf('function showSubModal(url, mode)');
  var showEnd = appSrc.indexOf('// ================================================================== 更新', showStart);
  var show = appSrc.slice(showStart, showEnd);
  assert.ok(show.indexOf("t('导入失败（TLS / 握手错误）时：先关闭客户端代理 / VPN 再导入，或用浏览器打开链接下载配置后从本地导入。')") !== -1, '短链弹窗应提示开代理导入失败时的处理方式');
  // 六种语言翻译
  var vm = require('vm');
  var ctx = { window: {}, localStorage: { getItem: function () { return null; }, setItem: function () {} }, document: { documentElement: {} }, NodeFilter: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'www', 'js', 'i18n.js'), 'utf8'), ctx);
  var tipKey = '导入失败（TLS / 握手错误）时：先关闭客户端代理 / VPN 再导入，或用浏览器打开链接下载配置后从本地导入。';
  ['zh-TW', 'en', 'ru', 'fa', 'ja', 'ko'].forEach(function (lang) {
    ctx.window.i18nSetLang(lang);
    assert.notStrictEqual(ctx.window.t(tipKey), tipKey, lang + ' 缺少短链导入提示翻译');
  });
});
// ---------------------------------------------------------------------------
// 31) 应用图标：小猫 + 左耳蝴蝶结 + Y 铃铛的矢量设计（ICO/PNG/SVG/maskable 同源一致）
// ---------------------------------------------------------------------------
test('31.1 小猫应用图标：矢量 SVG、ICO/PNG 一致、maskable 不透明且窗口与打包配置生效', function () {
  var root = path.join(__dirname, '..');
  var ico = fs.readFileSync(path.join(root, 'build', 'icon.ico'));
  var png = fs.readFileSync(path.join(root, 'www', 'icon.png'));
  var big = fs.readFileSync(path.join(root, 'build', 'icon.png'));
  var svg = fs.readFileSync(path.join(root, 'www', 'icon.svg'), 'utf8');
  var mainSrc = fs.readFileSync(path.join(root, 'electron', 'main.js'), 'utf8');
  var pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  // ICO 目录：含 16/32/48/256 四种尺寸，256 条目为 PNG 且与 www/icon.png 完全一致
  assert.strictEqual(ico.readUInt16LE(0), 0, 'ICO reserved');
  assert.strictEqual(ico.readUInt16LE(2), 1, 'ICO type');
  var count = ico.readUInt16LE(4);
  assert.ok(count >= 4, 'ICO 应包含多种尺寸');
  var sizes = {}, png256 = null;
  for (var i = 0; i < count; i++) {
    var off = 6 + i * 16;
    var w = ico[off] || 256, h = ico[off + 1] || 256;
    var sz = ico.readUInt32LE(off + 8), pos = ico.readUInt32LE(off + 12);
    sizes[w + 'x' + h] = true;
    if (w === 256) {
      var blob = ico.slice(pos, pos + sz);
      assert.ok(blob.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), '256 条目应为 PNG 压缩');
      png256 = blob;
    }
  }
  ['16x16', '32x32', '48x48', '256x256'].forEach(function (k) { assert.ok(sizes[k], 'ICO 缺少尺寸 ' + k); });
  assert.ok(png256 && png256.equals(png), 'ICO 的 256 图标应与 www/icon.png 字节一致');
  // PNG 尺寸：www/icon.png 256x256，build/icon.png 1024x1024
  assert.strictEqual(png.readUInt32BE(16), 256, 'www/icon.png 宽度');
  assert.strictEqual(png.readUInt32BE(20), 256, 'www/icon.png 高度');
  assert.strictEqual(png[25], 6, 'www/icon.png 应为 RGBA');
  assert.strictEqual(big.readUInt32BE(16), 1024, 'build/icon.png 宽度');
  assert.strictEqual(big.readUInt32BE(20), 1024, 'build/icon.png 高度');
  // www/icon.svg：纯矢量设计（白猫剪影 + 左耳粉色蝴蝶结 + 粉底白 Y 铃铛），无内嵌位图与旧 Y 占位
  assert.strictEqual(svg.indexOf('<image'), -1, 'icon.svg 应为纯矢量，不内嵌位图');
  assert.strictEqual(svg.indexOf('data:image'), -1, 'icon.svg 不应包含 data:image');
  assert.strictEqual(svg.indexOf('>Y<'), -1, '不再使用蓝底 Y 占位图');
  ['#6F9BFF', '#A68BFF', '#FF8FB8', '#F2609E', '#FFFFFF'].forEach(function (c) {
    assert.ok(svg.indexOf(c) !== -1, '缺少配色 ' + c);
  });
  assert.ok(svg.indexOf('fill="url(#bg)"') !== -1 && svg.indexOf('rx="228"') !== -1, '应为圆角渐变背景');
  assert.ok(svg.indexOf('M512 812') !== -1, '应含猫头 + 耳朵的一体剪影');
  assert.ok(svg.indexOf('M485 783L512 814L539 783M512 814V837') !== -1, '铃铛内应有 Y（YML）标识');
  assert.ok(svg.indexOf('rotate(-18)') !== -1 && svg.indexOf('fill="#FF8FB8"') !== -1, '左耳应有粉色蝴蝶结');
  // maskable 版本：满版渐变背景（无圆角透明角），512 PNG 不透明 RGB
  var msvg = fs.readFileSync(path.join(root, 'www', 'icon-maskable.svg'), 'utf8');
  assert.ok(msvg.indexOf('<rect x="0" y="0" width="1024" height="1024" fill="url(#bg)"/>') !== -1, 'maskable SVG 应为满版背景');
  var mpng = fs.readFileSync(path.join(root, 'www', 'icon-maskable.png'));
  assert.strictEqual(mpng.readUInt32BE(16), 512, 'icon-maskable.png 宽度');
  assert.strictEqual(mpng.readUInt32BE(20), 512, 'icon-maskable.png 高度');
  assert.strictEqual(mpng[25], 2, 'icon-maskable.png 应为不透明 RGB');
  var manifest = JSON.parse(fs.readFileSync(path.join(root, 'www', 'manifest.webmanifest'), 'utf8'));
  assert.ok(manifest.icons.some(function (i) { return i.purpose === 'maskable' && i.src === 'icon-maskable.png' && i.sizes === '512x512'; }), 'PWA maskable 图标应指向 512 不透明 PNG');
  assert.ok(manifest.icons.some(function (i) { return i.purpose === 'any' && i.src === 'icon.svg'; }), 'PWA 普通图标应指向矢量 icon.svg');
  // 窗口图标与打包图标路径
  var wStart = mainSrc.indexOf('const winOpts = {');
  var wEnd = mainSrc.indexOf('};', wStart);
  var winOpts = mainSrc.slice(wStart, wEnd);
  assert.ok(winOpts.indexOf("icon: path.join(__dirname, '..', 'www', 'icon.png')") !== -1, 'BrowserWindow 应设置 icon（开发/非 Windows 与正式版一致）');
  assert.strictEqual(pkg.build.win.icon, 'build/icon.ico', 'Windows 打包应使用多尺寸 ico');
  assert.strictEqual(pkg.build.mac.icon, 'build/icon.png', 'macOS 打包应使用 1024 png');
  var html = fs.readFileSync(path.join(root, 'www', 'index.html'), 'utf8');
  assert.ok(html.indexOf('<link rel="icon" href="icon.svg" type="image/svg+xml">') !== -1, '网页 favicon 应指向统一图标');
});


// ---------------------------------------------------------------------------
// 综合：生成的配置能用本机 mihomo -t 校验
// ---------------------------------------------------------------------------
function buildState() {
  var st = Core.emptyState();
  st.settings = { intranetDomains: ['+.hb.com', '*.corp.example.com'], tunEnable: true, tunAutoRoute: true, tunStrictRoute: true };
  Core.addGroup(st, '我的组');
  Core.addSubscription(st, '我的订阅', 'https://sub.example.com/sub');
  var list = [
    baseNode('trojan', { password: '123456', servername: 't.example.com', clientFingerprint: 'chrome', alpn: ['h2', 'http/1.1'], transportHost: 'cdn.example.com' }, { groupName: '我的组', location: '日本' }),
    baseNode('hysteria2', { password: 'p', servername: 'h.example.com', obfs: 'salamander', obfsPassword: 'op' }, { location: '香港' }),
    baseNode('tuic', { uuid: 'u', password: 'p', servername: 'tu.example.com', congestionController: 'bbr', udpRelayMode: 'native', alpn: ['h3'] }, { location: '美国' }),
    baseNode('anytls', { password: 'p', servername: 'a.example.com', clientFingerprint: 'firefox' }, { location: '新加坡' }),
    baseNode('vless', { uuid: 'u', servername: 'v.example.com', tls: true, network: 'grpc', transportServiceName: 'svc', clientFingerprint: 'chrome' }, { location: '台湾' }),
    baseNode('vless', { uuid: 'u', servername: 'x.example.com', tls: true, network: 'xhttp', transportPath: '/x', transportHost: 'h.example.com', transportMode: 'packet-up' }, { location: '日本' }),
    baseNode('vmess', { uuid: 'u', cipher: 'aes-128-gcm', servername: 'm.example.com', tls: true, network: 'ws', transportPath: '/ws', transportHost: 'ws.example.com' }, { location: '美国' }),
    baseNode('ss', { method: 'aes-128-gcm', password: 'p' }, { location: '日本' })
  ];
  list.forEach(function (n) { var r = Core.addNode(st, n); assert.strictEqual(r.ok, true, r.error); });
  return st;
}
test('综合.1 生成 YAML 含新分组/订阅且无重复策略组', function () {
  var st = buildState();
  var y = Core.generateFullYaml(st);
  assert.ok(y.indexOf('name: 我的组') !== -1 || y.indexOf('name: 我的组,') !== -1);
  assert.ok(y.indexOf('"我的订阅":') !== -1);
  assert.ok(y.indexOf('"我的组"') !== -1 || y.indexOf('我的组') !== -1);
  assert.ok(y.indexOf('sni: t.example.com') !== -1);
  assert.ok(y.indexOf('sni: h.example.com') !== -1);
  assert.ok(y.indexOf('sni: tu.example.com') !== -1);
  assert.ok(y.indexOf('sni: a.example.com') !== -1);
  assert.ok(y.indexOf('servername: v.example.com') !== -1);
  assert.ok(y.indexOf('grpc-service-name: svc') !== -1);
  assert.ok(y.indexOf('mode: packet-up') !== -1);
});

(function mihomoCheck() {
  var bin = process.env.MIHOMO_BIN || 'E:\\Program Files\\Clash Verge\\verge-mihomo.exe';
  if (!fs.existsSync(bin)) { console.log('SKIP  综合.2 未找到 mihomo 内核，跳过 -t 校验'); return; }
  // 复用本机已有 GeoIP 数据，避免 -t 校验时临时目录联网下载 MMDB 造成环境性失败
  function makeTestDir() {
    var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'node-yml-test-'));
    var appDir = path.join(process.env.APPDATA || '', 'io.github.clash-verge-rev.clash-verge-rev');
    [process.env.MIHOMO_GEO_DIR, appDir].forEach(function (base) {
      if (!base) return;
      ['Country.mmdb', 'geoip.metadb', 'geoip.dat', 'GeoSite.dat'].forEach(function (name) {
        var src = path.join(base, name);
        if (fs.existsSync(src)) { try { fs.copyFileSync(src, path.join(dir, name)); } catch (e) {} }
      });
    });
    return dir;
  }
  test('综合.2 生成 YAML 通过 mihomo -t 校验', function () {
    var dir = makeTestDir();
    var cfg = path.join(dir, 'config.yaml');
    fs.writeFileSync(cfg, Core.generateFullYaml(buildState()), 'utf8');
    var r = cp.spawnSync(bin, ['-t', '-d', dir, '-f', cfg], { encoding: 'utf8' });
    var out = ((r.stdout || '') + (r.stderr || '')).trim();
    assert.strictEqual(r.status, 0, 'mihomo -t 失败:\n' + out);
    assert.ok(/test is successful/i.test(out), '输出异常:\n' + out);
  });
  test('综合.3 关闭 TUN + 关闭 hosts + 经典方案 + 内网域名的配置也通过 mihomo -t', function () {
    var st = buildState();
    st.settings = { tunEnable: false, hostsOptimize: false, dnsScheme: 'classic', intranetDomains: ['+.hb.com', '*.corp.example.com'] };
    var dir = makeTestDir();
    var cfg = path.join(dir, 'config.yaml');
    fs.writeFileSync(cfg, Core.generateFullYaml(st), 'utf8');
    var r = cp.spawnSync(bin, ['-t', '-d', dir, '-f', cfg], { encoding: 'utf8' });
    var out = ((r.stdout || '') + (r.stderr || '')).trim();
    assert.strictEqual(r.status, 0, 'mihomo -t 失败:\n' + out);
    assert.ok(/test is successful/i.test(out), '输出异常:\n' + out);
  });
  test('综合.4 精简版 / 标准版模板生成的配置也通过 mihomo -t', function () {
    ['lite', 'standard'].forEach(function (tpl) {
      var st = buildState();
      var res = Core.applyTemplate(st, tpl);
      assert.strictEqual(res.ok, true, res.error);
      var dir = makeTestDir();
      var cfg = path.join(dir, 'config.yaml');
      fs.writeFileSync(cfg, Core.generateFullYaml(st), 'utf8');
      var r = cp.spawnSync(bin, ['-t', '-d', dir, '-f', cfg], { encoding: 'utf8' });
      var out = ((r.stdout || '') + (r.stderr || '')).trim();
      assert.strictEqual(r.status, 0, tpl + ' mihomo -t 失败:\n' + out);
      assert.ok(/test is successful/i.test(out), tpl + ' 输出异常:\n' + out);
    });
  });
})();

// ---------------------------------------------------------------------------
// 32) 订阅余量透传（subscription-userinfo）：聚合后重新分发的订阅也要显示流量/到期
// ---------------------------------------------------------------------------
test('32.1 core：余量头解析 / 规范化 / 多源合并', function () {
  assert.deepStrictEqual(Core.parseUserinfo('upload=100; download=200; total=1024; expire=1798502400'),
    { upload: 100, download: 200, total: 1024, expire: 1798502400 });
  assert.deepStrictEqual(Core.parseUserinfo('total=1024; reset_day=1; plan=VIP; evil=<script>'), { total: 1024 });
  assert.strictEqual(Core.parseUserinfo('anything but numbers'), null);
  assert.strictEqual(Core.parseUserinfo(''), null);
  assert.strictEqual(Core.normalizeUserinfo('DOWNLOAD = 7 ; expire=1798502400 ; upload=3'),
    'upload=3; download=7; expire=1798502400');
  assert.strictEqual(Core.formatUserinfo({ expire: 1, total: 10, upload: 2 }), 'upload=2; total=10; expire=1');
  var merged = Core.mergeUserinfo([
    'upload=100; download=200; total=1024; expire=1798502400',
    'upload=50; download=25; total=2048; expire=1790000000',
    null, 'garbage'
  ]);
  assert.deepStrictEqual(merged, { upload: 150, download: 225, total: 3072, expire: 1790000000 });
  assert.strictEqual(Core.mergeUserinfo([]), null);
  assert.strictEqual(Core.USERINFO_KEYS.join(','), 'upload,download,total,expire');
});
test('32.2 Worker：长链/短链回写余量头、非法参数过滤、fetch-sub 采集上游余量', function () {
  var root = path.join(__dirname, '..');
  var workerUrl = require('url').pathToFileURL(path.join(root, 'worker', 'index.mjs')).href;
  var script = [
    'import worker, { SubStore } from ' + JSON.stringify(workerUrl) + ';',
    'function b64url(bytes){let bin="";for(let i=0;i<bytes.length;i++)bin+=String.fromCharCode(bytes[i]);return btoa(bin).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/,"");}',
    'async function gz(text){const cs=new CompressionStream("gzip");const w=cs.writable.getWriter();w.write(new TextEncoder().encode(text));w.close();return new Uint8Array(await new Response(cs.readable).arrayBuffer());}',
    'class MemStorage{constructor(){this.m=new Map();}async put(k,v){this.m.set(k,v);}async get(k){return this.m.get(k);}async deleteAll(){this.m.clear();}}',
    'function makeEnv(){const map=new Map();return {_map:map,SUB_DO:{idFromName:(n)=>n,get:(id)=>{if(!map.has(id)){const st=new MemStorage();const inst=new SubStore({storage:st},{});map.set(id,inst);inst._storage=st;}const inst=map.get(id);return {fetch:(req)=>inst.fetch(req)};}}}};',
    'const yaml="proxies: []\\n";',
    'const p="p"+b64url(new TextEncoder().encode(yaml));',
    'const U="upload=100; download=200; total=1024; expire=1798502400";',
    'let r=await worker.fetch(new Request("https://x.test/api/sub?c="+p+"&u="+encodeURIComponent(U)));',
    'if(r.headers.get("subscription-userinfo")!==U) throw new Error("long link should echo userinfo, got "+r.headers.get("subscription-userinfo"));',
    'r=await worker.fetch(new Request("https://x.test/api/sub?c="+p));',
    'if(r.headers.get("subscription-userinfo")) throw new Error("no u param should not add userinfo header");',
    'r=await worker.fetch(new Request("https://x.test/api/sub?c="+p+"&u="+encodeURIComponent("total=999; bad=1; evil=foo; expire=1\\r\\nX-Injected: 1")));',
    'if(r.headers.get("subscription-userinfo")!=="total=999") throw new Error("should drop injected/unknown fields, got "+r.headers.get("subscription-userinfo"));',
    'r=await worker.fetch(new Request("https://x.test/api/sub?c="+p+"&u="+encodeURIComponent("upload=1; expire=1798502400; bad=2")));',
    'if(r.headers.get("subscription-userinfo")!=="upload=1; expire=1798502400") throw new Error("should keep valid fields in fixed order, got "+r.headers.get("subscription-userinfo"));',
    'const env=makeEnv();',
    'const keyBytes=crypto.getRandomValues(new Uint8Array(32));',
    'const iv=crypto.getRandomValues(new Uint8Array(12));',
    'const ck=await crypto.subtle.importKey("raw",keyBytes,{name:"AES-GCM"},false,["encrypt"]);',
    'const ct=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv},ck,await gz(yaml)));',
    'const all=new Uint8Array(12+ct.length);all.set(iv,0);all.set(ct,12);',
    'const payload="e"+b64url(all);',
    'const pr=await worker.fetch(new Request("https://x.test/api/sub?u="+encodeURIComponent(U),{method:"POST",headers:{Origin:"https://x.test"},body:payload}),env);',
    'if(pr.status!==201) throw new Error("short create failed "+pr.status);',
    'const pj=await pr.json(); const kn=b64url(keyBytes);',
    'const rec=JSON.parse(await env._map.get("sub:"+pj.id)._storage.get("record"));',
    'if(rec.u!==U) throw new Error("short record should store userinfo, got "+rec.u);',
    'const sr=await worker.fetch(new Request("https://x.test/s/"+pj.id+"?k="+kn),env);',
    'if(sr.status!==200||sr.headers.get("subscription-userinfo")!==U) throw new Error("short link should echo userinfo");',
    'const hr=await worker.fetch(new Request("https://x.test/s/"+pj.id+"?k="+kn,{method:"HEAD"}),env);',
    'if(hr.headers.get("subscription-userinfo")!==U) throw new Error("short HEAD should echo userinfo");',
    'const pr2=await worker.fetch(new Request("https://x.test/api/sub",{method:"POST",body:payload}),env);',
    'const pj2=await pr2.json();',
    'const sr2=await worker.fetch(new Request("https://x.test/s/"+pj2.id+"?k="+kn),env);',
    'if(sr2.headers.get("subscription-userinfo")) throw new Error("short link without u should not echo userinfo");',
    'const H={"X-Requested-With":"node-yml-config-tool"};',
    'const base="https://site.test/api/fetch-sub?url="+encodeURIComponent("https://sub.example.com/a");',
    'globalThis.fetch=async()=>new Response("vless://ok",{status:200,headers:{"subscription-userinfo":"upload=1; download=2; total=3; expire=4; reset_day=5"}});',
    'r=await worker.fetch(new Request(base,{headers:H}));',
    'if(r.headers.get("X-Sub-Userinfo")!=="upload=1; download=2; total=3; expire=4") throw new Error("fetch-sub should forward upstream userinfo, got "+r.headers.get("X-Sub-Userinfo"));',
    'globalThis.fetch=async()=>new Response("vless://ok",{status:200});',
    'r=await worker.fetch(new Request(base,{headers:H}));',
    'if(r.headers.get("X-Sub-Userinfo")) throw new Error("fetch-sub without upstream userinfo should not add header");',
    'console.log("USERINFO_OK");'
  ].join('\n');
  var out = cp.execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.ok(out.indexOf('USERINFO_OK') !== -1, 'Worker 余量测试输出异常: ' + out);
});
test('32.3 三端：余量采集、链接参数、界面提示与多语言词条齐全', function () {
  var root = path.join(__dirname, '..');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  var worker = fs.readFileSync(path.join(root, 'worker', 'index.mjs'), 'utf8');
  var main = fs.readFileSync(path.join(root, 'electron', 'main.js'), 'utf8');
  var html = fs.readFileSync(path.join(root, 'www', 'index.html'), 'utf8');
  var i18n = fs.readFileSync(path.join(root, 'www', 'js', 'i18n.js'), 'utf8');
  assert.ok(appSrc.indexOf('function recordSubUserinfo') !== -1, '拉取订阅后应记录余量');
  assert.ok(appSrc.indexOf("r.headers.get('X-Sub-Userinfo')") !== -1, '网页版应读 Worker 带回的余量头');
  assert.ok(appSrc.indexOf('function subscriptionQuota') !== -1 && appSrc.indexOf('Core.mergeUserinfo(items)') !== -1, '应合并多源余量');
  assert.ok(appSrc.indexOf("'u=' + encodeURIComponent(s)") !== -1, '生成链接应带余量参数');
  assert.ok(appSrc.indexOf("'/api/sub?c=g'") !== -1 && appSrc.indexOf("(q ? '&' + q : '')") !== -1, '长链应拼余量参数');
  assert.ok(appSrc.indexOf("if (q) params.push(q)") !== -1, '短链 POST 应拼余量快照参数');
  assert.ok(appSrc.indexOf("params.push('f=' + encodeURIComponent(f))") !== -1, '短链 POST 应带加密余量来源');
  assert.ok(appSrc.indexOf('quick-sub-quota') !== -1 && html.indexOf('id="quick-sub-quota"') !== -1, '弹窗应有余量提示');
  assert.ok(appSrc.indexOf("typeof r === 'object'") !== -1, '桌面端应兼容返回对象');
  assert.ok(main.indexOf("userinfo: res.headers.get('subscription-userinfo')") !== -1, 'Electron 应回传订阅余量头');
  assert.ok(worker.indexOf("h['Subscription-Userinfo'] = u") !== -1, 'Worker 应回写标准余量头');
  var q = /var QUICK_I18N = (\{.*\});/.exec(i18n);
  assert.ok(q, 'QUICK_I18N 词典应存在');
  var dict = JSON.parse(q[1]);
  ['zh-TW', 'en', 'ru', 'fa', 'ja', 'ko'].forEach(function (lang) {
    assert.ok(dict[lang]['到期 {0}'] && dict[lang]['余量：{0}'], lang + ' 缺少余量词条');
    assert.ok(dict[lang]['订阅余量：{0}（客户端更新订阅时实时读取源订阅用量，无需重新生成链接）'], lang + ' 缺少弹窗提示词条');
    assert.ok(dict[lang]['暂未读到源订阅用量统计（subscription-userinfo）：客户端更新订阅时会自动重试；仅粘贴内容或本地文件导入时无法提供。'], lang + ' 缺少无余量提示词条');
  });
});

// ---------------------------------------------------------------------------
// 33) 订阅用量动态读取：节点本地化 / 非 Clash 格式订阅后仍要能读到用量统计
// ---------------------------------------------------------------------------
test('33.1 Worker /api/sub-quota：只取余量头、UA 重试、内网拦截与同源校验', function () {
  var root = path.join(__dirname, '..');
  var workerUrl = require('url').pathToFileURL(path.join(root, 'worker', 'index.mjs')).href;
  var script = [
    'import worker from ' + JSON.stringify(workerUrl) + ';',
    'const calls = [];',
    'globalThis.fetch = async (u, o) => {',
    '  const ua = (o && o.headers && o.headers["User-Agent"]) || "";',
    '  calls.push(ua);',
    '  if (ua === "Clash/1.18.0" || ua === "clash-verge/2.0") return new Response("body", { status: 200 });',
    '  return new Response("body", { status: 200, headers: { "subscription-userinfo": "upload=1; download=2; total=100; expire=1798502400; reset_day=1" } });',
    '};',
    'const H = { "X-Requested-With": "node-yml-config-tool" };',
    'const base = "https://site.test/api/sub-quota?url=";',
    'let r = await worker.fetch(new Request(base + encodeURIComponent("https://sub.example.com/a")));',
    'if (r.status !== 403) throw new Error("missing header should 403, got " + r.status);',
    'r = await worker.fetch(new Request(base + encodeURIComponent("https://sub.example.com/a"), { headers: Object.assign({ Origin: "https://evil.test" }, H) }));',
    'if (r.status !== 403) throw new Error("cross origin should 403, got " + r.status);',
    'r = await worker.fetch(new Request(base + encodeURIComponent("https://sub.example.com/a"), { method: "POST", headers: H }));',
    'if (r.status !== 405) throw new Error("POST should 405");',
    'r = await worker.fetch(new Request(base + encodeURIComponent("http://127.0.0.1/sub"), { headers: H }));',
    'if ((await r.json()).userinfo !== "") throw new Error("private host must be rejected");',
    'calls.length = 0; r = await worker.fetch(new Request(base + encodeURIComponent("https://sub.example.com/a"), { headers: H }));',
    'const j = await r.json();',
    'if (j.userinfo !== "upload=1; download=2; total=100; expire=1798502400") throw new Error("wrong userinfo " + JSON.stringify(j));',
    'if (calls.length < 3) throw new Error("should retry UAs until quota header appears: " + JSON.stringify(calls));',
    'console.log("QUOTA_PROBE_OK");'
  ].join('\n');
  var out = cp.execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.ok(out.indexOf('QUOTA_PROBE_OK') !== -1, 'Worker 余量探测测试失败: ' + out);
});
test('33.2 短链动态余量：加密来源列表实时合并上游用量，失败回退快照', function () {
  var root = path.join(__dirname, '..');
  var workerUrl = require('url').pathToFileURL(path.join(root, 'worker', 'index.mjs')).href;
  var script = [
    'import worker, { SubStore } from ' + JSON.stringify(workerUrl) + ';',
    'function b64url(bytes){let bin="";for(let i=0;i<bytes.length;i++)bin+=String.fromCharCode(bytes[i]);return btoa(bin).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/,"");}',
    'async function gz(text){const cs=new CompressionStream("gzip");const w=cs.writable.getWriter();w.write(new TextEncoder().encode(text));w.close();return new Uint8Array(await new Response(cs.readable).arrayBuffer());}',
    'class MemStorage{constructor(){this.m=new Map();}async put(k,v){this.m.set(k,v);}async get(k){return this.m.get(k);}async deleteAll(){this.m.clear();}}',
    'function makeEnv(){const map=new Map();return {_map:map,SUB_DO:{idFromName:(n)=>n,get:(id)=>{if(!map.has(id)){const st=new MemStorage();const inst=new SubStore({storage:st},{});map.set(id,inst);inst._storage=st;}const inst=map.get(id);return {fetch:(req)=>inst.fetch(req)};}}}};',
    'let upstreamAlive = true;',
    'globalThis.fetch = async (u) => {',
    '  const s = String(u);',
    '  if (!upstreamAlive) throw new Error("upstream down");',
    '  if (s.indexOf("sub1") !== -1) return new Response("", { status: 200, headers: { "subscription-userinfo": "upload=10; download=20; total=1000; expire=1798502400" } });',
    '  return new Response("", { status: 200, headers: { "subscription-userinfo": "upload=1; download=2; total=2000; expire=1790000000" } });',
    '};',
    'const yaml = "proxies: []\\n";',
    'const env = makeEnv();',
    'const keyBytes = crypto.getRandomValues(new Uint8Array(32));',
    'const kn = b64url(keyBytes);',
    'const ck = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["encrypt"]);',
    'const iv = crypto.getRandomValues(new Uint8Array(12));',
    'const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, ck, await gz(yaml)));',
    'const all = new Uint8Array(12 + ct.length); all.set(iv, 0); all.set(ct, 12);',
    'const payload = "e" + b64url(all);',
    'async function mkF(urls) {',
    '  const fiv = crypto.getRandomValues(new Uint8Array(12));',
    '  const fct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: fiv }, ck, await gz(JSON.stringify(urls))));',
    '  const fa = new Uint8Array(12 + fct.length); fa.set(fiv, 0); fa.set(fct, 12);',
    '  return "e" + b64url(fa);',
    '}',
    'const f = await mkF(["https://sub1.example.com/a", "https://sub2.example.com/b"]);',
    'const u = encodeURIComponent("upload=999; total=1");',
    'const pr = await worker.fetch(new Request("https://x.test/api/sub?u=" + u + "&f=" + encodeURIComponent(f), { method: "POST", body: payload }), env);',
    'if (pr.status !== 201) throw new Error("create failed " + pr.status);',
    'const pj = await pr.json();',
    'const rec = JSON.parse(await env._map.get("sub:" + pj.id)._storage.get("record"));',
    'if (rec.f !== f || rec.f.indexOf("sub1") !== -1) throw new Error("quota sources must be stored as ciphertext");',
    'let r = await worker.fetch(new Request("https://x.test/s/" + pj.id + "?k=" + kn), env);',
    'if (r.headers.get("subscription-userinfo") !== "upload=11; download=22; total=3000; expire=1790000000") throw new Error("dynamic merge failed: " + r.headers.get("subscription-userinfo"));',
    'upstreamAlive = false;',
    'r = await worker.fetch(new Request("https://x.test/s/" + pj.id + "?k=" + kn), env);',
    'if (r.headers.get("subscription-userinfo") !== "upload=999; total=1") throw new Error("should fall back to snapshot: " + r.headers.get("subscription-userinfo"));',
    'upstreamAlive = true;',
    'const f2 = await mkF(["http://127.0.0.1/private", "https://sub1.example.com/a"]);',
    'const pr2 = await worker.fetch(new Request("https://x.test/api/sub?f=" + encodeURIComponent(f2), { method: "POST", body: payload }), env);',
    'const pj2 = await pr2.json();',
    'r = await worker.fetch(new Request("https://x.test/s/" + pj2.id + "?k=" + kn), env);',
    'if (r.headers.get("subscription-userinfo") !== "upload=10; download=20; total=1000; expire=1798502400") throw new Error("private source should be skipped: " + r.headers.get("subscription-userinfo"));',
    'const bad = await worker.fetch(new Request("https://x.test/api/sub?f=not-encrypted", { method: "POST", body: payload }), env);',
    'if (bad.status !== 400) throw new Error("invalid f should 400");',
    'console.log("DYNAMIC_QUOTA_OK");'
  ].join('\n');
  var out = cp.execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.ok(out.indexOf('DYNAMIC_QUOTA_OK') !== -1, 'Worker 动态余量测试失败: ' + out);
});
test('33.3 页面接线：自动生成/刷新余量、加密来源列表、六语文案与文档', function () {
  var root = path.join(__dirname, '..');
  var appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  var worker = fs.readFileSync(path.join(root, 'worker', 'index.mjs'), 'utf8');
  var i18n = fs.readFileSync(path.join(root, 'www', 'js', 'i18n.js'), 'utf8');
  var changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  assert.ok(appSrc.indexOf("'/api/sub-quota?url=' + encodeURIComponent(url)") !== -1, '网页版应轻量探测用量');
  assert.ok(appSrc.indexOf('function refreshQuotas') !== -1 && appSrc.indexOf('refreshQuotas(null, true)') !== -1, '生成链接前应刷新用量');
  assert.ok(appSrc.indexOf('setTimeout(function () { refreshQuotas(null, false); }, 1500)') !== -1, '页面加载后应后台刷新用量');
  assert.ok(appSrc.indexOf('function encryptQuotaSources') !== -1, '应加密余量来源列表');
  assert.ok(appSrc.indexOf('function quotaSourceUrls') !== -1, '应收集当前源订阅地址');
  assert.ok(worker.indexOf("'/api/sub-quota'") !== -1 && worker.indexOf('async function dynamicQuota') !== -1, 'Worker 应有动态余量路由与合并');
  assert.ok(worker.indexOf('mergeUserinfoTexts(results)') !== -1 && worker.indexOf('QUOTA_MAX_SOURCES = 6') !== -1, '动态余量应有来源上限与合并');
  var q = /var QUICK_I18N = (\{.*\});/.exec(i18n);
  assert.ok(q, 'QUICK_I18N 词典应存在');
  var dict = JSON.parse(q[1]);
  ['zh-TW', 'en', 'ru', 'fa', 'ja', 'ko'].forEach(function (lang) {
    assert.ok(dict[lang]['订阅余量：{0}（客户端更新订阅时实时读取源订阅用量，无需重新生成链接）'], lang + ' 缺少动态余量提示');
    assert.ok(dict[lang]['暂未读到源订阅用量统计（subscription-userinfo）：客户端更新订阅时会自动重试；仅粘贴内容或本地文件导入时无法提供。'], lang + ' 缺少重试提示');
  });
  assert.ok(changelog.indexOf('订阅用量动态读取') !== -1, 'CHANGELOG 应记录该修复');
});

console.log('\n共 ' + (passed + failed) + ' 项，通过 ' + passed + '，失败 ' + failed);
process.exit(failed ? 1 : 0);
