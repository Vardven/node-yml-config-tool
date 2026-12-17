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
test('6.3 classic 方案：填了内网域名才输出 nameserver-policy/fake-ip-filter 例外', function () {
  var st = Core.emptyState();
  st.settings = { dnsScheme: 'classic', intranetDomains: ['+.hb.com'] };
  var y = Core.generateFullYaml(st);
  mustInclude(y, '  fake-ip-filter: ["+.hb.com"]\n  nameserver-policy:\n    "+.hb.com": system\n  nameserver:\n');
  var y0 = Core.generateFullYaml({ nodes: [], groups: [], subscriptions: [], rules: [], settings: { dnsScheme: 'classic' } });
  assert.ok(y0.indexOf('nameserver-policy') === -1 && y0.indexOf('fake-ip-filter') === -1, '未填内网域名时 classic 不应多出 DNS 段');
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
})();

console.log('\n共 ' + (passed + failed) + ' 项，通过 ' + passed + '，失败 ' + failed);
process.exit(failed ? 1 : 0);
