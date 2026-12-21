/* app.js — 统一界面层（网页 / 桌面 / 移动共用一套渲染与事件逻辑）
 * 结构：单一应用壳（左侧预览 + 右侧工作区；手机端底部导航切换页面）
 * 数据格式与 core.js 的读写协议不变，旧 localStorage 数据自动迁移。
 */
(function () {
  'use strict';
  var Core = window.NodeYmlCore;
  var KEY = 'node-yml-config-tool-state-v1';
  var TEMPLATES_KEY = 'node-yml-config-tool-templates-v1';
  var UI_KEY = 'node-yml-config-tool-ui-v2';
  var THEME_KEY = 'clash-yml-theme';
  var APP_VERSION = '1.1.2';

  var loadIssue = null;
  var state = load();
  var editingNodeId = null;
  var selectedNodeIds = {};
  var openPolicy = {};
  var openGroups = {};
  var previewFilter = 'all';
  var previewView = 'visual';
  var routingView = 'groups';
  var activeTab = 'generate';
  var quickParsed = {};
  var subNodesCache = {};  // url → { cands, errs }：本次会话检测到的订阅节点（节点管理只读展示）
  var openSubNodes = {};   // url → bool：节点管理里订阅节点清单是否展开
  var dragInfo = null;
  var sourceDebounce = null;
  var subCandidates = [];
  var subPending = null;   // 最近一次解析/检测的订阅结果（URL 检测只展示摘要，不铺开候选行）
  var subDetectSeq = 0;
  var toastTimer = null;
  var refreshScheduled = false;

  // ------------------------------------------------------------------ 文案
  function t(s, a0, a1, a2, a3) {
    if (typeof window.t === 'function') return window.t(s, a0, a1, a2, a3);
    var out = s;
    if (a0 !== undefined) out = out.split('{0}').join(String(a0));
    if (a1 !== undefined) out = out.split('{1}').join(String(a1));
    if (a2 !== undefined) out = out.split('{2}').join(String(a2));
    if (a3 !== undefined) out = out.split('{3}').join(String(a3));
    return out;
  }
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function applyI18n(root) { if (window.i18nApply) window.i18nApply(root || document.body); }

  // ------------------------------------------------------------------ 存储读取与迁移
  function load() {
    // 损坏数据由 Core 另存备份并返回 issue，绝不静默覆盖原数据
    var res = Core.loadStateFromStorage(localStorage, KEY);
    if (res.issue) { loadIssue = res.issue; return res.state; }
    return migrateState(res.state);
  }
  // 网页版：自动补一条当前站点域名的 DNS 直连规则（每个站点只自动处理一次，用户删除后不再加回），
  // 防止手机上开着代理（尤其 Bettbox 把订阅拉取交给本机内核）更新订阅时被拦截或走失效节点。
  function ensureSubHostRule(s) {
    if (typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return;
    var host = String(location.hostname || '').toLowerCase();
    if (!host || host === 'localhost' || host === '127.0.0.1' || host === '[::1]' ||
      /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /\.local$/.test(host) || !s.settings) return;
    if (s.settings.subHostRule === host) return;
    s.settings.subHostRule = host;
    Core.insertSubHostRule(s.rules, host);
  }
  function migrateState(s) {
    var hadTemplate = !!(s.settings && s.settings.template);
    var freshEmpty = !s.settings || (Object.keys(s.settings).length === 0 && !(s.nodes || []).length && !(s.groups || []).length && !(s.subscriptions || []).length);
    (s.nodes || []).forEach(function (n) { if (n && n.details) Core.normalizeDetails(n.details); });
    // 旧版内置「默认」分组改为内置策略组「全部节点」
    s.groups = (s.groups || []).filter(function (g) { return g !== '默认' && g !== Core.ALL_GROUP; });
    s.nodes.forEach(function (n) { if (n.groupName === '默认') n.groupName = Core.ALL_GROUP; });
    if (!s.settings || typeof s.settings !== 'object') s.settings = {};
    // 各源订阅最近一次返回的余量信息（subscription-userinfo），按订阅 URL 存标准字符串；
    // 生成订阅链接时合并后透传给客户端，用于显示流量与到期时间。
    if (!s.settings.subQuota || typeof s.settings.subQuota !== 'object' || Array.isArray(s.settings.subQuota)) s.settings.subQuota = {};
    // 模板：旧数据没有该字段时保持完整版（与原有 39 条内置规则一致）；全新空数据默认标准版
    if (!hadTemplate) s.settings.template = freshEmpty ? 'standard' : 'full';
    s.settings.template = Core.normalizeTemplate(s.settings.template);
    if (freshEmpty && !hadTemplate) s.rules = Core.defaultRules('standard');
    // DNS 方案默认 Bettbox（设置里可切经典方案）；hosts 优化默认开
    if (s.settings.dnsScheme !== 'bettbox' && s.settings.dnsScheme !== 'classic') s.settings.dnsScheme = 'bettbox';
    if (typeof s.settings.hostsOptimize !== 'boolean') s.settings.hostsOptimize = true;
    // 内网域名（走系统 DNS + 跳过 fake-ip）：统一规范化成数组，兼容手填/旧字符串
    s.settings.intranetDomains = Core.parseIntranetDomains(s.settings.intranetDomains || []).list;
    // TUN 开关默认全开；旧数据没有这些字段时补默认值
    if (typeof s.settings.tunEnable !== 'boolean') s.settings.tunEnable = true;
    if (typeof s.settings.tunAutoRoute !== 'boolean') s.settings.tunAutoRoute = true;
    if (typeof s.settings.tunStrictRoute !== 'boolean') s.settings.tunStrictRoute = true;
    if (typeof s.settings.tunBypassLan !== 'boolean') s.settings.tunBypassLan = true;
    // 地区组类型默认手动选择（select），另可选自动测速 / 故障转移
    if (['select', 'url-test', 'fallback'].indexOf(s.settings.regionGroupType) < 0) s.settings.regionGroupType = 'select';
    // 分组拖动顺序（空数组表示使用标准顺序）
    if (!Array.isArray(s.settings.groupOrder)) s.settings.groupOrder = [];
    // 节点导入源：旧数据没有时按现有订阅生成，并补一个空白粘贴源
    if (!Array.isArray(s.settings.quickSources)) {
      var qs = [];
      (s.subscriptions || []).forEach(function (sub) {
        qs.push({ id: Core.uid(), kind: 'url', name: sub.name || '', url: sub.url || '', subId: sub.id, collapsed: false });
      });
      if (!qs.length) qs.push({ id: Core.uid(), kind: 'url', name: '', url: '', subId: '', collapsed: false });
      qs.push({ id: Core.uid(), kind: 'paste', content: '', collapsed: false });
      s.settings.quickSources = qs;
    }
    if (!Array.isArray(s.rules)) { s.rules = Core.defaultRules(s.settings.template); s.rulesScheme = 'bettbox1'; ensureSubHostRule(s); return s; }
    // 方案迁移（一次性）：v1.0.28 起分组与默认规则改为 Bettbox 托管模式方案。
    // 旧方案的内置规则整体退役（按旧出厂签名识别），用户自加规则保留，
    // 其目标若指向已改名的旧策略组，按映射改到 Bettbox 的对应组；
    // 保留的用户规则统一放到新默认规则之后、MATCH 之前。
    if (s.rulesScheme !== 'bettbox1') {
      var OLD_KEYS = {};
      ['private_domain', 'apple_domain', 'ai_domain', 'ai_ip', 'bilibili_domain', 'spotify_domain',
        'bahamut_domain', 'youtube_domain', 'google_domain', 'onedrive_domain', 'microsoft_domain',
        'tiktok_domain', 'telegram_domain', 'netflix_domain', 'notion_domain', 'paypal_domain',
        'geolocation-!cn', 'cn_domain', 'google_ip', 'netflix_ip', 'telegram_ip', 'cn_ip'
      ].forEach(function (p) { OLD_KEYS['RULE-SET|' + p] = true; });
      var TARGET_MAP = {
        '🚀 节点选择': '默认代理', '🎯 全球直连': '直连', '🐟 漏网之鱼': '默认代理',
        '♻️ 自动选择': '手动选择', '☢ 负载均衡-散列': '默认代理', '☢ 负载均衡-轮询': '默认代理',
        '🌐 全部节点': '手动选择', '🤖 AI': 'AI', '📹 YouTube': 'YouTube', '🍀 Google': 'Google',
        '📲 Telegram': 'Telegram', '🎥 NETFLIX': 'Netflix', '🎵 TikTok': 'TikTok',
        '🪟 Microsoft': 'Microsoft', '🍎 Apple': 'Apple', '🎵 Spotify': '默认代理',
        '🐬 OneDrive': 'Microsoft', '📖 Notion': '默认代理', '💶 PayPal': '默认代理',
        '📹 哔哩哔哩': '默认代理', '📹 巴哈姆特': '默认代理', '🇭🇰香港节点': '香港',
        '🇨🇳台湾节点': '台湾', '🇯🇵日本节点': '日本', '🇸🇬新加坡节点': '新加坡',
        '🇰🇷韩国节点': '其他节点', '🇺🇲美国节点': '美国', '🇩🇪德国节点': '其他节点',
        '🇬🇧英国节点': '其他节点', '🧿其它地区': '其他节点'
      };
      var kept = [];
      s.rules.forEach(function (r) {
        var k = r.type + '|' + (r.payload || '');
        if (OLD_KEYS[k]) return;
        if (k === 'MATCH|' && r.target === '🐟 漏网之鱼') return;
        if (TARGET_MAP[r.target]) r.target = TARGET_MAP[r.target];
        r.builtin = false;
        kept.push(r);
      });
      var freshRules = Core.defaultRules(s.settings.template);
      var tailRules = freshRules.splice(freshRules.length - 2, 2);
      s.rules = freshRules.concat(kept, tailRules);
      s.rulesScheme = 'bettbox1';
    }
    // 旧版内置规则里 MATCH 之后的 NETWORK,UDP,REJECT 是永不生效的死规则：升级时清理
    if (s.rulesScheme === 'bettbox1') s.rules = Core.stripRetiredBuiltinRules(s.rules);
    // 内置默认规则不再锁定：可自由修改目标/名称/标签、调整顺序或删除；
    // 加载时不强制对齐、不补回被删除的默认规则，只给缺少 builtin 标记的旧数据补标。
    s.rules = Core.markBuiltinRules(s.rules, s.settings.template);
    ensureSubHostRule(s);
    return s;
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* 忽略存储异常（隐私模式/配额） */ }
  }

  // ------------------------------------------------------------------ 界面偏好
  function loadUiPrefs() {
    try {
      var p = JSON.parse(localStorage.getItem(UI_KEY) || '{}');
      if (p && typeof p === 'object') {
        if (['generate', 'nodes', 'routing', 'settings'].indexOf(p.tab) !== -1) activeTab = p.tab;
        if (p.previewView === 'yaml' || p.previewView === 'visual') previewView = p.previewView;
        if (p.routingView === 'groups' || p.routingView === 'rules') routingView = p.routingView;
      }
    } catch (e) { /* 忽略 */ }
  }
  function saveUiPrefs() {
    try { localStorage.setItem(UI_KEY, JSON.stringify({ tab: activeTab, previewView: previewView, routingView: routingView })); } catch (e) { /* 忽略 */ }
  }
  function applyTheme(theme) {
    var dark = theme === 'dark';
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0a101d' : '#2563eb');
  }
  function toggleTheme() {
    var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* 忽略 */ }
  }

  // ------------------------------------------------------------------ 通用小工具
  function msg(el, text, ok) {
    if (!el) return;
    el.textContent = text || '';
    el.className = 'msg ' + (ok ? 'ok' : 'err');
    if (text) toast(text, ok);
  }
  function toast(text, ok) {
    var el = $('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = text || '';
    el.className = 'toast show' + (ok ? '' : ' err');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2600);
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(function () { fallbackCopy(text); });
      return;
    }
    fallbackCopy(text);
  }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* 忽略 */ }
    document.body.removeChild(ta);
  }

  // ================================================================== 预览
  // 地区 / 直连组图标：不再用国旗 emoji（Windows 桌面端与网页会退化成 CN/HK 字母），
  // 改用随应用打包的 Qure 国旗 SVG（www/assets/flags），离线、桌面端、网页版、移动端表现一致。
  var GROUP_FLAGS = {
    '直连': 'cn', '香港': 'hk', '日本': 'jp', '美国': 'us', '新加坡': 'sg',
    '台湾': 'cn', '德国': 'de', '英国': 'gb', '韩国': 'kr', '澳大利亚': 'au',
    '瑞士': 'ch', '荷兰': 'nl'
  };
  var GROUP_ICONS = {
    '默认代理': '🚀', '手动选择': '🎯', 'AdBlock': '🛡️', 'AI': '🤖', 'YouTube': '▶️', 'FCM': '📲',
    'Google': '🔍', 'Telegram': '✈️', 'GitHub': '🐙', 'Microsoft': '🪟', 'Apple': '🍎', 'Steam': '🎮', 'TikTok': '🎵',
    'Twitter': '🐦', 'Meta': '🌐', 'Netflix': '🎬', 'Crypto': '₿', '其他节点': '🌍'
  };
  function groupIconHtml(name) {
    var code = GROUP_FLAGS[name];
    if (code) return '<img class="gflag" src="assets/flags/' + code + '.svg" alt="" draggable="false">';
    return GROUP_ICONS[name] || '📦';
  }
  var PREVIEW_FILTERS = [
    { id: 'all', label: '全部' },
    { id: 'core', label: '核心' },
    { id: 'service', label: '服务' },
    { id: 'region', label: '地区' },
    { id: 'custom', label: '自定义' },
    { id: 'subscription', label: '订阅' }
  ];
  function groupCategory(g) {
    if (g.kind === 'subscription') return 'subscription';
    if (g.kind === 'custom') return 'custom';
    if (g.kind === 'region') return 'region';
    if (g.kind === 'manual') return 'core';
    if (g.name === '默认代理' || g.name === 'AdBlock' || g.name === '直连') return 'core';
    return 'service';
  }
  function groupMetaText(g) {
    var typeLabel = g.groupType === 'url-test' ? t('自动测速') : g.groupType === 'fallback' ? t('故障转移') : t('手动选择');
    var parts = [typeLabel];
    if (g.defaultSelected) parts.push(t('默认：{0}', g.defaultSelected));
    if (g.nodes && g.nodes.length) parts.push(t('{0} 个节点', g.nodeCount));
    else if (g.kind === 'subscription') parts.push(t('订阅分组'));
    else if (g.options && g.options.length) parts.push(t('{0} 个选项', g.options.length));
    return parts.join(' · ');
  }

  function renderPreview() {
    var groups = Core.previewGroups(state);
    var statsEl = $('stats');
    if (statsEl) {
      var sets = {};
      Core.rulesForExport(state.rules || []).forEach(function (r) { if (r && r.type === 'RULE-SET') sets[r.payload] = true; });
      statsEl.innerHTML =
        '<div class="stat"><strong>' + state.nodes.length + '</strong><span>' + esc(t('节点')) + '</span></div>' +
        '<div class="stat"><strong>' + groups.length + '</strong><span>' + esc(t('代理组')) + '</span></div>' +
        '<div class="stat"><strong>' + Object.keys(sets).length + '</strong><span>' + esc(t('规则集')) + '</span></div>';
    }
    var chipsEl = $('group-chips');
    if (chipsEl) {
      var counts = {};
      groups.forEach(function (g) { var c = groupCategory(g); counts[c] = (counts[c] || 0) + 1; });
      chipsEl.innerHTML = PREVIEW_FILTERS.map(function (f) {
        var n = f.id === 'all' ? groups.length : (counts[f.id] || 0);
        return '<button type="button" class="chip' + (previewFilter === f.id ? ' active' : '') + '" data-pfilter="' + f.id + '" role="tab" aria-selected="' + (previewFilter === f.id) + '">' +
          esc(t(f.label)) + ' ' + n + '</button>';
      }).join('');
    }
    var box = $('preview-groups');
    if (box) {
      var shown = groups.filter(function (g) { return previewFilter === 'all' || groupCategory(g) === previewFilter; });
      if (!shown.length) {
        box.innerHTML = '<div class="empty-mini">' + esc(t('该分类下暂无分组')) + '</div>';
      } else {
        box.innerHTML = shown.map(function (g) {
          var open = !!openGroups[g.name];
          var icon = groupIconHtml(g.name);
          var body = '';
          if (g.nodes && g.nodes.length) {
            body += '<div class="row-label">' + esc(t('成员节点')) + '</div><div class="chips">' +
              g.nodes.map(function (n) { return '<span class="node-chip">' + esc(n.name) + '</span>'; }).join('') + '</div>';
          }
          if (g.options && g.options.length) {
            body += '<div class="row-label">' + esc(t('可选成员')) + '</div><div class="chips">' +
              g.options.map(function (o) { return '<span class="chip-soft">' + esc(o) + '</span>'; }).join('') + '</div>';
          }
          (g.providerNotes || []).forEach(function (note) { body += '<div class="hint">' + esc(t(note)) + '</div>'; });
          if (g.kind === 'subscription') {
            body += '<div class="hint">' + esc(t('节点由订阅提供，导出后在 Clash 客户端中加载。')) + '</div>';
            var chk = subCheckByName(g.name);
            if (chk && chk.ok) body += '<div class="hint">' + esc(t('已检测：共 {0} 个节点', chk.count) + (chk.types ? '（' + chk.types + '）' : '')) + '</div>';
            else if (chk && !chk.ok) body += '<div class="hint">' + esc(chk.error || t('订阅无效')) + '</div>';
          }
          if (!body) body = '<div class="hint">' + esc(t('暂无可显示的节点')) + '</div>';
          return '<div class="gcard' + (open ? ' open' : '') + '" draggable="true" data-gname="' + esc(g.name) + '">' +
            '<div class="ghead" data-gtoggle="' + esc(g.name) + '">' +
              '<span class="drag-handle" title="' + esc(t('拖动调整分组顺序')) + '" aria-hidden="true">⋮⋮</span>' +
              '<span class="gicon" aria-hidden="true">' + icon + '</span>' +
              '<span class="gname">' + esc(g.name) + '</span>' +
              '<span class="gmeta">' + esc(groupMetaText(g)) + '</span>' +
              '<span class="gchev" aria-hidden="true">▸</span>' +
            '</div>' +
            '<div class="gbody">' + body + '</div>' +
          '</div>';
        }).join('');
      }
    }
    var nodeList = $('preview-node-list');
    if (nodeList) {
      var html = '';
      ['🇨🇳 直连 | IPv4优先', '🇨🇳 直连 | IPv6优先'].forEach(function (nm) {
        html += '<div class="pnode-row builtin"><span class="pnode-name">' + esc(nm) + '</span><span class="proto ss">DIRECT</span></div>';
      });
      state.nodes.forEach(function (n) {
        html += '<div class="pnode-row" draggable="true" data-pnode="' + esc(n.id) + '">' +
          '<span class="drag-handle" title="' + esc(t('拖动调整节点顺序')) + '" aria-hidden="true">⋮⋮</span>' +
          '<span class="pnode-name">' + esc(Core.buildNodeName(n)) + '</span>' +
          '<span class="proto proto-' + esc(String(n.type || '').toLowerCase()) + '">' + esc(n.type || '') + '</span>' +
          '<button type="button" class="icon-btn xs danger pnode-del" data-pdel="' + esc(n.id) + '" draggable="false" title="' + esc(t('删除')) + '" aria-label="' + esc(t('删除')) + '">✕</button></div>';
      });
      if (!state.nodes.length) html += '<div class="empty-mini">' + esc(t('还没有节点：在右侧粘贴分享链接或订阅内容，或添加订阅链接')) + '</div>';
      nodeList.innerHTML = html;
    }
    var cnt = $('preview-node-count');
    if (cnt) cnt.textContent = t('共 {0} 个', state.nodes.length);
    applyI18n($('preview-pane'));
  }

  function renderYaml() {
    var y = Core.generateFullYaml(state);
    var out = $('yaml-out');
    if (out) out.value = y;
    var pre = $('yaml-preview');
    if (pre) pre.textContent = y;
  }
  function applyPreviewView() {
    var visual = $('preview-visual'), yaml = $('preview-yaml-view');
    if (visual) visual.hidden = previewView !== 'visual';
    if (yaml) yaml.hidden = previewView !== 'yaml';
    var vb = $('view-visual'), yb = $('view-yaml');
    if (vb) { vb.classList.toggle('active', previewView === 'visual'); vb.setAttribute('aria-selected', previewView === 'visual'); }
    if (yb) { yb.classList.toggle('active', previewView === 'yaml'); yb.setAttribute('aria-selected', previewView === 'yaml'); }
    var root = $('preview-pane');
    if (root && root.querySelector) {
      root.querySelectorAll('.preview-actions, #action-msg').forEach(function (el) { el.hidden = previewView !== 'visual'; });
    }
  }

  // ================================================================== 节点源
  function ensureSources() {
    if (!state.settings || typeof state.settings !== 'object') state.settings = {};
    if (!Array.isArray(state.settings.quickSources)) state.settings.quickSources = [];
    var list = state.settings.quickSources;
    var filtered = list.filter(function (s) { return s && typeof s === 'object'; });
    if (filtered.length !== list.length) { list = filtered; state.settings.quickSources = list; }
    list.forEach(function (src) {
      if (!src.id) src.id = Core.uid();
      if (src.kind !== 'url' && src.kind !== 'paste') src.kind = 'paste';
      if (src.kind === 'url') {
        if (typeof src.url !== 'string') src.url = '';
        if (typeof src.subId !== 'string') src.subId = '';
        if (typeof src.name !== 'string') {
          var linked = src.subId ? (state.subscriptions || []).filter(function (x) { return x && x.id === src.subId; })[0] : null;
          src.name = linked && linked.name ? String(linked.name) : '';
        }
      } else {
        if (typeof src.content !== 'string') src.content = '';
        // 粘贴源的目标分组：空 / 不存在 / 保留名时回落到「全部节点」
        if (typeof src.groupName !== 'string' || !src.groupName) src.groupName = Core.ALL_GROUP;
        if (src.groupName !== Core.ALL_GROUP && !Core.validateGroupName(src.groupName).ok) src.groupName = Core.ALL_GROUP;
      }
      if (typeof src.collapsed !== 'boolean') src.collapsed = false;
    });
    if (!list.length) {
      list.push({ id: Core.uid(), kind: 'url', name: '', url: '', subId: '', collapsed: false });
      list.push({ id: Core.uid(), kind: 'paste', content: '', collapsed: false });
    }
    return list;
  }
  function syncSourcesWithSubscriptions() {
    var list = ensureSources();
    var subById = {};
    (state.subscriptions || []).forEach(function (s) { if (s && s.id) subById[s.id] = s; });
    var filtered = list.filter(function (src) { return !(src.kind === 'url' && src.subId && !subById[src.subId]); });
    if (filtered.length !== list.length) { list = filtered; state.settings.quickSources = list; }
    var linked = {};
    list.forEach(function (src) { if (src.kind === 'url' && src.subId) linked[src.subId] = true; });
    (state.subscriptions || []).forEach(function (sub) {
      if (!linked[sub.id]) {
        list.push({ id: Core.uid(), kind: 'url', name: sub.name || '', url: sub.url || '', subId: sub.id, collapsed: false });
        linked[sub.id] = true;
      }
    });
    return list;
  }
  function findSource(id) {
    return ensureSources().filter(function (s) { return s.id === id; })[0] || null;
  }
  // 修改粘贴源的目标分组：记到源上，并把该源名下的本地节点一起移到新分组
  // （重名时自动补协议后缀 / 序号，规则与节点管理共用 state.nodes）。
  function setSourceGroup(src, name) {
    var target = String(name || '').trim() || Core.ALL_GROUP;
    if (target !== Core.ALL_GROUP) {
      var gv = Core.validateGroupName(target);
      if (!gv.ok) return { ok: false, error: gv.error };
      target = gv.name;
    }
    src.groupName = target;
    var owned = state.nodes.filter(function (n) { return n.quickSourceId === src.id; });
    if (target !== Core.ALL_GROUP && owned.length && state.groups.indexOf(target) === -1) state.groups.push(target);
    var taken = {};
    state.nodes.forEach(function (n) { if (n.quickSourceId !== src.id) taken[Core.buildNodeName(n)] = true; });
    owned.forEach(function (n) {
      n.groupName = target;
      if (!taken[Core.buildNodeName(n)]) { taken[Core.buildNodeName(n)] = true; return; }
      var base = n.suffix || n.type || 'node';
      n.suffix = base;
      var k = 2;
      while (taken[Core.buildNodeName(n)]) { n.suffix = base + k; k++; }
      taken[Core.buildNodeName(n)] = true;
    });
    owned.forEach(function (n) { n.name = Core.buildNodeName(n); });
    return { ok: true, group: target, moved: owned.length };
  }
  function parsePasted(text) {
    var body = String(text || '').trim();
    var out = { cands: [], errs: [], hasProviders: /(^|\n)\s*proxy-providers\s*:/.test(body), empty: !body };
    if (!body) return out;
    var res = Core.decodeSubContent(body);
    if (res.yaml) {
      Core.parseClashProxies(res.yaml).forEach(function (it) {
        var parts = String(it.rawName || '').split('|');
        var g = Core.ALL_GROUP, loc = '';
        var prefixOk = parts.length >= 4 && parts[2] === it.server && Number(parts[3]) === it.port &&
          (parts[0] === Core.ALL_GROUP || Core.validateGroupName(parts[0]).ok);
        if (prefixOk) { g = parts[0]; loc = parts[1]; }
        else { var det = Core.detectCountry({ remark: it.rawName, server: it.server }); loc = det && det.loc ? det.loc : ''; }
        out.cands.push({ type: it.type, server: it.server, port: it.port, details: it.details, groupName: g, location: loc, fromPrefix: prefixOk });
      });
    } else {
      res.links.forEach(function (line) {
        var p = Core.parseShareLink(line);
        if (!p.ok) { out.errs.push(p.error); return; }
        out.cands.push({ type: p.type, server: p.server, port: p.port, details: p.details, groupName: Core.ALL_GROUP, location: p.suggestedLocation || '' });
      });
      if (!res.links.length && !out.hasProviders) out.errs.push(t('没有解析到节点'));
    }
    return out;
  }
  function applySavedNodeOrder() {
    var order = state.settings && Array.isArray(state.settings.quickNodeOrder) ? state.settings.quickNodeOrder : null;
    if (!order || !order.length || !state.nodes.length) return;
    var idx = {};
    order.forEach(function (id, i) { if (id && idx[id] === undefined) idx[id] = i; });
    var arr = state.nodes.map(function (n, i) {
      var key = Core.nodeIdentity(n);
      return { n: n, i: i, o: idx[key] === undefined ? null : idx[key] };
    });
    arr.sort(function (a, b) {
      var ao = a.o === null ? 1e9 + a.i : a.o;
      var bo = b.o === null ? 1e9 + b.i : b.o;
      return ao - bo;
    });
    state.nodes = arr.map(function (x) { return x.n; });
  }

  // 把导入源同步进 state：URL 源 ↔ subscriptions；粘贴源 ↔ 带 quickSourceId 的节点。
  // 只有粘贴内容变化时才重建该源名下的节点（保留用户对节点的删除/顺序调整），
  // 修复旧版每次应用都会把被删除的节点又加回来的问题。
  function applySources() {
    var list = syncSourcesWithSubscriptions();
    var desiredOrder = [];
    list.forEach(function (src) {
      if (src.kind !== 'url') return;
      src.err = '';
      src.nameErr = '';
      var url = String(src.url || '').trim();
      var nameInput = String(src.name || '').trim();
      // 订阅链接变化后，旧的检测结果作废
      if (src.check && src.check.url !== url) src.check = null;
      // 已转为本地节点的订阅源：地址被改动 / 清空时，清理旧地址导入的本地节点并恢复普通订阅源模式
      if (src.converted && src.convertedUrl !== url) {
        var oldConvUrl = src.convertedUrl;
        if (oldConvUrl) {
          state.nodes = state.nodes.filter(function (n) { return n.originSubUrl !== oldConvUrl; });
          delete subNodesCache[oldConvUrl];
          delete openSubNodes[oldConvUrl];
        }
        src.converted = false;
        src.convertedUrl = '';
      }
      if (!url) {
        if (src.subId) {
          state.subscriptions = (state.subscriptions || []).filter(function (s) { return s.id !== src.subId; });
          src.subId = '';
        }
        return;
      }
      if (!/^https?:\/\/\S+$/i.test(url)) { src.err = t('不是有效的 http(s) 链接'); return; }
      if (src.converted && src.convertedUrl === url) {
        // 已转为本地节点：不再作为 proxy-provider 订阅导出，节点直接进 proxies
        if (src.subId) {
          state.subscriptions = (state.subscriptions || []).filter(function (s) { return s.id !== src.subId; });
          src.subId = '';
        }
        return;
      }
      var sub = src.subId ? (state.subscriptions || []).filter(function (s) { return s.id === src.subId; })[0] : null;
      if (sub) {
        var urlChanged = sub.url !== url;
        if (urlChanged && state.subscriptions.some(function (s) { return s.id !== sub.id && s.url === url; })) {
          src.err = t('该订阅链接已经存在');
          return;
        }
        var desiredInput = nameInput;
        if (urlChanged && nameInput && nameInput === Core.autoSubName(sub.url)) desiredInput = '';
        var desiredName = desiredInput || Core.autoSubName(url);
        var nv = Core.validateSubscriptionName(state, desiredName, sub.id);
        if (!nv.ok) { src.nameErr = nv.error; return; }
        if (urlChanged) sub.url = url;
        if (sub.name !== nv.name) sub.name = nv.name;
        src.name = sub.name;
        desiredOrder.push(sub.id);
        return;
      }
      var same = (state.subscriptions || []).filter(function (s) { return s.url === url; })[0];
      if (same) {
        if (desiredOrder.indexOf(same.id) !== -1) { src.err = t('该订阅链接已经存在'); return; }
        if (nameInput) {
          var nv2 = Core.validateSubscriptionName(state, nameInput, same.id);
          if (!nv2.ok) { src.nameErr = nv2.error; return; }
          same.name = nv2.name;
        }
        src.name = same.name;
        src.subId = same.id;
        desiredOrder.push(same.id);
        return;
      }
      if (nameInput) {
        var nv3 = Core.validateSubscriptionName(state, nameInput);
        if (!nv3.ok) { src.nameErr = nv3.error; return; }
      }
      var res = Core.addSubscription(state, nameInput, url);
      if (!res.ok) { src.err = res.error; return; }
      src.subId = res.sub.id;
      src.name = res.sub.name;
      desiredOrder.push(res.sub.id);
    });
    if (desiredOrder.length) {
      var byId = {};
      (state.subscriptions || []).forEach(function (s) { byId[s.id] = s; });
      var ordered = [];
      desiredOrder.forEach(function (id) { if (byId[id]) { ordered.push(byId[id]); delete byId[id]; } });
      (state.subscriptions || []).forEach(function (s) { if (byId[s.id]) ordered.push(byId[s.id]); });
      state.subscriptions = ordered;
    }
    // 粘贴源：只在内容首次出现或变化时重建该源名下的节点
    list.forEach(function (src) {
      if (src.kind !== 'paste') return;
      var content = String(src.content || '');
      var owned = state.nodes.filter(function (n) { return n.quickSourceId === src.id; });
      var changed = src.lastContent !== content || (src.lastContent === undefined && !owned.length && content.trim() !== '');
      if (changed) {
        state.nodes = state.nodes.filter(function (n) { return n.quickSourceId !== src.id; });
        var parsed = parsePasted(content);
        var added = 0, dup = 0;
        var targetGroup = src.groupName || Core.ALL_GROUP;
        delete src.detectMsg;
        delete src.detectOk;
        parsed.cands.forEach(function (c) {
          var node = {
            groupName: c.fromPrefix ? c.groupName : (targetGroup || c.groupName || Core.ALL_GROUP),
            location: c.location || t('未知'),
            type: c.type, server: c.server, port: c.port, details: c.details, quickSourceId: src.id
          };
          var r = Core.addNode(state, node);
          if (r.ok) added++; else if (r.dup) dup++;
        });
        quickParsed[src.id] = { parsed: added, added: added, dup: dup, errs: parsed.errs, hasProviders: parsed.hasProviders, empty: parsed.empty };
        src.lastContent = content;
      } else {
        var p2 = parsePasted(content);
        quickParsed[src.id] = { parsed: owned.length, added: owned.length, dup: 0, errs: p2.errs, hasProviders: p2.hasProviders, empty: p2.empty };
      }
    });
    return list;
  }

  function renderSources() {
    var box = $('sources');
    if (!box) return;
    var list = ensureSources();
    box.innerHTML = list.map(function (src, idx) {
      var isUrl = src.kind === 'url';
      var title = isUrl ? t('订阅链接 #{0}', idx + 1) : t('粘贴节点 #{0}', idx + 1);
      var body;
      if (isUrl) {
        var curUrl = String(src.url || '').trim();
        var isConverted = !!(src.converted && src.convertedUrl === curUrl);
        body = '<input class="src-name" data-sfield="name" data-sid="' + esc(src.id) + '" type="text" value="' + esc(src.name || '') + '" placeholder="' + esc(t('订阅名称（留空按域名自动命名）')) + '" maxlength="80" autocomplete="off" spellcheck="false" aria-label="' + esc(t('订阅名称（留空按域名自动命名）')) + '">' +
          '<input class="src-url" data-sfield="url" data-sid="' + esc(src.id) + '" type="url" value="' + esc(src.url || '') + '" placeholder="https://example.com/sub?token=xxx" autocomplete="off" spellcheck="false" aria-label="订阅链接">' +
          '<div class="src-url-actions">' +
            '<button type="button" class="btn sm src-import-btn" data-sact="importnodes" data-sid="' + esc(src.id) + '"' + (src.importing ? ' disabled' : '') + '>' + esc(src.importing ? t('导入中…') : (isConverted ? t('重新导入节点') : t('导入为本地节点'))) + '</button>' +
            '<span class="muted">' + esc(t('支持 Clash 配置、Base64、v2rayN 与链接列表订阅，解析后转为本地节点')) + '</span>' +
          '</div>';
      } else {
        var curGroup = src.groupName || Core.ALL_GROUP;
        var groupNames = Core.listGroups(state).map(function (g) { return g.name; });
        if (curGroup !== Core.ALL_GROUP && groupNames.indexOf(curGroup) === -1) groupNames.push(curGroup);
        var groupOpts = groupNames.map(function (gn) {
          return '<option value="' + esc(gn) + '"' + (gn === curGroup ? ' selected' : '') + '>' + esc(gn) + '</option>';
        }).join('') + '<option value="__new__">＋ ' + esc(t('新建分组…')) + '</option>';
        body = '<textarea class="src-paste" data-sfield="content" data-sid="' + esc(src.id) + '" rows="4" placeholder="' + esc(t('在此粘贴节点分享链接（vless://、ss://…）、Base64 订阅内容或 Clash YAML（proxies）。')) + '">' + esc(src.content || '') + '</textarea>' +
          '<div class="src-config">' +
            '<label class="src-config-field"><span>' + esc(t('分组')) + '</span><select class="src-group-sel" data-sgroup="' + esc(src.id) + '" aria-label="' + esc(t('导入到分组')) + '">' + groupOpts + '</select></label>' +
            '<button type="button" class="btn sm src-detect-btn" data-sact="detect" data-sid="' + esc(src.id) + '"' + (src.detecting ? ' disabled' : '') + '>' + esc(src.detecting ? t('检测中…') : t('检测国家')) + '</button>' +
          '</div>' +
          '<div class="src-newgroup-row" data-newgroupfor="' + esc(src.id) + '" hidden>' +
            '<input class="src-newgroup" placeholder="' + esc(t('新分组名')) + '" maxlength="80" autocomplete="off">' +
            '<button type="button" class="btn sm primary" data-sact="applygroup" data-sid="' + esc(src.id) + '">' + esc(t('应用')) + '</button>' +
            '<button type="button" class="btn sm ghost" data-sact="cancelgroup" data-sid="' + esc(src.id) + '">' + esc(t('取消')) + '</button>' +
          '</div>';
      }
      return '<div class="source-card' + (src.collapsed ? ' collapsed' : '') + '" draggable="true" data-src="' + esc(src.id) + '">' +
        '<div class="source-head">' +
          '<span class="drag-handle" title="' + esc(t('拖动调整顺序')) + '" aria-hidden="true">⋮⋮</span>' +
          '<span class="src-kind ' + (isUrl ? 'url' : 'paste') + '" aria-hidden="true">' + (isUrl ? '🔗' : '📝') + '</span>' +
          '<span class="src-title">' + esc(title) + '</span>' +
          '<span class="badge" data-badge="' + esc(src.id) + '"></span>' +
          '<div class="src-actions">' +
            (isUrl ? '<button type="button" class="btn sm src-check-btn" data-sact="check" data-sid="' + esc(src.id) + '"' + (src.checking ? ' disabled' : '') + '>' + esc(src.checking ? t('检测中…') : t('检测')) + '</button>' : '') +
            '<button type="button" class="icon-btn xs" data-sact="up" data-sid="' + esc(src.id) + '" title="' + esc(t('上移')) + '" aria-label="' + esc(t('上移')) + '"' + (idx === 0 ? ' disabled' : '') + '>↑</button>' +
            '<button type="button" class="icon-btn xs" data-sact="down" data-sid="' + esc(src.id) + '" title="' + esc(t('下移')) + '" aria-label="' + esc(t('下移')) + '"' + (idx === list.length - 1 ? ' disabled' : '') + '>↓</button>' +
            '<button type="button" class="icon-btn xs" data-sact="collapse" data-sid="' + esc(src.id) + '" title="' + esc(t('折叠/展开')) + '" aria-label="' + esc(t('折叠/展开')) + '">' + (src.collapsed ? '▸' : '▾') + '</button>' +
            '<button type="button" class="icon-btn xs danger" data-sact="del" data-sid="' + esc(src.id) + '" title="' + esc(t('删除')) + '" aria-label="' + esc(t('删除')) + '">✕</button>' +
          '</div>' +
        '</div>' +
        '<div class="source-body">' + body + '<p class="src-hint" data-hint="' + esc(src.id) + '"></p></div>' +
      '</div>';
    }).join('');
    updateSourceMeta();
  }

  function updateSourceMeta() {
    var list = ensureSources();
    var total = 0, anyProviders = false;
    list.forEach(function (src) {
      var badge = document.querySelector('[data-badge="' + src.id + '"]');
      var hint = document.querySelector('[data-hint="' + src.id + '"]');
      if (src.kind === 'paste') {
        var info = quickParsed[src.id];
        if (!info) {
          var p = parsePasted(src.content);
          var owned0 = state.nodes.filter(function (n) { return n.quickSourceId === src.id; }).length;
          info = { parsed: owned0 || p.cands.length, hasProviders: p.hasProviders };
        }
        // 以当前实际存活的本地节点数为准（在节点管理 / 预览里删除节点后徽章同步变化）
        var live = state.nodes.filter(function (n) { return n.quickSourceId === src.id; }).length;
        if (badge) {
          if (live > 0) { badge.className = 'badge ok'; badge.textContent = t('{0} 节点', live); }
          else { badge.className = 'badge'; badge.textContent = ''; }
        }
        if (hint) {
          if (src.content && src.content.trim() && live === 0 && !info.hasProviders && !info.parsed) {
            hint.className = 'src-hint err';
            hint.textContent = t('没有解析到节点（请粘贴分享链接、Base64 订阅内容或 Clash YAML 的 proxies）');
          } else if (src.content && src.content.trim() && live === 0) {
            hint.className = 'src-hint';
            hint.textContent = t('该粘贴源的本地节点已全部删除；修改粘贴内容可重新解析');
          } else if (src.detectMsg) {
            hint.className = 'src-hint ' + (src.detectOk ? 'ok' : 'err');
            hint.textContent = src.detectMsg;
          } else { hint.className = 'src-hint'; hint.textContent = ''; }
        }
        total += live;
        if (info.hasProviders) anyProviders = true;
      } else {
        var nameEl = document.querySelector('[data-sfield="name"][data-sid="' + src.id + '"]');
        if (nameEl && document.activeElement !== nameEl && nameEl.value !== String(src.name || '')) nameEl.value = src.name || '';
        var url = String(src.url || '').trim();
        var chk = src.check && src.check.url === url ? src.check : null;
        var converted = !!(src.converted && src.convertedUrl === url);
        var importedNodes = converted ? state.nodes.filter(function (n) { return n.originSubUrl === url; }) : [];
        var importedCount = importedNodes.length;
        var importedGroups = [];
        importedNodes.forEach(function (n) { if (importedGroups.indexOf(n.groupName) === -1) importedGroups.push(n.groupName); });
        var importedGroup = importedGroups.length === 1 ? importedGroups[0] : '';
        if (converted) total += importedCount;
        if (badge) {
          if (src.nameErr) { badge.className = 'badge warn'; badge.textContent = t('名称无效'); }
          else if (src.err) { badge.className = 'badge warn'; badge.textContent = t('链接无效'); }
          else if (converted) { badge.className = 'badge ok'; badge.textContent = t('已导入 · {0} 节点', importedCount); }
          else if (chk && chk.ok) { badge.className = 'badge ok'; badge.textContent = t('有效 · {0} 节点', chk.count); }
          else if (chk && !chk.ok) { badge.className = 'badge warn'; badge.textContent = t('订阅无效'); }
          else if (src.subId) { badge.className = 'badge info'; badge.textContent = t('订阅源'); }
          else { badge.className = 'badge'; badge.textContent = ''; }
        }
        if (hint) {
          var errTxt = src.nameErr || src.err;
          if (errTxt) { hint.className = 'src-hint err'; hint.textContent = errTxt; }
          else if (chk && chk.ok) {
            var fmtTxt = chk.format === 'links' ? t('链接列表（v2rayN 等）') : t('Clash 配置');
            var ht = t('订阅有效：共 {0} 个节点', chk.count) + (chk.types ? '（' + chk.types + '）' : '') + ' · ' + fmtTxt + ' · ' + new Date(chk.at).toLocaleTimeString();
            var qt = quotaText(Core.parseUserinfo((state.settings.subQuota || {})[url]));
            if (qt) ht += '；' + t('余量：{0}', qt);
            if (converted) ht += '；' + t('已导入为本地节点') + (importedGroup ? ' · ' + t('分组：{0}', importedGroup) : '');
            else if (chk.format === 'links') ht += '；' + t('Clash 无法直接加载此格式，请点「导入为本地节点」');
            hint.className = 'src-hint ok';
            hint.textContent = ht;
          } else if (chk && !chk.ok) {
            hint.className = 'src-hint err';
            hint.textContent = chk.error || t('订阅无效');
          } else { hint.className = 'src-hint'; hint.textContent = ''; }
        }
      }
    });
    var warn = $('source-warn');
    if (warn) {
      warn.hidden = !anyProviders;
      warn.textContent = anyProviders ? t('检测到 proxy-providers 配置，由于浏览器限制无法自动拉取，请直接粘贴节点内容') : '';
    }
    var st = $('source-status');
    if (st) st.innerHTML = total > 0 ? '<span class="badge ok">' + esc(t('{0} 个节点已解析', total)) + '</span>' : '';
    var cnt = $('source-count');
    if (cnt) cnt.textContent = t('{0} 个导入源', list.length);
  }

  function refreshSourcesUI(rebuild) {
    applySources();
    if (!loadIssue) save();
    if (rebuild) renderSources(); else updateSourceMeta();
    renderTemplates();
    renderPreview();
    renderNodes();
    renderGroups();
    renderRules();
    renderYaml();
  }
  function scheduleSourceApply() {
    if (sourceDebounce) clearTimeout(sourceDebounce);
    sourceDebounce = setTimeout(function () {
      sourceDebounce = null;
      refreshSourcesUI(false);
    }, 500);
  }
  function flushSourceDebounce() {
    if (sourceDebounce) {
      clearTimeout(sourceDebounce);
      sourceDebounce = null;
      refreshSourcesUI(false);
    }
  }

  // ================================================================== 模板
  function readCustomTemplates() {
    try {
      var raw = localStorage.getItem(TEMPLATES_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function writeCustomTemplates(arr) {
    try { localStorage.setItem(TEMPLATES_KEY, JSON.stringify(arr)); } catch (e) { /* 忽略 */ }
  }
  function snapshotSettings() {
    var s = state.settings || {};
    var out = {};
    ['template', 'dnsScheme', 'hostsOptimize', 'intranetDomains', 'tunEnable', 'tunAutoRoute', 'tunStrictRoute', 'tunBypassLan', 'regionGroupType', 'groupOrder'].forEach(function (k) {
      if (s[k] !== undefined) out[k] = JSON.parse(JSON.stringify(s[k]));
    });
    return out;
  }
  function renderTemplates() {
    var box = $('templates');
    if (!box) return;
    var cur = Core.normalizeTemplate(state.settings && state.settings.template);
    box.innerHTML = Core.TEMPLATES.map(function (tpl) {
      var st = Core.templateStats(state, tpl.id);
      return '<button type="button" class="tpl-option' + (tpl.id === cur ? ' active' : '') + '" data-template="' + tpl.id + '" aria-pressed="' + (tpl.id === cur) + '">' +
        '<span class="tpl-top"><span class="tpl-radio" aria-hidden="true"></span><span class="tpl-stat">' + esc(t('{0} 组 · {1} 规则集', st.groups, st.ruleSets)) + '</span></span>' +
        '<span class="tpl-main"><span class="tpl-name">' + esc(t(tpl.name)) + '</span><span class="tpl-desc">' + esc(t(tpl.desc)) + '</span></span>' +
      '</button>';
    }).join('');
  }
  function applyTemplateById(id) {
    var res = Core.applyTemplate(state, id);
    if (!res.ok) { msg($('generate-msg'), res.error, false); return; }
    if (!loadIssue) save();
    renderAll();
    var tpl = Core.TEMPLATES.filter(function (x) { return x.id === id; })[0];
    if (tpl) msg($('generate-msg'), t('已应用模板：{0}', t(tpl.name)), true);
  }
  function renderTemplateModal() {
    var list = readCustomTemplates();
    var box = $('quick-template-list');
    if (box) {
      box.innerHTML = list.length ? list.map(function (rec) {
        var counts = t('{0} 条规则', Array.isArray(rec.rules) ? rec.rules.length : 0);
        if (Array.isArray(rec.groups) && rec.groups.length) counts += ' · ' + t('{0} 个分组', rec.groups.length);
        return '<div class="tpl-row"><span class="tpl-main"><strong>' + esc(rec.name) + '</strong><small class="tpl-desc">' +
          esc(counts + ' · ' + new Date(rec.createdAt || Date.now()).toLocaleString()) + '</small></span>' +
          '<button type="button" class="btn sm" data-tpl-custom-apply="' + esc(rec.id) + '">' + esc(t('应用')) + '</button>' +
          '<button type="button" class="btn sm danger" data-tpl-custom-del="' + esc(rec.id) + '">' + esc(t('删除')) + '</button></div>';
      }).join('') : '<p class="hint">' + esc(t('还没有保存的模板')) + '</p>';
    }
  }
  function openTemplateModal() {
    renderTemplateModal();
    msg($('quick-template-msg'), '', true);
    openModal('quick-template-modal');
    setTimeout(function () { var inp = $('quick-template-name'); if (inp && inp.focus) inp.focus(); }, 30);
  }
  function applyCustomTemplate(rec) {
    var tpl = Core.normalizeTemplate(rec.settings && rec.settings.template);
    Core.applyTemplate(state, tpl);
    Object.keys(rec.settings || {}).forEach(function (k) {
      if (k === 'template' || k === 'quickSources') return;
      state.settings[k] = JSON.parse(JSON.stringify(rec.settings[k]));
    });
    state.settings.template = tpl;
    // 自定义分组：补齐模板里保存过、当前不存在的分组（重名/保留名跳过）
    if (Array.isArray(rec.groups)) {
      rec.groups.forEach(function (g) {
        if (typeof g !== 'string' || !g || g === Core.ALL_GROUP) return;
        if (state.groups.indexOf(g) !== -1) return;
        if (Core.validateGroupName(g).ok) state.groups.push(g);
      });
    }
    var targets = {};
    Core.ruleTargets(state).forEach(function (n) { targets[n] = true; });
    ['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS', 'GLOBAL'].forEach(function (n) { targets[n] = true; });
    var saved = Array.isArray(rec.rules) ? rec.rules : [];
    var kept = saved.filter(function (r) { return r && (r.type === 'MATCH' || targets[r.target]); });
    if (kept.length) state.rules = kept;
    if (!state.rules.some(function (r) { return r.type === 'MATCH'; })) {
      state.rules.push({ type: 'MATCH', payload: '', target: '默认代理', builtin: true });
    }
    if (!loadIssue) save();
    closeModal('quick-template-modal');
    renderAll();
    toast(t('已应用模板：{0}', rec.name), true);
  }

  // ================================================================== 节点管理
  function filteredNodeList() {
    var q = $('node-search').value.trim().toLowerCase();
    var gf = $('node-group-filter').value;
    var tf = $('node-type-filter').value;
    return state.nodes.filter(function (n) {
      if (gf && n.groupName !== gf) return false;
      if (tf && n.type !== tf) return false;
      if (q && (Core.buildNodeName(n) + ' ' + n.server).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
  }
  function updateBatchBar() {
    var ids = Object.keys(selectedNodeIds).filter(function (id) {
      return state.nodes.some(function (n) { return n.id === id; });
    });
    selectedNodeIds = {};
    ids.forEach(function (id) { selectedNodeIds[id] = true; });
    var n = ids.length;
    var delBtn = $('batch-del-btn');
    if (delBtn) { delBtn.hidden = n === 0; delBtn.textContent = t('删除选中') + (n ? '（' + n + '）' : ''); }
    var info = $('batch-info');
    if (info) info.textContent = n ? t('已选 {0} 个', n) : '';
  }
  // 生成页里的订阅源（已填写链接的）对应的检测结果 / 节点清单
  function urlSources() {
    return ensureSources().filter(function (s) { return s.kind === 'url' && String(s.url || '').trim(); });
  }
  function subCheckByName(name) {
    var list = urlSources();
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      var sub = s.subId ? (state.subscriptions || []).filter(function (x) { return x.id === s.subId; })[0] : null;
      var nm = (sub && sub.name) || s.name || Core.autoSubName(String(s.url || '').trim()) || '';
      if (nm === name && s.check && s.check.url === String(s.url || '').trim()) return s.check;
    }
    return null;
  }
  function subNodeLabel(c) {
    var parts = [c.location || t('未知'), c.server, String(c.port)];
    return parts.join('|');
  }
  function renderSubNodesSection() {
    var sec = $('sub-nodes-section');
    var box = $('sub-node-list');
    if (!sec || !box) return;
    var list = urlSources();
    if (!list.length) { sec.hidden = true; box.innerHTML = ''; return; }
    sec.hidden = false;
    var cntEl = $('sub-nodes-count');
    if (cntEl) cntEl.textContent = t('{0} 个订阅', list.length);
    box.innerHTML = list.map(function (src) {
      var url = String(src.url || '').trim();
      var sub = src.subId ? (state.subscriptions || []).filter(function (x) { return x.id === src.subId; })[0] : null;
      var title = (sub && sub.name) || src.name || Core.autoSubName(url) || url;
      var chk = src.check && src.check.url === url ? src.check : null;
      var cache = subNodesCache[url];
      var badgeHtml = chk
        ? (chk.ok ? '<span class="badge ok">' + esc(t('有效 · {0} 节点', chk.count)) + '</span>'
                  : '<span class="badge warn">' + esc(t('订阅无效')) + '</span>')
        : '<span class="badge">' + esc(t('未检测')) + '</span>';
      var hasNodes = !!(cache && cache.cands && cache.cands.length);
      var open = !!openSubNodes[url] && hasNodes;
      var note = '';
      if (chk && chk.ok) note = '<p class="src-hint ok">' + esc(t('订阅有效：共 {0} 个节点', chk.count) + (chk.types ? '（' + chk.types + '）' : '') + ' · ' + new Date(chk.at).toLocaleTimeString() + (src.converted && src.convertedUrl === url ? ' · ' + t('已导入为本地节点') : '')) + '</p>';
      else if (chk && !chk.ok) note = '<p class="src-hint err">' + esc(chk.error || t('订阅无效')) + '</p>';
      var nodesHtml = '';
      if (open) {
        nodesHtml = '<div class="sub-node-list">' + cache.cands.map(function (c) {
          return '<div class="sub-node-row"><span class="proto proto-' + esc(String(c.type || '').toLowerCase()) + '">' + esc(c.type || '') + '</span><span class="nm" title="' + esc(subNodeLabel(c)) + '">' + esc(subNodeLabel(c)) + '</span></div>';
        }).join('') + '</div>';
      }
      return '<div class="sub-card">' +
        '<div class="sub-card-head"><strong class="sub-card-name">' + esc(title) + '</strong>' + badgeHtml +
        '<span class="sub-card-actions">' +
          '<button type="button" class="btn sm" data-subcheck="' + esc(src.id) + '"' + (src.checking ? ' disabled' : '') + '>' + esc(src.checking ? t('检测中…') : t('检测')) + '</button>' +
          (hasNodes ? '<button type="button" class="btn sm ghost" data-subtoggle="' + esc(url) + '">' + esc(open ? t('收起节点') : t('查看节点')) + '</button>' : '') +
        '</span></div>' +
        '<div class="sub-card-url">' + esc(url) + '</div>' + note + nodesHtml +
        '</div>';
    }).join('');
  }
  function renderNodes() {
    renderSubNodesSection();
    var list = filteredNodeList();
    $('node-count').textContent = t('共 {0} 个节点', state.nodes.length) + (list.length !== state.nodes.length ? t('，筛选后 {0} 个', list.length) : '');
    $('node-empty').style.display = state.nodes.length ? 'none' : 'flex';
    $('node-list').innerHTML = list.map(function (n) {
      var name = Core.buildNodeName(n);
      var order = state.nodes.indexOf(n) + 1;
      var proto = String(n.type || '').toLowerCase();
      var origin = '';
      if (n.quickSourceId) origin = '<span class="node-origin">' + esc(t('粘贴源')) + '</span>';
      else if (n.originSubUrl) origin = '<span class="node-origin">' + esc(t('订阅导入')) + '</span>';
      return '<div class="node-row" data-node-id="' + esc(n.id) + '">' +
        '<input type="checkbox" class="node-check" data-id="' + esc(n.id) + '"' + (selectedNodeIds[n.id] ? ' checked' : '') + ' aria-label="' + esc(t('选择')) + '">' +
        '<span class="proto proto-' + esc(proto) + '">' + esc(n.type || '') + '</span>' +
        origin +
        '<strong class="node-name" title="' + esc(name) + '">' + esc(name) + '</strong>' +
        '<span class="node-order">#' + order + '</span>' +
        '<div class="node-actions">' +
          '<button type="button" class="icon-btn xs" data-act="up" data-id="' + esc(n.id) + '" title="' + esc(t('上移')) + '" aria-label="' + esc(t('上移')) + '"' + (order === 1 ? ' disabled' : '') + '>↑</button>' +
          '<button type="button" class="icon-btn xs" data-act="down" data-id="' + esc(n.id) + '" title="' + esc(t('下移')) + '" aria-label="' + esc(t('下移')) + '"' + (order === state.nodes.length ? ' disabled' : '') + '>↓</button>' +
          '<button type="button" class="btn sm" data-act="link" data-id="' + esc(n.id) + '">' + esc(t('复制链接')) + '</button>' +
          '<button type="button" class="btn sm" data-act="edit" data-id="' + esc(n.id) + '">' + esc(t('编辑')) + '</button>' +
          '<button type="button" class="btn sm danger" data-act="del" data-id="' + esc(n.id) + '">' + esc(t('删除')) + '</button>' +
        '</div>' +
      '</div>';
    }).join('');
    var gf = $('node-group-filter');
    var cur = gf.value;
    gf.innerHTML = '<option value="">' + esc(t('全部分组')) + '</option>' + Core.listGroups(state).map(function (g) {
      return '<option value="' + esc(g.name) + '"' + (g.name === cur ? ' selected' : '') + '>' + esc(g.name) + ' (' + g.count + ')</option>';
    }).join('');
    updateBatchBar();
    renderSubGroupSelect();
  }
  function renderSubGroupSelect() {
    var sel = $('sub-content-group');
    if (!sel) return;
    var cur = sel.value;
    var names = Core.listGroups(state).map(function (g) { return g.name; });
    sel.innerHTML = names.map(function (n) {
      return '<option value="' + esc(n) + '"' + (n === cur ? ' selected' : '') + '>' + esc(n) + '</option>';
    }).join('') + '<option value="__new__"' + (cur === '__new__' ? ' selected' : '') + '>＋ ' + esc(t('新建分组…')) + '</option>';
    if (cur && cur !== '__new__' && names.indexOf(cur) === -1) sel.value = Core.ALL_GROUP;
    var nw = $('sub-content-group-new');
    if (nw) nw.hidden = sel.value !== '__new__';
  }
  function importTargetGroup() {
    var sel = $('sub-content-group');
    if (!sel) return Core.ALL_GROUP;
    if (sel.value === '__new__') {
      var v = $('sub-content-group-new').value.trim();
      return v || Core.ALL_GROUP;
    }
    return sel.value || Core.ALL_GROUP;
  }
  function groupNames() { return Core.listGroups(state).map(function (g) { return g.name; }); }
  function getGroupValue() {
    var sel = $('f-group-select');
    if (!sel) return '';
    if (sel.value === '__new__') return $('f-group-new').value.trim();
    return sel.value || '';
  }
  function setGroupValue(name) {
    var names = groupNames();
    var sel = $('f-group-select');
    var input = $('f-group-new');
    if (!sel || !input) return;
    if (name && names.indexOf(name) !== -1) {
      sel.value = name; input.style.display = 'none';
    } else if (name) {
      sel.value = '__new__'; input.style.display = ''; input.value = name;
    } else {
      sel.value = names.indexOf(Core.ALL_GROUP) !== -1 ? Core.ALL_GROUP : (names[0] || '__new__');
      input.style.display = sel.value === '__new__' ? '' : 'none';
      if (sel.value !== '__new__') input.value = '';
    }
  }
  function renderGroupSelect() {
    var sel = $('f-group-select');
    if (!sel) return;
    var cur = getGroupValue();
    sel.innerHTML = groupNames().map(function (n) {
      return '<option value="' + esc(n) + '">' + esc(n) + '</option>';
    }).join('') + '<option value="__new__">＋ ' + esc(t('新建分组…')) + '</option>';
    setGroupValue(cur || Core.ALL_GROUP);
  }

  // ---------------------------------------------------------------- 节点表单
  function collectNodeFromForm() {
    var details = {};
    var uuid = $('f-uuid').value.trim();
    var password = $('f-password').value.trim();
    if (uuid) details.uuid = uuid;
    if (password) details.password = password;
    var method = $('f-method').value.trim();
    if (method) { details.method = method; details.cipher = method; }
    var network = $('f-network').value;
    if (network) details.network = network;
    if ($('f-tls').checked) details.tls = true;
    var servername = $('f-servername').value.trim();
    if (servername) details.servername = servername;
    var flow = $('f-flow').value.trim();
    if (flow) details.flow = flow;
    var fp = $('f-fp').value.trim();
    if (fp) details.clientFingerprint = fp;
    var pbk = $('f-pbk').value.trim();
    if (pbk) details.realityPublicKey = pbk;
    var sid = $('f-sid').value.trim();
    if (sid) details.realityShortId = sid;
    var alpn = $('f-alpn').value.trim();
    if (alpn) details.alpn = alpn.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if ($('f-skip').checked) details.skipCertVerify = true;
    var thost = $('f-thost').value.trim();
    if (thost) details.transportHost = thost;
    var tpath = $('f-tpath').value.trim();
    if (tpath) details.transportPath = tpath;
    var tmode = $('f-tmode').value.trim();
    if (tmode) details.transportMode = tmode;
    return {
      id: editingNodeId || undefined,
      groupName: getGroupValue(),
      location: $('f-location').value.trim(),
      server: $('f-server').value.trim(),
      port: parseInt($('f-port').value, 10),
      type: $('f-type').value,
      suffix: $('f-suffix').value.trim() || undefined,
      details: details
    };
  }
  function fillForm(n) {
    var d = n.details || {};
    setGroupValue(n.groupName || Core.ALL_GROUP);
    $('f-location').value = n.location || '';
    $('f-server').value = n.server || '';
    $('f-port').value = n.port || '';
    $('f-type').value = n.type || 'vless';
    $('f-suffix').value = n.suffix || '';
    $('f-uuid').value = d.uuid || '';
    $('f-password').value = d.password || '';
    $('f-method').value = d.method || d.cipher || '';
    $('f-network').value = d.network || 'tcp';
    $('f-tls').checked = !!d.tls;
    $('f-servername').value = d.servername || d.sni || '';
    $('f-flow').value = d.flow || '';
    $('f-fp').value = d.clientFingerprint || d.fingerprint || '';
    $('f-pbk').value = d.realityPublicKey || '';
    $('f-sid').value = d.realityShortId || '';
    var alpnVal = d.alpn;
    if (typeof alpnVal === 'string') alpnVal = alpnVal.split(',');
    if (!Array.isArray(alpnVal)) alpnVal = [];
    $('f-alpn').value = alpnVal.map(function (s) { return String(s).trim(); }).filter(function (s) { return s && s !== '[object Object]'; }).join(',');
    $('f-skip').checked = !!d.skipCertVerify;
    $('f-thost').value = d.transportHost || '';
    $('f-tpath').value = d.transportPath || '';
    $('f-tmode').value = d.transportMode || d.xhttpMode || '';
  }
  function setNodeModalTab(which) {
    var manual = which !== 'import';
    var tm = $('nm-tab-manual'), ti = $('nm-tab-import');
    var pm = $('nm-pane-manual'), pi = $('nm-pane-import');
    if (tm) { tm.classList.toggle('active', manual); tm.setAttribute('aria-selected', manual); }
    if (ti) { ti.classList.toggle('active', !manual); ti.setAttribute('aria-selected', !manual); }
    if (pm) pm.hidden = !manual;
    if (pi) pi.hidden = manual;
  }
  function openNodeModal(node) {
    editingNodeId = node ? node.id : null;
    $('node-modal-title').textContent = node ? t('编辑节点') : t('添加节点');
    $('save-node-btn').textContent = node ? t('保存修改') : t('保存节点');
    var pm = $('parse-msg');
    if (pm) { pm.textContent = ''; pm.className = 'msg'; }
    // 清空上一次的订阅解析/检测结果，避免残留候选或摘要
    subCandidates = [];
    subPending = null;
    subDetectSeq++;
    if ($('sub-content')) $('sub-content').value = '';
    if ($('sub-candidates')) $('sub-candidates').innerHTML = '';
    if ($('sub-msg')) { $('sub-msg').textContent = ''; $('sub-msg').className = 'msg'; }
    setNodeModalTab('manual');
    renderGroupSelect();
    fillForm(node || { details: {} });
    openModal('node-modal');
    setTimeout(function () {
      var first = node ? $('f-location') : $('link-input');
      if (first && first.focus) first.focus();
    }, 30);
  }
  var modalHistoryPushed = false;
  function hideModalEl(id) {
    var m = $(id);
    if (m) m.hidden = true;
    if (!document.querySelector('.modal-mask:not([hidden])')) document.body.classList.remove('modal-open');
  }
  function openModal(id) {
    var m = $(id);
    if (!m) return;
    var wasHidden = m.hidden;
    m.hidden = false;
    document.body.classList.add('modal-open');
    // 移动端硬件返回键 / 浏览器返回键：弹窗打开时先关闭弹窗，而不是直接退出应用或离开页面
    if (wasHidden && !modalHistoryPushed) {
      modalHistoryPushed = true;
      try { history.pushState({ modal: id }, ''); } catch (e) { /* 忽略 */ }
    }
  }
  function closeModal(id, fromHistory) {
    hideModalEl(id);
    if (modalHistoryPushed && !document.querySelector('.modal-mask:not([hidden])')) {
      modalHistoryPushed = false;
      if (!fromHistory) { try { history.back(); } catch (e) { /* 忽略 */ } }
    }
  }
  window.addEventListener('popstate', function () {
    modalHistoryPushed = false;
    document.querySelectorAll('.modal-mask').forEach(function (m) { m.hidden = true; });
    document.body.classList.remove('modal-open');
  });
  function closeAllModals() {
    document.querySelectorAll('.modal-mask').forEach(function (m) { m.hidden = true; });
    document.body.classList.remove('modal-open');
    if (modalHistoryPushed) { modalHistoryPushed = false; try { history.back(); } catch (e) { /* 忽略 */ } }
  }

  function importCandidates(cands, parseErrs, out) {
    var added = 0, dupCount = 0, suffixCount = 0, skipped = (parseErrs || []).slice();
    cands.forEach(function (c) {
      var res = Core.addNode(state, {
        groupName: c.groupName || Core.ALL_GROUP, location: c.location || t('未知'),
        type: c.type, server: c.server, port: c.port, details: c.details,
        quickSourceId: c.quickSourceId, originSubUrl: c.originSubUrl
      });
      if (res.ok) { added++; if (res.suffixed) suffixCount++; } else if (res.dup) dupCount++; else skipped.push(res.error);
    });
    save(); renderAll();
    var m = t('导入完成：成功 {0} 条', added);
    if (dupCount) m += t('，{0} 个节点重复没有导入', dupCount);
    if (suffixCount) m += t('，{0} 个同名节点已自动添加协议后缀', suffixCount);
    if (skipped.length) m += t('，跳过 {0} 条（{1}）', skipped.length, skipped[0]);
    msg(out, m, added > 0);
    if (added > 0) closeModal('node-modal');
  }
  function onParse() {
    var text = $('link-input').value.trim();
    var out = $('parse-msg');
    if (!text) { msg(out, t('请先粘贴分享链接'), false); return; }
    var lines = text.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
    var first = lines[0] || '';
    // 链接被复制时折行成多行（后续行不含 ://）时，拼回完整链接再解析
    if (lines.length > 1 && first.indexOf('://') !== -1 && lines.slice(1).join('').indexOf('://') === -1) first = lines.join('');
    var linkLines = lines.filter(function (l) { return l.indexOf('://') !== -1; });
    if (linkLines.length >= 2) {
      var bgroup = getGroupValue() || Core.ALL_GROUP;
      var bcands = [], berrs = [];
      linkLines.forEach(function (line) {
        var p = Core.parseShareLink(line);
        if (!p.ok) { berrs.push(p.error); return; }
        bcands.push({ type: p.type, server: p.server, port: p.port, details: p.details, groupName: bgroup, location: p.suggestedLocation || '' });
      });
      if (!bcands.length) { msg(out, berrs[0] || t('没有解析到任何节点'), false); return; }
      $('link-input').value = '';
      importCandidates(bcands, berrs, out);
      return;
    }
    var r = Core.parseShareLink(first);
    if (!r.ok) { msg(out, r.error, false); return; }
    fillForm({ groupName: Core.ALL_GROUP, location: r.suggestedLocation || '', server: r.server, port: r.port, type: r.type, details: r.details });
    msg(out, t('已解析：{0} / {1}:{2}。{3} 已默认放入「全部节点」分组，请确认后保存。', r.type, r.server, r.port, r.locationNote || ''), true);
  }
  function onSaveNode() {
    var out = $('parse-msg');
    var node = collectNodeFromForm();
    if (!node.groupName) { msg(out, t('请填分组名（可先新建分组，或直接输入新分组名）'), false); return; }
    if (node.groupName !== Core.ALL_GROUP) {
      var gv = Core.validateGroupName(node.groupName);
      if (!gv.ok) { msg(out, gv.error, false); return; }
      node.groupName = gv.name;
    }
    if (!node.location) { msg(out, t('请填地点名（建议用国家/地区名，如 日本、美国）'), false); return; }
    if (!node.server || !node.port) { msg(out, t('请填服务器地址和端口'), false); return; }
    if (editingNodeId) {
      var idx = state.nodes.findIndex(function (n) { return n.id === editingNodeId; });
      if (idx === -1) { msg(out, t('要编辑的节点不存在'), false); return; }
      var others = state.nodes.filter(function (n) { return n.id !== editingNodeId; });
      var dup = others.some(function (n) { return Core.buildNodeName(n) === Core.buildNodeName(node); });
      if (dup) { msg(out, t('节点名重复：{0}', Core.buildNodeName(node)), false); return; }
      var idDup = others.some(function (n) { return n.groupName === node.groupName && Core.nodeIdentity(n) === Core.nodeIdentity(node); });
      if (idDup) { msg(out, t('节点重复：该分组里已有相同节点'), false); return; }
      node.id = editingNodeId;
      // 编辑节点时保留来源关联（粘贴源 / 订阅导入），避免之后删除来源时漏删或来源徽章计数不同步
      if (state.nodes[idx].quickSourceId) node.quickSourceId = state.nodes[idx].quickSourceId;
      if (state.nodes[idx].originSubUrl) node.originSubUrl = state.nodes[idx].originSubUrl;
      state.nodes[idx] = node;
      if (state.groups.indexOf(node.groupName) === -1) state.groups.push(node.groupName);
      editingNodeId = null;
      $('save-node-btn').textContent = t('保存节点');
      msg(out, t('已更新节点：{0}', Core.buildNodeName(node)), true);
    } else {
      var res = Core.addNode(state, node);
      if (!res.ok) { msg(out, res.error, false); return; }
      msg(out, t('已添加节点：{0}', res.node.name), true);
    }
    save();
    closeModal('node-modal');
    renderAll();
  }

  // ================================================================== 分组与规则
  function renderGroups() {
    var box = $('policy-list');
    if (box) {
      var policyHtml = Core.POLICY_GROUPS.map(function (pg) {
        var members = Core.policyGroupMembers(state, pg.name);
        var open = !!openPolicy[pg.name];
        return '<div class="entity-card">' +
          '<div class="entity-head">' +
            '<div class="entity-title"><span class="gicon" aria-hidden="true">' + groupIconHtml(pg.name) + '</span><strong>' + esc(pg.name) + '</strong><span class="badge">' + esc(t('{0} 个节点', members.length)) + '</span></div>' +
            '<div class="entity-actions"><button type="button" class="btn sm ghost" data-pact="view" data-name="' + esc(pg.name) + '">' + esc(open ? t('收起') : t('查看节点')) + '</button></div>' +
          '</div>' +
          (open ? '<div class="member-list">' + (members.length ? members.map(function (n) { return '<span class="node-chip">' + esc(Core.buildNodeName(n)) + '</span>'; }).join('') : '<span class="hint">' + esc(t('暂无节点')) + '</span>') + '</div>' : '') +
        '</div>';
      }).join('');
      var subHtml = Core.subscriptionGroupNames(state).map(function (name) {
        return '<div class="entity-card"><div class="entity-head"><div class="entity-title"><span class="gicon" aria-hidden="true">🔗</span><strong>' + esc(name) + '</strong><span class="badge info">' + esc(t('订阅分组')) + '</span></div></div>' +
          '<p class="hint">' + esc(t('节点由该订阅提供，导出配置后在客户端里加载；订阅改名或删除后此分组随之变化。')) + '</p></div>';
      }).join('');
      box.innerHTML = policyHtml + subHtml;
    }
    var groups = Core.listGroups(state).filter(function (g) { return g.custom; });
    var ge = $('group-empty');
    if (ge) ge.style.display = groups.length ? 'none' : 'flex';
    var gl = $('group-list');
    if (gl) {
      gl.innerHTML = groups.map(function (g) {
        var targets = Core.listGroups(state).filter(function (x) { return x.name !== g.name; }).map(function (x) {
          return '<option value="' + esc(x.name) + '">' + esc(x.name) + '</option>';
        }).join('');
        return '<div class="entity-card">' +
          '<div class="entity-head">' +
            '<div class="entity-title"><span class="gicon" aria-hidden="true">📁</span><strong>' + esc(g.name) + '</strong><span class="badge">' + esc(t('{0} 个节点', g.count)) + '</span></div>' +
            '<div class="entity-actions" data-view="btns">' +
              '<button type="button" class="btn sm ghost" data-gact="rename" data-name="' + esc(g.name) + '">' + esc(t('重命名')) + '</button>' +
              (g.count > 0 ? '<button type="button" class="btn sm ghost" data-gact="move" data-name="' + esc(g.name) + '">' + esc(t('移动节点')) + '</button>' : '') +
              '<button type="button" class="btn sm danger" data-gact="del" data-name="' + esc(g.name) + '">' + esc(t('删除')) + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="entity-form" data-view="edit" style="display:none">' +
            '<input type="text" data-field="rename" value="' + esc(g.name) + '" aria-label="' + esc(t('重命名')) + '">' +
            '<button type="button" class="btn sm primary" data-gact="save-rename" data-name="' + esc(g.name) + '">' + esc(t('保存')) + '</button>' +
            '<button type="button" class="btn sm ghost" data-gact="cancel" data-name="' + esc(g.name) + '">' + esc(t('取消')) + '</button>' +
          '</div>' +
          '<div class="entity-form" data-view="move" style="display:none">' +
            '<label class="muted">' + esc(t('移动到分组：')) + '</label><select data-field="move-target">' + targets + '</select>' +
            '<button type="button" class="btn sm primary" data-gact="save-move" data-name="' + esc(g.name) + '">' + esc(t('确认移动')) + '</button>' +
            '<button type="button" class="btn sm ghost" data-gact="cancel" data-name="' + esc(g.name) + '">' + esc(t('取消')) + '</button>' +
          '</div>' +
        '</div>';
      }).join('');
    }
    renderGroupSelect();
  }
  function ruleText(r) {
    if (r.type === 'MATCH') return 'MATCH';
    return r.type + ',' + r.payload + (r.noResolve ? ' · no-resolve' : '');
  }
  // 行内可编辑字段按内容估算 ch 宽度（中文按约 1.9 个字符宽），保持名称/标签紧凑又看得全
  function ruleFieldWidth(text, min, max) {
    var w = 0;
    String(text || '').split('').forEach(function (c) { w += c.charCodeAt(0) > 0x2e7f ? 1.9 : 1; });
    return Math.max(min, Math.min(max, Math.ceil(w + 3.5))) + 'ch';
  }
  // 规则卡片标签配色：参考 SubBoost 的浅底半透明 + 同色描边/文字徽章风格
  var RULE_TARGET_TONES = {
    'DIRECT': 'green', '直连': 'green', '🇨🇳 直连 | IPv4优先': 'green', '🇨🇳 直连 | IPv6优先': 'green',
    'REJECT': 'red', 'REJECT-DROP': 'red', 'PASS': 'amber', 'GLOBAL': 'amber',
    '默认代理': 'blue', '手动选择': 'blue', 'AdBlock': 'amber', 'AI': 'violet',
    'YouTube': 'red', 'Netflix': 'red', 'TikTok': 'red', 'Twitter': 'blue', 'Meta': 'blue',
    'Google': 'blue', 'Microsoft': 'blue', 'Telegram': 'blue', 'FCM': 'teal', 'Steam': 'teal',
    'Crypto': 'amber', 'GitHub': 'slate', 'Apple': 'slate', '其他节点': 'teal'
  };
  var RULE_TAG_TONES = {
    '局域网': 'green', '国内直连': 'green', '广告': 'amber', '兜底': 'amber', 'AI': 'violet',
    '视频': 'red', '通讯': 'blue', '社交': 'blue', '游戏': 'teal', '开发': 'slate', '金融': 'amber',
    '境外': 'blue', '全局': 'red', 'Google': 'blue', '微软': 'blue', '苹果': 'slate', '短视频': 'red',
    '域名': 'teal', 'IP': 'teal', '逻辑': 'slate', '自定义': 'slate', '订阅': 'teal'
  };
  function ruleTone(map, name) {
    var s = String(name || '');
    if (map[s]) return map[s];
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return ['blue', 'green', 'amber', 'violet', 'teal'][h % 5];
  }
  function ruleTargetTone(name) { return ruleTone(RULE_TARGET_TONES, name); }
  function ruleTagTone(tag) { return ruleTone(RULE_TAG_TONES, tag); }
  function renderRules() {
    var targets = Core.ruleTargets(state);
    var box = $('rule-list');
    if (!box) return;
    var total = state.rules.length;
    var seenMatch = false;
    box.innerHTML = state.rules.map(function (r, i) {
      var opts = targets.map(function (tg) {
        return '<option value="' + esc(tg) + '"' + (tg === r.target ? ' selected' : '') + '>' + esc(tg) + '</option>';
      }).join('');
      var info = Core.ruleDisplayInfo(r);
      var afterMatch = seenMatch;
      if (r.type === 'MATCH') seenMatch = true;
      // 所有规则（含默认内置规则）都可自由调整：名称、应用标签、目标策略组、顺序与删除
      var nameHtml = '<input class="rule-name rule-name-input" data-idx="' + i + '" value="' + esc(info.name) + '" style="width:' + ruleFieldWidth(info.name, 6, 30) + '" aria-label="' + esc(t('规则名称（可选）')) + '" maxlength="40">';
      var tagHtml = '<input class="rule-tag rule-tag-input tone-' + ruleTagTone(info.tag) + '" data-idx="' + i + '" value="' + esc(info.tag) + '" aria-label="' + esc(t('应用标签')) + '" maxlength="24">';
      var targetCtl = '<span class="rule-target-tag tone-' + ruleTargetTone(r.target) + '"><select class="rule-target-sel" data-idx="' + i + '" aria-label="' + esc(t('目标策略组')) + '">' + opts + '</select></span>';
      var orderCtl = '<input class="rule-order-input" data-idx="' + i + '" type="number" inputmode="numeric" min="1" max="' + total + '" step="1" value="' + (i + 1) + '" aria-label="' + esc(t('顺序')) + '" title="' + esc(t('输入顺序号后按回车快速调整（1 在最前）')) + '">';
      var orderBtns = '<span class="rule-order-btns">' +
        '<button type="button" class="icon-btn xs" data-ract="up" data-idx="' + i + '" title="' + esc(t('上移')) + '" aria-label="' + esc(t('上移')) + '"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
        '<button type="button" class="icon-btn xs" data-ract="down" data-idx="' + i + '" title="' + esc(t('下移')) + '" aria-label="' + esc(t('下移')) + '"' + (i === total - 1 ? ' disabled' : '') + '>↓</button>' +
      '</span>';
      var delBtn = '<button type="button" class="icon-btn xs danger rule-del-btn" data-ract="del" data-idx="' + i + '" title="' + esc(t('删除')) + '" aria-label="' + esc(t('删除')) + '">✕</button>';
      return '<div class="rule-item' + (afterMatch ? ' after-match' : '') + '" data-rule-idx="' + i + '">' +
        '<div class="rule-info">' +
          '<div class="rule-head">' + nameHtml + tagHtml + '</div>' +
          '<code class="rule-text">' + esc(ruleText(r)) + '</code>' +
        '</div>' +
        '<div class="rule-side">' +
          '<div class="rule-target">' + targetCtl + '</div>' +
          '<div class="rule-order"><span class="rule-order-label">' + esc(t('顺序')) + '</span>' + orderCtl + orderBtns + '</div>' +
          delBtn +
        '</div>' +
      '</div>';
    }).join('');
    var warn = $('rule-warn');
    if (warn) {
      var after = Core.countRulesAfterMatch(state.rules);
      if (after > 0) {
        warn.textContent = t('MATCH 之后有 {0} 条规则不会生效，请用 ↑ 移到 MATCH 之前（导出时会自动忽略 MATCH 之后的规则）', after);
        warn.hidden = false;
      } else { warn.textContent = ''; warn.hidden = true; }
    }
    var rp = $('rule-provider');
    if (rp) {
      rp.innerHTML = Core.RULE_PROVIDERS.map(function (p) { return '<option value="' + esc(p) + '">' + esc(p) + '</option>'; }).join('');
    }
    var rt = $('rule-target');
    if (rt) {
      var cur = rt.value;
      rt.innerHTML = targets.map(function (tg) { return '<option value="' + esc(tg) + '">' + esc(tg) + '</option>'; }).join('');
      if (cur && targets.indexOf(cur) !== -1) rt.value = cur;
    }
    applyI18n(box);
  }
  function syncRuleType() {
    var ty = $('rule-type').value;
    $('rule-provider-row').style.display = ty === 'RULE-SET' ? '' : 'none';
    $('rule-payload-row').style.display = (ty === 'RULE-SET' || ty === 'MATCH') ? 'none' : '';
  }
  function refreshPreviewOnly() {
    renderPreview();
    renderYaml();
  }

  // ================================================================== 总渲染
  function renderAll() {
    renderSources();
    renderTemplates();
    renderPreview();
    renderNodes();
    renderGroups();
    renderRules();
    renderYaml();
    applyPreviewView();
    applyI18n();
  }

  // ================================================================== 订阅余量（subscription-userinfo）
  // 客户端只在订阅响应头带 subscription-userinfo 时显示已用/总流量与到期时间。
  // 本工具聚合多个源订阅重新分发，所以：拉取源订阅时采集 → 合并 → 生成链接时带上 →
  // Worker 回写响应头。源订阅本身不带该头（或仅粘贴内容/本地文件导入）时无法凭空生成。
  function humanBytes(n) {
    if (!isFinite(n) || n <= 0) return '0 B';
    var units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    var i = Math.max(0, Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024))));
    var v = n / Math.pow(1024, i);
    return (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)) + ' ' + units[i];
  }
  function quotaText(q) {
    if (!q) return '';
    var used = (q.upload || 0) + (q.download || 0);
    var parts = [q.total ? humanBytes(used) + ' / ' + humanBytes(q.total) : humanBytes(used)];
    if (q.expire) {
      var d = new Date(q.expire * 1000);
      if (!isNaN(d.getTime())) parts.push(t('到期 {0}', d.toLocaleDateString()));
    }
    return parts.join(' · ');
  }
  function recordSubUserinfo(url, raw) {
    var norm = Core.normalizeUserinfo(raw);
    if (!norm || !url) return;
    if (!state.settings.subQuota || typeof state.settings.subQuota !== 'object') state.settings.subQuota = {};
    if (state.settings.subQuota[url] === norm) return;
    // 只保留最近 50 条，避免反复导入订阅后本地存储无限增长
    var keys = Object.keys(state.settings.subQuota);
    if (keys.length >= 50) delete state.settings.subQuota[keys[0]];
    state.settings.subQuota[url] = norm;
    save();
    try { if ($('sources')) updateSourceMeta(); } catch (e) { /* 界面尚未就绪时忽略 */ }
  }
  function currentSourceUrls() {
    var urls = [];
    (state.settings.quickSources || []).forEach(function (s) {
      if (s && s.kind === 'url' && s.url) urls.push(String(s.url).trim());
    });
    (state.subscriptions || []).forEach(function (s) { if (s && s.url) urls.push(String(s.url).trim()); });
    if (subPending && subPending.url) urls.push(String(subPending.url).trim());
    return urls.filter(function (u, i) { return u && urls.indexOf(u) === i; });
  }
  function subscriptionQuota() {
    var map = state.settings.subQuota || {};
    var items = currentSourceUrls().map(function (u) { return map[u]; }).filter(Boolean);
    return Core.mergeUserinfo(items);
  }
  function quotaQuery() {
    var s = Core.formatUserinfo(subscriptionQuota());
    return s ? 'u=' + encodeURIComponent(s) : '';
  }
  // 当前配置实际引用的源订阅地址（短链动态读取余量时使用，服务器只拿到加密后的列表）
  function quotaSourceUrls() { return currentSourceUrls().slice(0, 6); }
  // 网页版轻量探测单个订阅的用量统计：只取响应头，不下载订阅正文。
  function probeSubQuota(url) {
    if (!/^https?:$/i.test(location.protocol) || !location.origin || location.origin === 'null') return Promise.resolve('');
    return fetch('/api/sub-quota?url=' + encodeURIComponent(url), {
      headers: { 'X-Requested-With': 'node-yml-config-tool' }
    }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return j && j.userinfo ? Core.normalizeUserinfo(j.userinfo) : ''; })
      .catch(function () { return ''; });
  }
  function refreshQuotas(urls, force) {
    var list = (urls || quotaSourceUrls()).slice(0, 6);
    if (!list.length) return Promise.resolve([]);
    var last = Number((state.settings && state.settings.subQuotaAt) || 0);
    if (!force && Date.now() - last < 10 * 60 * 1000) return Promise.resolve([]);
    return Promise.all(list.map(probeSubQuota)).then(function (res) {
      res.forEach(function (v, i) { if (v) recordSubUserinfo(list[i], v); });
      if (state.settings) { state.settings.subQuotaAt = Date.now(); save(); }
      return res;
    }, function () { return []; });
  }
  // 与短链正文用同一把密钥、独立 IV 加密「余量来源订阅 URL 列表」，服务器只存密文。
  function encryptQuotaSources(cryptoObj, keyBytes, urls) {
    if (!urls || !urls.length) return Promise.resolve('');
    return gzipBytes(new TextEncoder().encode(JSON.stringify(urls))).then(function (gz) {
      if (!gz) return '';
      var iv = new Uint8Array(12); cryptoObj.getRandomValues(iv);
      return cryptoObj.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt'])
        .then(function (key) { return cryptoObj.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, gz); })
        .then(function (ctBuf) {
          var ct = new Uint8Array(ctBuf);
          var all = new Uint8Array(12 + ct.length);
          all.set(iv, 0); all.set(ct, 12);
          return 'e' + b64urlFromBytes(all);
        });
    }).catch(function () { return ''; });
  }

  // ================================================================== 订阅链接（短链优先）
  function b64urlFromBytes(bytes) {
    var chunks = [];
    for (var i = 0; i < bytes.length; i += 0x8000) {
      chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + 0x8000, bytes.length))));
    }
    return btoa(chunks.join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function gzipBytes(bytes) {
    if (typeof CompressionStream !== 'function') return Promise.resolve(null);
    var cs = new CompressionStream('gzip');
    var writer = cs.writable.getWriter();
    writer.write(bytes);
    writer.close();
    return new Response(cs.readable).arrayBuffer().then(function (buf) { return new Uint8Array(buf); });
  }
  function buildSubscriptionLink(yaml) {
    return new Promise(function (resolve, reject) {
      if (!/^https?:$/.test(location.protocol) || !location.origin || location.origin === 'null') {
        reject(new Error(t('订阅链接需要部署到网页版（Cloudflare Workers）后使用')));
        return;
      }
      var bytes = new TextEncoder().encode(yaml);
      var q = quotaQuery();
      gzipBytes(bytes).then(function (gz) {
        if (!gz) { resolve(location.origin + '/api/sub?c=p' + b64urlFromBytes(bytes) + (q ? '&' + q : '')); return; }
        resolve(location.origin + '/api/sub?c=g' + b64urlFromBytes(gz) + (q ? '&' + q : ''));
      }).catch(reject);
    });
  }
  function buildShortSubscriptionLink(yaml) {
    return new Promise(function (resolve, reject) {
      if (!/^https?:$/.test(location.protocol) || !location.origin || location.origin === 'null') {
        reject(new Error(t('订阅链接需要部署到网页版（Cloudflare Workers）后使用')));
        return;
      }
      var cryptoObj = window.crypto || (typeof crypto !== 'undefined' ? crypto : null);
      if (typeof CompressionStream !== 'function' || !cryptoObj || !cryptoObj.subtle || !cryptoObj.getRandomValues) {
        reject(new Error(t('当前浏览器不支持生成短链接')));
        return;
      }
      var bytes = new TextEncoder().encode(yaml);
      var q = quotaQuery();
      gzipBytes(bytes).then(function (gz) {
        var keyBytes = new Uint8Array(32); cryptoObj.getRandomValues(keyBytes);
        var iv = new Uint8Array(12); cryptoObj.getRandomValues(iv);
        return cryptoObj.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt']).then(function (key) {
          return cryptoObj.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, gz);
        }).then(function (ctBuf) {
          var ct = new Uint8Array(ctBuf);
          var all = new Uint8Array(12 + ct.length);
          all.set(iv, 0); all.set(ct, 12);
          var payload = 'e' + b64urlFromBytes(all);
          if (payload.length > 110000) {
            var tooLarge = new Error(t('配置过大，无法生成短链接，请改用「下载配置」'));
            tooLarge.tooLarge = true;
            throw tooLarge;
          }
          return encryptQuotaSources(cryptoObj, keyBytes, quotaSourceUrls()).then(function (f) {
            var params = [];
            if (q) params.push(q);
            if (f) params.push('f=' + encodeURIComponent(f));
            return fetch(location.origin + '/api/sub' + (params.length ? '?' + params.join('&') : ''), {
              method: 'POST',
              headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
              body: payload
            });
          }).then(function (resp) {
            if (!resp.ok) throw new Error('HTTP ' + resp.status);
            return resp.json();
          }).then(function (j) {
            if (!j || !j.id) throw new Error('bad response');
            return { url: location.origin + '/s/' + encodeURIComponent(j.id) + '?k=' + b64urlFromBytes(keyBytes), mode: 'short' };
          });
        });
      }).then(resolve).catch(reject);
    });
  }
  function showSubModal(url, mode) {
    $('quick-sub-url').value = url;
    var note = $('quick-sub-note');
    if (note) {
      note.textContent = mode === 'short'
        ? t('短链接已生成：配置加密后暂存在 Cloudflare 存储（90 天内有效），密钥放在链接参数中；服务器不保存明文。')
        : t('内嵌长链接已生成：配置压缩在链接中，服务器不保存数据；当前站点未启用短链接存储。');
    }
    var quotaEl = $('quick-sub-quota');
    if (quotaEl) {
      var qText = quotaText(subscriptionQuota());
      quotaEl.hidden = false;
      if (qText) {
        quotaEl.className = 'msg ok';
        quotaEl.textContent = t('订阅余量：{0}（客户端更新订阅时实时读取源订阅用量，无需重新生成链接）', qText);
      } else {
        quotaEl.className = 'msg';
        quotaEl.textContent = t('暂未读到源订阅用量统计（subscription-userinfo）：客户端更新订阅时会自动重试；仅粘贴内容或本地文件导入时无法提供。');
      }
    }
    var subMsg = $('quick-sub-msg');
    if (subMsg) {
      var longWarn = mode !== 'short' && url.length > 8000;
      subMsg.textContent = mode === 'short'
        ? t('导入失败（TLS / 握手错误）时：先关闭客户端代理 / VPN 再导入，或用浏览器打开链接下载配置后从本地导入。')
        : (longWarn ? t('节点较多，订阅链接较长；如客户端无法拉取请改用下载配置') : '');
      subMsg.className = 'msg ' + (longWarn ? 'err' : 'ok');
    }
    openModal('quick-sub-modal');
    msg($('action-msg'), t('订阅链接已生成'), true);
  }

  // ================================================================== 更新
  var LATEST_API = 'https://api.github.com/repos/Vardven/node-yml-config-tool/releases/latest';
  var RELEASES_API = 'https://api.github.com/repos/Vardven/node-yml-config-tool/releases?per_page=10';
  var updateReleaseUrl = 'https://github.com/Vardven/node-yml-config-tool/releases/latest';
  var latestRelease = null;
  var updating = false;
  function isNewerVersion(latest, current) {
    var a = latest.split('.').map(function (x) { return parseInt(x, 10) || 0; });
    var b = current.split('.').map(function (x) { return parseInt(x, 10) || 0; });
    for (var i = 0; i < Math.max(a.length, b.length); i++) {
      if ((a[i] || 0) > (b[i] || 0)) return true;
      if ((a[i] || 0) < (b[i] || 0)) return false;
    }
    return false;
  }
  function checkForUpdates(manual) {
    var out = $('update-check-msg');
    if (manual && out) msg(out, t('正在检查更新…'), true);
    var includePre = !!(state.settings && state.settings.checkPrerelease);
    var ghHeaders = { headers: { 'Accept': 'application/vnd.github+json' } };
    var req = includePre
      ? fetch(RELEASES_API, ghHeaders)
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (list) {
          var best = null, bestVer = '';
          (Array.isArray(list) ? list : []).forEach(function (rel) {
            if (!rel || rel.draft) return;
            var v = String(rel.tag_name || '').replace(/^v/i, '');
            if (v && (!best || isNewerVersion(v, bestVer))) { best = rel; bestVer = v; }
          });
          return best;
        })
      : fetch(LATEST_API, ghHeaders)
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
    req.then(function (d) {
      var latest = d ? String(d.tag_name || '').replace(/^v/i, '') : '';
      if (d && latest && isNewerVersion(latest, APP_VERSION)) {
        latestRelease = d;
        updateReleaseUrl = d.html_url || updateReleaseUrl;
        var title = d.prerelease ? t('发现预发布版 v{0}', latest) : t('发现新版本 v{0}', latest);
        $('update-title').textContent = title;
        $('update-desc').textContent = t('当前版本 v{0}，最新版本 v{1}。点「立即更新」将直接在软件内下载并安装。', APP_VERSION, latest);
        openModal('update-modal');
        applyI18n($('update-modal'));
        var nowBtn = $('update-now-btn');
        nowBtn.textContent = t('立即更新');
        var folderBtn = $('update-open-folder-btn');
        if (folderBtn) folderBtn.hidden = !window.nativeOpenUpdateFolder;
        var dAsset = pickDesktopAsset();
        if (dAsset && window.nativeUpdateDownloaded) {
          window.nativeUpdateDownloaded(dAsset.name, dAsset.size, dAsset.digest).then(function (st) {
            if (st && st.downloaded && !$('update-modal').hidden) nowBtn.textContent = t('立即安装');
          }).catch(function () {});
        }
        if (manual && out) msg(out, title, true);
      } else if (manual && out) {
        msg(out, t('已是最新版本（v{0}）', APP_VERSION), true);
      }
    }).catch(function () {
      if (manual && out) msg(out, t('检查更新失败，请检查网络后重试'), false);
    });
  }
  function pickDesktopAsset() {
    if (!(window.nativeUpdate && window.nativePlatform)) return null;
    var pf = window.nativePlatform;
    var assets = (latestRelease && latestRelease.assets) || [];
    function findAsset(pred) {
      for (var i = 0; i < assets.length; i++) { if (pred(assets[i].name)) return assets[i]; }
      return null;
    }
    if (pf.platform === 'win32') {
      return findAsset(function (n) { return n.slice(-(pf.arch + '-setup.exe').length) === pf.arch + '-setup.exe'; }) ||
        findAsset(function (n) { return n.slice(-(pf.arch + '-portable.exe').length) === pf.arch + '-portable.exe'; });
    }
    if (pf.platform === 'darwin') {
      return findAsset(function (n) { return n.slice(-4) === '.dmg' && n.indexOf(pf.arch) !== -1; });
    }
    return null;
  }
  function startInAppUpdate() {
    if (updating) return;
    var assets = (latestRelease && latestRelease.assets) || [];
    function findAsset(pred) {
      for (var i = 0; i < assets.length; i++) { if (pred(assets[i].name)) return assets[i]; }
      return null;
    }
    function setDesc(s) { $('update-desc').textContent = s; }
    function fallback() {
      updating = false;
      $('update-now-btn').disabled = false;
      closeModal('update-modal');
      msg($('update-check-msg'), t('软件内更新失败，已打开下载页'), false);
      window.open(updateReleaseUrl, '_blank');
    }
    if (window.nativeUpdate && window.nativePlatform) {
      var asset = pickDesktopAsset();
      if (asset) {
        updating = true;
        $('update-now-btn').disabled = true;
        setDesc(t('正在下载更新…'));
        if (window.onUpdateProgress) window.onUpdateProgress(function (pct) {
          if (pct >= 0) setDesc(t('正在下载更新…{0}%', pct));
        });
        window.nativeUpdate(asset.browser_download_url, asset.name, asset.size, asset.digest).then(function (res) {
          updating = false;
          $('update-now-btn').disabled = false;
          setDesc(res && res.reused ? t('安装包已下载，正在打开安装程序…') : t('下载完成，正在打开安装程序…'));
        }).catch(function () { fallback(); });
        return;
      }
    }
    var cap = window.Capacitor;
    if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform() && cap.Plugins && cap.Plugins.AppTools && cap.Plugins.Filesystem) {
      updating = true;
      $('update-now-btn').disabled = true;
      setDesc(t('正在下载更新…'));
      cap.Plugins.AppTools.deviceInfo().then(function (info) {
        var abi = info && info.abis && info.abis[0];
        var apkName = abi === 'arm64-v8a' ? 'app-arm64-v8a-release.apk'
          : abi === 'armeabi-v7a' ? 'app-armeabi-v7a-release.apk'
          : abi === 'x86_64' ? 'app-x86_64-release.apk' : 'app-release.apk';
        var asset = findAsset(function (n) { return n === apkName; }) || findAsset(function (n) { return n === 'app-release.apk'; });
        if (!asset) throw new Error('noasset');
        return cap.Plugins.Filesystem.downloadFile({ url: asset.browser_download_url, path: 'update.apk', directory: 'CACHE' });
      }).then(function () {
        return cap.Plugins.AppTools.installApk({ path: 'update.apk' });
      }).then(function (res) {
        updating = false;
        $('update-now-btn').disabled = false;
        if (res && res.needsPermission) setDesc(t('需要允许「安装未知应用」：已打开系统设置，允许后请重新点「立即更新」'));
        else setDesc(t('已打开安装程序，请按系统提示完成更新'));
      }).catch(function () { fallback(); });
      return;
    }
    closeModal('update-modal');
    window.open(updateReleaseUrl, '_blank');
  }

  // ================================================================== 下载
  function b64utf8(s) { return btoa(unescape(encodeURIComponent(s))); }
  function shareDownload(filename, text) {
    var cap = window.Capacitor;
    var fs = cap.Plugins.Filesystem;
    var share = cap.Plugins.Share;
    fs.writeFile({ path: filename, data: text, directory: 'CACHE', encoding: 'utf8' })
      .then(function () { return fs.getUri({ path: filename, directory: 'CACHE' }); })
      .then(function (r) { return share.share({ title: filename, url: r.uri }); })
      .catch(function () { msg($('export-msg'), t('保存失败，请改用「复制 YAML」'), false); });
  }
  function download(filename, text, type) {
    var cap = window.Capacitor;
    if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform() && cap.Plugins) {
      if (cap.Plugins.SaveAs) {
        var mime = type || (filename.slice(-5) === '.json' ? 'application/json' : (filename.slice(-4) === '.txt' ? 'text/plain' : 'text/yaml'));
        var payload = { filename: filename, contentType: mime, data: b64utf8(text) };
        var safSave = function () {
          cap.Plugins.SaveAs.saveAs(payload)
            .then(function () { msg($('export-msg'), t('文件已保存'), true); })
            .catch(function (e) {
              if (e && /cancel/i.test(e.message || '')) { msg($('export-msg'), t('已取消保存'), false); return; }
              shareDownload(filename, text);
            });
        };
        if (typeof cap.Plugins.SaveAs.saveToDownloads === 'function') {
          cap.Plugins.SaveAs.saveToDownloads(payload)
            .then(function () { msg($('export-msg'), t('已保存到下载文件夹'), true); })
            .catch(function () { safSave(); });
        } else { safSave(); }
        return;
      }
      if (cap.Plugins.Filesystem && cap.Plugins.Share) { shareDownload(filename, text); return; }
    }
    var blob = new Blob([text], { type: type || 'text/plain' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  // ================================================================== 导航
  function isCompact() { return window.matchMedia && window.matchMedia('(max-width: 1120px)').matches; }
  function syncNavUI() {
    document.querySelectorAll('#wb-tabs .wb-tab').forEach(function (b) {
      var on = b.getAttribute('data-tab') === activeTab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on);
    });
    document.querySelectorAll('.tab-pane').forEach(function (p) {
      p.classList.toggle('active', p.id === 'pane-' + activeTab);
    });
    var nav = document.body.getAttribute('data-nav');
    document.querySelectorAll('#bottom-nav .bn-item').forEach(function (b) {
      var key = b.getAttribute('data-nav');
      var on = key === 'preview' ? nav === 'preview' : (nav !== 'preview' && key === activeTab);
      b.classList.toggle('active', on);
    });
  }
  function setTab(tab, opts) {
    if (['generate', 'nodes', 'routing', 'settings'].indexOf(tab) === -1) tab = 'generate';
    activeTab = tab;
    if (isCompact()) document.body.setAttribute('data-nav', tab);
    else document.body.removeAttribute('data-nav');
    saveUiPrefs();
    syncNavUI();
    if (opts && opts.scroll) window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function setNav(key) {
    if (key === 'preview') {
      if (isCompact()) document.body.setAttribute('data-nav', 'preview');
      syncNavUI();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      setTab(key, { scroll: true });
    }
  }
  function setRoutingView(view) {
    routingView = view === 'rules' ? 'rules' : 'groups';
    var g = $('rtab-groups'), r = $('rtab-rules');
    if (g) { g.classList.toggle('active', routingView === 'groups'); g.setAttribute('aria-selected', routingView === 'groups'); }
    if (r) { r.classList.toggle('active', routingView === 'rules'); r.setAttribute('aria-selected', routingView === 'rules'); }
    var gv = $('routing-groups-view'), rv = $('routing-rules-view');
    if (gv) gv.hidden = routingView !== 'groups';
    if (rv) rv.hidden = routingView !== 'rules';
    saveUiPrefs();
  }
  function handleBreakpoint() {
    if (isCompact()) {
      if (!document.body.getAttribute('data-nav')) document.body.setAttribute('data-nav', activeTab);
    } else {
      document.body.removeAttribute('data-nav');
    }
    syncNavUI();
  }

  // ================================================================== 排序（拖动）
  function clearDropMarks(box) {
    if (!box) return;
    box.querySelectorAll('.dragging,.drop-before,.drop-after').forEach(function (el) {
      el.classList.remove('dragging', 'drop-before', 'drop-after');
    });
  }
  function bindSortable(box, opts) {
    if (!box) return;
    box.addEventListener('dragstart', function (e) {
      if (!e.target || !e.target.closest) return;
      if (e.target.closest('input,textarea,select,button')) { e.preventDefault(); return; }
      var item = e.target.closest(opts.item);
      if (!item || !box.contains(item)) return;
      var key = item.getAttribute(opts.attr);
      if (!key) return;
      dragInfo = { box: box, key: key };
      item.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', key); } catch (err) { /* 忽略 */ }
      }
    });
    box.addEventListener('dragover', function (e) {
      if (!dragInfo || dragInfo.box !== box) return;
      var item = e.target.closest && e.target.closest(opts.item);
      if (!item || !box.contains(item)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      clearDropMarks(box);
      var key = item.getAttribute(opts.attr);
      if (!key || key === dragInfo.key) return;
      var r = item.getBoundingClientRect();
      item.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
    });
    box.addEventListener('drop', function (e) {
      if (!dragInfo || dragInfo.box !== box) return;
      var item = e.target.closest && e.target.closest(opts.item);
      if (!item || !box.contains(item)) return;
      e.preventDefault();
      var targetKey = item.getAttribute(opts.attr);
      var dragKey = dragInfo.key;
      var r = item.getBoundingClientRect();
      var after = e.clientY >= r.top + r.height / 2;
      clearDropMarks(box);
      dragInfo = null;
      if (!targetKey || targetKey === dragKey) return;
      opts.onDrop(dragKey, targetKey, after);
    });
    box.addEventListener('dragend', function () {
      if (dragInfo && dragInfo.box === box) { dragInfo = null; clearDropMarks(box); }
    });
  }
  function reorderArrayByDrop(list, dragId, targetId, after, idOf) {
    var di = list.findIndex(function (x) { return idOf(x) === dragId; });
    if (di === -1) return false;
    var item = list.splice(di, 1)[0];
    var ti = list.findIndex(function (x) { return idOf(x) === targetId; });
    if (ti === -1) { list.splice(di, 0, item); return false; }
    list.splice(after ? ti + 1 : ti, 0, item);
    return true;
  }

  // ================================================================== 事件绑定
  function bind() {
    // 顶栏
    $('theme-toggle').addEventListener('click', toggleTheme);
    $('check-update-top').addEventListener('click', function () { checkForUpdates(true); });

    // 工作区标签 & 底部导航
    document.querySelectorAll('#wb-tabs .wb-tab').forEach(function (btn) {
      btn.addEventListener('click', function () { setTab(btn.getAttribute('data-tab')); });
    });
    document.querySelectorAll('#bottom-nav .bn-item').forEach(function (btn) {
      btn.addEventListener('click', function () { setNav(btn.getAttribute('data-nav')); });
    });

    // 预览视图切换
    $('view-visual').addEventListener('click', function () { previewView = 'visual'; applyPreviewView(); saveUiPrefs(); renderYaml(); });
    $('view-yaml').addEventListener('click', function () { previewView = 'yaml'; applyPreviewView(); saveUiPrefs(); renderYaml(); });

    // 弹窗通用关闭
    document.querySelectorAll('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', function () { closeModal(btn.getAttribute('data-close')); });
    });
    document.querySelectorAll('.modal-mask').forEach(function (mask) {
      mask.addEventListener('mousedown', function (e) { if (e.target === mask) closeModal(mask.id); });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        var open = Array.prototype.slice.call(document.querySelectorAll('.modal-mask:not([hidden])')).pop();
        if (open) closeModal(open.id);
      }
    });

    // 节点弹窗 tab
    $('nm-tab-manual').addEventListener('click', function () { setNodeModalTab('manual'); });
    $('nm-tab-import').addEventListener('click', function () { setNodeModalTab('import'); });

    // 预览：分组展开、分类筛选
    $('preview-groups').addEventListener('click', function (e) {
      if (e.target.closest('.drag-handle')) return;
      var head = e.target.closest('[data-gtoggle]');
      if (!head) return;
      var name = head.getAttribute('data-gtoggle');
      openGroups[name] = !openGroups[name];
      renderPreview();
    });
    $('group-chips').addEventListener('click', function (e) {
      var chip = e.target.closest('[data-pfilter]');
      if (!chip) return;
      previewFilter = chip.getAttribute('data-pfilter');
      renderPreview();
    });

    // 预览：分组 / 节点拖动排序
    bindSortable($('preview-groups'), {
      item: '.gcard', attr: 'data-gname',
      onDrop: function (dragName, targetName, after) {
        var res = Core.moveGroup(state, dragName, targetName, after);
        if (!res.ok) { toast(res.error || t('排序失败'), false); return; }
        if (!loadIssue) save();
        renderPreview();
        renderYaml();
        toast(t('分组顺序已更新'), true);
      }
    });
    bindSortable($('preview-node-list'), {
      item: '.pnode-row[draggable="true"]', attr: 'data-pnode',
      onDrop: function (dragId, targetId, after) {
        var ids = state.nodes.map(function (n) { return n.id; });
        var res = Core.reorderGroupNode(state, ids, dragId, targetId, after);
        if (!res.ok) { toast(res.error || t('排序失败'), false); return; }
        state.settings.quickNodeOrder = state.nodes.map(function (n) { return Core.nodeIdentity(n); });
        if (!loadIssue) save();
        renderPreview();
        renderNodes();
        renderYaml();
        toast(t('节点顺序已更新'), true);
      }
    });
    // 预览节点行内删除：与节点管理共用同一份 state.nodes，删除后两处即时同步
    $('preview-node-list').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-pdel]');
      if (!btn) return;
      var id = btn.getAttribute('data-pdel');
      var node = state.nodes.filter(function (n) { return n.id === id; })[0];
      if (!node) return;
      if (!confirm(t('删除节点 {0}？', Core.buildNodeName(node)))) return;
      state.nodes = state.nodes.filter(function (n) { return n.id !== id; });
      delete selectedNodeIds[id];
      save(); renderAll();
      toast(t('已删除节点'), true);
    });

    // 预览底部动作
    $('download-yaml-btn').addEventListener('click', function () {
      flushSourceDebounce();
      renderYaml();
      download('clash-config.yaml', Core.generateFullYaml(state), 'text/yaml');
      msg($('action-msg'), t('已下载配置'), true);
    });
    $('copy-yaml-btn').addEventListener('click', function () {
      flushSourceDebounce();
      var y = Core.generateFullYaml(state);
      copyText(y);
      msg($('action-msg'), t('完整 YAML 已复制'), true);
    });
    $('sublink-btn').addEventListener('click', function () {
      var btn = this;
      flushSourceDebounce();
      var y = Core.generateFullYaml(state);
      btn.disabled = true;
      // 生成前先读一次源订阅用量（最多等 4 秒，失败不阻塞；短链本身还会实时读取）
      var ready = Promise.race([
        refreshQuotas(null, true),
        new Promise(function (r) { setTimeout(r, 4000); })
      ]);
      ready.then(function () { return buildShortSubscriptionLink(y); }).then(function (res) {
        showSubModal(res.url, res.mode);
      }, function (err) {
        if (err && err.tooLarge) {
          msg($('action-msg'), err.message, false);
          return null;
        }
        return buildSubscriptionLink(y).then(function (url) {
          showSubModal(url, 'inline');
          msg($('action-msg'), t('短链接服务不可用，已回退为内嵌长链接。'), true);
        }, function (e2) {
          msg($('action-msg'), t('生成订阅链接失败：{0}', (e2 && e2.message) || e2), false);
        });
      }).then(function () { btn.disabled = false; }, function () { btn.disabled = false; });
    });

    // 检测订阅链接：拉取并解析订阅内容，记录有效性 / 节点数 / 协议分布（生成页与节点管理共用）
    function checkSubscriptionSource(srcId) {
      var src = findSource(srcId);
      if (!src || src.kind !== 'url') return;
      var url = String(src.url || '').trim();
      if (!/^https?:\/\/\S+$/i.test(url)) { toast(t('请先填写有效的订阅链接'), false); return; }
      if (src.checking) return;
      src.checking = true;
      renderSources();
      renderSubNodesSection();
      applyI18n($('sources'));
      applyI18n($('pane-nodes'));
      function finish() {
        src.checking = false;
        if (!loadIssue) save();
        renderSources();
        renderSubNodesSection();
        renderPreview();
        applyI18n($('sources'));
        applyI18n($('pane-nodes'));
      }
      fetchSubscription(url).then(function (content) {
        var parsed = parsePasted(content);
        if (!parsed.cands.length) {
          var noNodes = t('订阅无效：未解析到节点');
          src.check = { url: url, ok: false, count: 0, types: '', format: '', at: Date.now(), error: noNodes };
          delete subNodesCache[url];
          openSubNodes[url] = false;
          finish();
          toast(noNodes, false);
          return;
        }
        var typesTxt = subTypeBreakdown(parsed.cands);
        var fmt = Core.decodeSubContent(content).yaml ? 'clash' : 'links';
        src.check = { url: url, ok: true, count: parsed.cands.length, types: typesTxt, format: fmt, at: Date.now(), error: '' };
        subNodesCache[url] = { cands: parsed.cands, errs: parsed.errs };
        finish();
        toast(t('订阅有效：共 {0} 个节点', parsed.cands.length), true);
      }).catch(function (e) {
        var errTxt = t('订阅无效：拉取失败（{0}）', (e && e.message) || 'network error');
        src.check = { url: url, ok: false, count: 0, types: '', format: '', at: Date.now(), error: errTxt };
        delete subNodesCache[url];
        openSubNodes[url] = false;
        finish();
        toast(errTxt, false);
      });
    }
    // 把订阅链接解析出的节点直接导入为本地节点（支持 Clash YAML / Base64 / v2rayN / 链接列表），
    // 导入后该订阅不再作为 proxy-provider 导出（v2rayN/base64 订阅 Clash 无法直接加载）。
    function importSubscriptionNodes(srcId) {
      flushSourceDebounce();
      var src = findSource(srcId);
      if (!src || src.kind !== 'url') return;
      var url = String(src.url || '').trim();
      if (!/^https?:\/\/\S+$/i.test(url)) { toast(t('请先填写有效的订阅链接'), false); return; }
      if (src.importing) return;
      src.importing = true;
      renderSources();
      applyI18n($('sources'));
      function rollback(msg) {
        src.importing = false;
        renderSources();
        applyI18n($('sources'));
        toast(msg, false);
      }
      function doImport(content) {
        var parsed = parsePasted(content);
        if (!parsed.cands.length) {
          src.importing = false;
          var noNodes = t('订阅无效：未解析到节点');
          src.check = { url: url, ok: false, count: 0, types: '', format: '', at: Date.now(), error: noNodes };
          delete subNodesCache[url];
          renderSources();
          applyI18n($('sources'));
          toast(noNodes, false);
          return;
        }
        var fmt = Core.decodeSubContent(content).yaml ? 'clash' : 'links';
        var typesTxt = subTypeBreakdown(parsed.cands);
        // 目标分组：订阅名自动建同名分组；已有同名分组则直接进入该分组；
        // 订阅名无法用作分组名（保留名/非法字符）时回落到「全部节点」。
        var sub = src.subId ? (state.subscriptions || []).filter(function (x) { return x.id === src.subId; })[0] : null;
        var subName = String((sub && sub.name) || src.name || '').trim() || Core.autoSubName(url);
        // 已转为本地节点：先移除订阅，避免同名自定义分组与订阅分组冲突，也避免生成配置再出现 proxy-provider
        if (src.subId) {
          state.subscriptions = (state.subscriptions || []).filter(function (x) { return x.id !== src.subId; });
          src.subId = '';
        }
        var groupRes = Core.resolveImportGroup(state, subName);
        var targetGroup = groupRes.group;
        // 重新导入：先移除该地址以前导入的本地节点，再按最新内容重建
        state.nodes = state.nodes.filter(function (n) { return n.originSubUrl !== url; });
        var added = 0, dupCount = 0, suffixCount = 0;
        parsed.cands.forEach(function (c) {
          var r = Core.addNode(state, {
            groupName: targetGroup, location: c.location || t('未知'),
            type: c.type, server: c.server, port: c.port, details: c.details,
            originSubUrl: url
          });
          if (r.ok) { added++; if (r.suffixed) suffixCount++; } else if (r.dup) dupCount++;
        });
        src.check = { url: url, ok: true, count: parsed.cands.length, types: typesTxt, format: fmt, at: Date.now(), error: '' };
        src.converted = true;
        src.convertedUrl = url;
        subNodesCache[url] = { cands: parsed.cands, errs: parsed.errs || [] };
        src.importing = false;
        if (!loadIssue) save();
        renderSources(); renderSubNodesSection(); renderPreview(); renderNodes(); renderGroups(); renderYaml();
        applyI18n($('sources')); applyI18n($('pane-nodes'));
        var m = t('导入完成：成功 {0} 条', added);
        if (dupCount) m += t('，{0} 个节点重复没有导入', dupCount);
        if (suffixCount) m += t('，{0} 个同名节点已自动添加协议后缀', suffixCount);
        if (targetGroup !== Core.ALL_GROUP) m += '，' + t('分组：{0}', targetGroup);
        toast(m, added > 0);
      }
      fetchSubscription(url).then(doImport).catch(function (e) {
        var errTxt = t('订阅无效：拉取失败（{0}）', (e && e.message) || 'network error');
        src.check = { url: url, ok: false, count: 0, types: '', format: '', at: Date.now(), error: errTxt };
        delete subNodesCache[url];
        src.importing = false;
        if (!loadIssue) save();
        renderSources(); applyI18n($('sources'));
        toast(errTxt, false);
      });
    }
    // 粘贴源：为缺少国家的节点自动定位（先按服务器 IP/域名查询，桌面端无法确定时通过内核实测真实出口）
    function detectSourceCountries(srcId) {
      var src = findSource(srcId);
      if (!src || src.kind !== 'paste') return;
      var owned = state.nodes.filter(function (n) { return n.quickSourceId === srcId; });
      if (!owned.length) { toast(t('请先粘贴内容解析出节点'), false); return; }
      // 网页 / 移动端无法实测 CDN 节点出口：检测后地点记为 CF，已标记 CF 的不再重复检测；
      // 桌面端有内核时仍会把 CF 节点作为目标重新实测，成功后改为真实国家。
      var unknownVals = ['', '未知', t('未知'), 'Unknown'];
      if (!window.nativeProbeExit) unknownVals.push('CF');
      var targets = owned.filter(function (n) { return unknownVals.indexOf(String(n.location || '').trim()) !== -1; });
      if (!targets.length) { toast(t('没有需要检测的节点（都已有国家）'), true); return; }
      if (src.detecting) return;
      src.detecting = true;
      delete src.detectMsg;
      renderSources();
      applyI18n($('sources'));
      locateTargets(targets, function (n) { return n; }).then(function (loc) {
        var okN = 0, cdnN = 0, failN = 0;
        targets.forEach(function (n, i) {
          var r = loc.results[i];
          if (r.status === 'ok') { n.location = r.name; n.name = Core.buildNodeName(n); okN++; }
          else if (r.status === 'cdn') { n.location = 'CF'; n.name = Core.buildNodeName(n); cdnN++; }
          else failN++;
        });
        src.detecting = false;
        var m = t('检测完成：{0} 个已定位，{1} 个 CDN 前置无法确定，{2} 个失败', okN, cdnN, failN);
        if (loc.probeErr && (cdnN || failN)) m += '；' + probeExitErrorText(loc.probeErr);
        src.detectMsg = m;
        src.detectOk = okN > 0;
        if (!loadIssue) save();
        renderSources(); renderPreview(); renderNodes(); renderYaml(); applyI18n($('sources'));
        toast(m, okN > 0);
      }).catch(function (e) {
        src.detecting = false;
        renderSources(); applyI18n($('sources'));
        toast(t('检测失败：{0}', (e && e.message) || e), false);
      });
    }
    // 导入源
    $('add-url').addEventListener('click', function () {
      var list = ensureSources();
      var src = { id: Core.uid(), kind: 'url', name: '', url: '', subId: '', collapsed: false };
      list.push(src);
      state.settings.quickSources = list;
      if (!loadIssue) save();
      renderSources();
      applyI18n($('sources'));
      var inp = document.querySelector('[data-sfield="url"][data-sid="' + src.id + '"]');
      if (inp) inp.focus();
    });
    $('add-paste').addEventListener('click', function () {
      var list = ensureSources();
      var src = { id: Core.uid(), kind: 'paste', content: '', groupName: Core.ALL_GROUP, collapsed: false };
      list.push(src);
      state.settings.quickSources = list;
      if (!loadIssue) save();
      renderSources();
      applyI18n($('sources'));
      var inp = document.querySelector('[data-sfield="content"][data-sid="' + src.id + '"]');
      if (inp) inp.focus();
    });
    var sourcesBox = $('sources');
    sourcesBox.addEventListener('input', function (e) {
      var field = e.target.getAttribute && e.target.getAttribute('data-sfield');
      if (!field) return;
      var src = findSource(e.target.getAttribute('data-sid'));
      if (!src) return;
      src[field] = e.target.value;
      scheduleSourceApply();
    });
    // 粘贴源：切换目标分组（已存在分组立即应用；「新建分组…」展开行内输入框）
    sourcesBox.addEventListener('change', function (e) {
      var sel = e.target.closest && e.target.closest('.src-group-sel');
      if (!sel) return;
      var sid = sel.getAttribute('data-sgroup');
      var src = findSource(sid);
      if (!src) return;
      if (sel.value === '__new__') {
        var row = sourcesBox.querySelector('[data-newgroupfor="' + sid + '"]');
        if (row) { row.hidden = false; var inp = row.querySelector('.src-newgroup'); if (inp) inp.focus(); }
        return;
      }
      if (sourceDebounce) { clearTimeout(sourceDebounce); sourceDebounce = null; }
      var gr = setSourceGroup(src, sel.value);
      if (!gr.ok) { toast(gr.error, false); renderSources(); applyI18n($('sources')); return; }
      if (!loadIssue) save();
      refreshSourcesUI(true);
      applyI18n($('sources'));
      toast(t('分组已更新：{0}', gr.group), true);
    });
    sourcesBox.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      if (e.target.classList && e.target.classList.contains('src-newgroup')) {
        e.preventDefault();
        var row = e.target.closest('.src-newgroup-row');
        var btn = row && row.querySelector('[data-sact="applygroup"]');
        if (btn) btn.click();
      }
    });
    sourcesBox.addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      var act = btn.getAttribute('data-sact');
      var src = findSource(btn.getAttribute('data-sid'));
      if (!src) return;
      if (act === 'collapse') {
        src.collapsed = !src.collapsed;
        if (!loadIssue) save();
        renderSources();
        applyI18n($('sources'));
      } else if (act === 'check') {
        checkSubscriptionSource(src.id);
      } else if (act === 'importnodes') {
        importSubscriptionNodes(src.id);
      } else if (act === 'detect') {
        detectSourceCountries(src.id);
      } else if (act === 'applygroup') {
        if (sourceDebounce) { clearTimeout(sourceDebounce); sourceDebounce = null; }
        var row = btn.closest('.src-newgroup-row');
        var inp = row && row.querySelector('.src-newgroup');
        var gname = inp ? inp.value.trim() : '';
        if (!gname) { toast(t('请先填写新分组名'), false); if (inp) inp.focus(); return; }
        var gr = setSourceGroup(src, gname);
        if (!gr.ok) { toast(gr.error, false); return; }
        if (!loadIssue) save();
        refreshSourcesUI(true);
        applyI18n($('sources'));
        toast(t('分组已更新：{0}', gr.group), true);
      } else if (act === 'cancelgroup') {
        renderSources();
        applyI18n($('sources'));
      } else if (act === 'del') {
        if (sourceDebounce) { clearTimeout(sourceDebounce); sourceDebounce = null; }
        var url = String(src.url || '').trim();
        var extra = 0;
        if (src.kind === 'url' && url) extra = state.nodes.filter(function (n) { return n.originSubUrl === url; }).length;
        if (src.kind === 'paste') extra = state.nodes.filter(function (n) { return n.quickSourceId === src.id; }).length;
        var ask = src.kind === 'url'
          ? (extra ? t('删除这个订阅源？将同时删除从该订阅导入的 {0} 个本地节点', extra) : t('删除这个节点源？'))
          : (extra ? t('删除这个粘贴节点源？其解析出的 {0} 个本地节点会一并删除', extra) : t('删除这个节点源？'));
        if (!confirm(ask)) return;
        if (src.kind === 'url' && src.subId) {
          state.subscriptions = (state.subscriptions || []).filter(function (s) { return s.id !== src.subId; });
        }
        if (src.kind === 'url' && url) {
          // 订阅源删除：同步清掉从该订阅地址导入的本地节点与检测缓存
          delete subNodesCache[url];
          delete openSubNodes[url];
          state.nodes = state.nodes.filter(function (n) { return n.originSubUrl !== url; });
        }
        if (src.kind === 'paste') {
          state.nodes = state.nodes.filter(function (n) { return n.quickSourceId !== src.id; });
          delete quickParsed[src.id];
        }
        state.settings.quickSources = ensureSources().filter(function (s) { return s.id !== src.id; });
        refreshSourcesUI(true);
        applyI18n($('sources'));
        toast(t('已删除节点源'), true);
      } else if (act === 'up' || act === 'down') {
        var list = ensureSources();
        var i = list.findIndex(function (s) { return s.id === src.id; });
        var j = act === 'up' ? i - 1 : i + 1;
        if (i < 0 || j < 0 || j >= list.length) return;
        var tmp = list[i]; list[i] = list[j]; list[j] = tmp;
        refreshSourcesUI(true);
        applyI18n($('sources'));
        toast(t('节点源顺序已更新'), true);
      }
    });
    bindSortable(sourcesBox, {
      item: '.source-card', attr: 'data-src',
      onDrop: function (dragId, targetId, after) {
        if (sourceDebounce) { clearTimeout(sourceDebounce); sourceDebounce = null; }
        var list = ensureSources();
        if (!reorderArrayByDrop(list, dragId, targetId, after, function (s) { return s.id; })) return;
        state.settings.quickSources = list;
        refreshSourcesUI(true);
        applyI18n($('sources'));
        toast(t('节点源顺序已更新'), true);
      }
    });

    // 模板
    $('templates').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-template]');
      if (!btn) return;
      var id = btn.getAttribute('data-template');
      if (id === 'market') { openTemplateModal(); return; }
      applyTemplateById(id);
    });
    $('generate-btn').addEventListener('click', function () {
      flushSourceDebounce();
      refreshSourcesUI(false);
      renderAll();
      var groups = Core.previewGroups(state);
      msg($('generate-msg'), t('配置已生成：{0} 个节点 / {1} 个代理组', state.nodes.length, groups.length), true);
      if (isCompact()) setNav('preview');
    });
    $('template-gallery-btn').addEventListener('click', openTemplateModal);

    // 我的模板弹窗
    $('quick-template-save').addEventListener('click', function () {
      var name = String($('quick-template-name').value || '').trim();
      if (!name) { msg($('quick-template-msg'), t('请填写模板名称'), false); return; }
      var arr = readCustomTemplates();
      if (arr.some(function (x) { return x.name === name; })) { msg($('quick-template-msg'), t('模板「{0}」已经存在', name), false); return; }
      arr.push({
        id: Core.uid(), name: name, createdAt: Date.now(),
        settings: snapshotSettings(),
        groups: (state.groups || []).slice(),
        rules: JSON.parse(JSON.stringify(state.rules || []))
      });
      writeCustomTemplates(arr);
      $('quick-template-name').value = '';
      renderTemplateModal();
      msg($('quick-template-msg'), t('模板已保存'), true);
    });
    $('quick-template-list').addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      var arr = readCustomTemplates();
      var id = btn.getAttribute('data-tpl-custom-apply') || btn.getAttribute('data-tpl-custom-del');
      var rec = arr.filter(function (x) { return x.id === id; })[0];
      if (!rec) return;
      if (btn.hasAttribute('data-tpl-custom-apply')) { applyCustomTemplate(rec); return; }
      if (!confirm(t('删除模板「{0}」？', rec.name))) return;
      writeCustomTemplates(arr.filter(function (x) { return x.id !== id; }));
      renderTemplateModal();
      msg($('quick-template-msg'), t('模板已删除'), true);
    });

    // 节点管理
    $('open-add-node').addEventListener('click', function () { openNodeModal(null); });
    $('node-search').addEventListener('input', renderNodes);
    $('node-group-filter').addEventListener('change', renderNodes);
    $('node-type-filter').addEventListener('change', renderNodes);
    $('node-list').addEventListener('change', function (e) {
      var cb = e.target.closest('.node-check');
      if (!cb) return;
      if (cb.checked) selectedNodeIds[cb.dataset.id] = true; else delete selectedNodeIds[cb.dataset.id];
      updateBatchBar();
    });
    $('sub-node-list').addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      if (btn.hasAttribute('data-subcheck')) { checkSubscriptionSource(btn.getAttribute('data-subcheck')); return; }
      if (btn.hasAttribute('data-subtoggle')) {
        var u = btn.getAttribute('data-subtoggle');
        openSubNodes[u] = !openSubNodes[u];
        renderSubNodesSection();
        applyI18n($('sub-nodes-section'));
      }
    });
    $('batch-all-btn').addEventListener('click', function () {
      filteredNodeList().forEach(function (n) { selectedNodeIds[n.id] = true; });
      renderNodes();
    });
    $('batch-none-btn').addEventListener('click', function () { selectedNodeIds = {}; renderNodes(); });
    $('batch-del-btn').addEventListener('click', function () {
      var ids = Object.keys(selectedNodeIds);
      if (!ids.length) return;
      if (!confirm(t('删除选中的 {0} 个节点？', ids.length))) return;
      var set = {};
      ids.forEach(function (id) { set[id] = true; });
      state.nodes = state.nodes.filter(function (n) { return !set[n.id]; });
      selectedNodeIds = {};
      save(); renderAll();
      toast(t('已删除 {0} 个节点', ids.length), true);
    });
    $('node-list').addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      var id = btn.dataset.id;
      var node = state.nodes.find(function (n) { return n.id === id; });
      if (!node) return;
      var act = btn.dataset.act;
      if (act === 'link') {
        copyText(Core.buildShareLink(node));
        var oldTxt = btn.textContent; btn.textContent = t('已复制');
        setTimeout(function () { btn.textContent = oldTxt; }, 1200);
        toast(t('已复制'), true);
      } else if (act === 'del') {
        if (confirm(t('删除节点 {0}？', Core.buildNodeName(node)))) {
          state.nodes = state.nodes.filter(function (n) { return n.id !== id; });
          save(); renderAll();
        }
      } else if (act === 'up' || act === 'down') {
        var idx = state.nodes.indexOf(node);
        var swapIdx = act === 'up' ? idx - 1 : idx + 1;
        if (idx === -1 || swapIdx < 0 || swapIdx >= state.nodes.length) return;
        var tmp = state.nodes[idx];
        state.nodes[idx] = state.nodes[swapIdx];
        state.nodes[swapIdx] = tmp;
        state.settings.quickNodeOrder = state.nodes.map(function (n) { return Core.nodeIdentity(n); });
        save(); renderAll();
      } else if (act === 'edit') {
        openNodeModal(node);
      }
    });

    // 节点表单 & 导入
    $('parse-btn').addEventListener('click', onParse);
    $('save-node-btn').addEventListener('click', onSaveNode);
    $('clear-form-btn').addEventListener('click', function () {
      editingNodeId = null;
      $('save-node-btn').textContent = t('保存节点');
      fillForm({ details: {} });
      msg($('parse-msg'), '', true);
    });
    $('f-group-select').addEventListener('change', function () {
      $('f-group-new').style.display = this.value === '__new__' ? '' : 'none';
      if (this.value === '__new__') $('f-group-new').focus();
    });
    $('sub-content-group').addEventListener('change', function () {
      var nw = $('sub-content-group-new');
      if (nw) { nw.hidden = this.value !== '__new__'; if (!nw.hidden) nw.focus(); }
    });
    function buildCandidates(text, target) {
      var res = Core.decodeSubContent(text);
      var cands = [], errs = [];
      if (res.yaml) {
        Core.parseClashProxies(res.yaml).forEach(function (it) {
          var parts = it.rawName.split('|');
          var g = target, loc = '';
          var prefixOk = parts.length >= 4 && parts[2] === it.server && Number(parts[3]) === it.port &&
            (parts[0] === Core.ALL_GROUP || Core.validateGroupName(parts[0]).ok);
          if (prefixOk) { g = parts[0]; loc = parts[1]; }
          else { var det = Core.detectCountry({ remark: it.rawName, server: it.server }); loc = det && det.loc ? det.loc : ''; }
          cands.push({ type: it.type, server: it.server, port: it.port, details: it.details, groupName: g, location: loc });
        });
      } else {
        res.links.forEach(function (line) {
          var p = Core.parseShareLink(line);
          if (!p.ok) { errs.push(p.error); return; }
          cands.push({ type: p.type, server: p.server, port: p.port, details: p.details, groupName: target, location: p.suggestedLocation || '' });
        });
      }
      return { cands: cands, errs: errs };
    }
    function subTypeBreakdown(cands) {
      var counts = {}, order = [];
      cands.forEach(function (c) {
        var k = c.type || 'unknown';
        if (!counts[k]) { counts[k] = 0; order.push(k); }
        counts[k]++;
      });
      return order.map(function (k) { return k + ' × ' + counts[k]; }).join(' · ');
    }
    function renderSubDetected(info) {
      var box = $('sub-candidates');
      if (!box) return;
      if (!info) { box.innerHTML = ''; return; }
      box.innerHTML = '<div class="sub-detected">' +
        '<div class="sub-detected-head"><span class="badge ok">' + esc(t('订阅有效')) + '</span><strong>' + esc(t('共 {0} 个节点', info.cands.length)) + '</strong></div>' +
        '<p class="hint">' + esc(t('协议') + '：' + subTypeBreakdown(info.cands)) + '</p>' +
        '<button type="button" id="sub-import-all-btn" class="btn primary sm">' + esc(t('导入全部节点')) + '</button>' +
        '</div>';
    }
    function resetSubResults() {
      subCandidates = [];
      subPending = null;
      var box = $('sub-candidates');
      if (box) box.innerHTML = '';
    }
    function remapCandidates(cands, pending, target) {
      return cands.map(function (c) {
        var g = c.groupName;
        if (pending && pending.target && c.groupName === pending.target) g = target;
        var extra = {};
        // 从订阅链接导入的本地节点记住来源订阅地址，删除该订阅源时可一并清理
        if (pending && pending.mode === 'url' && pending.url) extra.originSubUrl = pending.url;
        return Object.assign({}, c, { groupName: g }, extra);
      });
    }
    $('import-content-btn').addEventListener('click', function () {
      var out = $('sub-msg');
      var text = $('sub-content').value;
      if (!text.trim()) { msg(out, t('请先粘贴要导入的内容'), false); return; }
      var target = importTargetGroup();
      function doImport(pending, cands, errs) {
        if (!cands.length) { msg(out, t('没有从内容里解析出任何节点'), false); return; }
        resetSubResults();
        $('sub-content').value = '';
        importCandidates(remapCandidates(cands, pending, target), errs || [], out);
      }
      var url = Core.extractSubUrl(text);
      if (url) {
        // 订阅链接：已检测过直接导入全部节点；未检测过则先拉取检测，订阅有效才导入
        if (subPending && subPending.mode === 'url' && subPending.url === url && subPending.raw === text) {
          doImport(subPending, subPending.cands, subPending.errs);
          return;
        }
        msg(out, t('正在检测订阅…'), true);
        fetchSubscription(url).then(function (content) {
          var built = buildCandidates(content, target);
          if (!built.cands.length) { msg(out, t('订阅无效：未解析到节点'), false); return; }
          doImport({ mode: 'url', url: url, target: target }, built.cands, built.errs);
        }).catch(function (e) {
          msg(out, t('订阅无效：拉取失败（{0}）', (e && e.message) || 'network error'), false);
        });
        return;
      }
      if (subPending && subPending.mode === 'content' && subPending.raw === text && subCandidates.length) {
        doImport(subPending, subCandidates, subPending.errs);
        return;
      }
      var built0 = buildCandidates(text, target);
      doImport(null, built0.cands, built0.errs);
    });
    function fetchSubscription(url) {
      var headers = { 'User-Agent': 'Clash/1.18.0' };
      // 新版桌面端返回 { text, userinfo }；旧版只返回字符串，按字符串兼容。
      if (window.nativeFetch) return window.nativeFetch(url, headers).then(function (r) {
        if (r && typeof r === 'object') {
          recordSubUserinfo(url, r.userinfo);
          return String(r.text || '');
        }
        return String(r || '');
      });
      function directFetch() {
        return fetch(url, { headers: headers }).then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          recordSubUserinfo(url, r.headers.get('subscription-userinfo'));
          return r.text();
        }).catch(function (e) {
          var m = (e && e.message) || String(e);
          if (/^HTTP \d+/.test(m)) throw e;
          throw new Error(t('浏览器跨域限制，请部署到 Cloudflare Workers 或使用桌面端（{0}）', m));
        });
      }
      var canProxy = /^https?:$/i.test(location.protocol) && location.origin && location.origin !== 'null';
      if (!canProxy) return directFetch();
      // 网页版优先走同源 Worker 代理：绕过 CORS 并可使用 Clash UA 获取 Clash 格式配置
      return fetch('/api/fetch-sub?url=' + encodeURIComponent(url), {
        headers: { 'X-Requested-With': 'node-yml-config-tool' }
      }).then(function (r) {
        var quotaHeader = r.headers.get('X-Sub-Userinfo') || r.headers.get('Subscription-Userinfo');
        return r.text().then(function (txt) {
          if (!r.ok) {
            if (r.status === 404 || r.status === 405 || r.status === 501) { var pe = { proxyUnavailable: true }; throw pe; }
            var ue = new Error(txt || ('HTTP ' + r.status));
            ue.upstream = true;
            throw ue;
          }
          var ct = r.headers.get('content-type') || '';
          // 静态托管可能把 /api/fetch-sub 回退为 index.html：识别后回退直接拉取
          if (/text\/html/i.test(ct) && /^\s*(<!doctype html|<html)/i.test(txt)) { var pe2 = { proxyUnavailable: true }; throw pe2; }
          recordSubUserinfo(url, quotaHeader);
          return txt;
        });
      }).catch(function (e) {
        if (e && e.upstream) throw e;
        // 非 Workers 部署（代理不存在/网络错误）→ 回退浏览器直连（若订阅站允许 CORS 仍可用）
        return directFetch();
      });
    }
    function renderSubCandidates() {
      var box = $('sub-candidates');
      if (!box) return;
      if (!subCandidates.length) { box.innerHTML = ''; return; }
      var rows = subCandidates.map(function (c, i) {
        var nm = Core.buildNodeName({ groupName: c.groupName || Core.ALL_GROUP, location: c.location || t('未知'), server: c.server, port: c.port });
        return '<div class="cand-row"><label><input type="checkbox" data-ci="' + i + '" checked><span class="cand-name">' + esc(nm) + '</span></label>' +
          '<input class="cand-loc" data-ci="' + i + '" value="' + esc(c.location || '') + '" placeholder="' + esc(t('地点')) + '" aria-label="' + esc(t('地点')) + '">' +
          '<span class="badge">' + esc(c.type) + '</span>' + (c.detectNote ? '<span class="hint">' + esc(c.detectNote) + '</span>' : '') + '</div>';
      }).join('');
      box.innerHTML = '<div class="card"><div class="card-title"><h3>' + esc(t('解析结果')) + '</h3><span id="cand-count" class="muted"></span></div>' +
        '<div class="row-inline wrap"><button type="button" id="cand-all-btn" class="btn sm ghost">' + esc(t('全选')) + '</button><button type="button" id="cand-none-btn" class="btn sm ghost">' + esc(t('全不选')) + '</button><button type="button" id="cand-add-btn" class="btn sm primary">' + esc(t('添加选中节点')) + '</button><button type="button" id="cand-detect-btn" class="btn sm">' + esc(t('一键检测国家')) + '</button></div>' +
        '<div class="cand-list">' + rows + '</div></div>';
      updateCandCount();
    }
    function updateCandCount() {
      var el = $('cand-count');
      if (!el) return;
      var n = 0;
      $('sub-candidates').querySelectorAll('input[type="checkbox"][data-ci]').forEach(function (b) { if (b.checked) n++; });
      el.textContent = t('共 {0} 个节点，已选 {1} 个', subCandidates.length, n);
    }
    // 桌面端（Electron）通过本机 Clash/mihomo 内核实测节点真实出口：
    // 对 Cloudflare 前置（WARP / 中转）节点，域名解析只能拿到 Anycast 入口 IP，必须实际走一遍节点
    function probeExitViaCore(node) {
      if (!window.nativeProbeExit) return Promise.resolve({ status: 'unavailable' });
      var payload = {
        groupName: node.groupName || Core.ALL_GROUP, location: node.location || '',
        type: node.type, server: node.server, port: node.port, details: node.details || {}
      };
      return window.nativeProbeExit(payload).then(function (r) {
        if (r && r.ok && r.countryCode) {
          var nm = Core.countryNameByCode(r.countryCode) || r.country || r.countryCode;
          return { status: 'ok', name: nm };
        }
        return { status: 'fail', code: (r && r.code) || '', error: (r && r.error) || '' };
      }).catch(function (e) {
        return { status: 'fail', code: '', error: (e && e.message) || String(e) };
      });
    }
    function probeExitErrorText(pr) {
      if (pr && pr.code === 'NO_CORE') return t('未找到本机 Clash / mihomo 内核，无法实测 CDN 节点出口（可用环境变量 MIHOMO_BIN 指定内核路径）');
      return t('出口实测失败：{0}', (pr && pr.error) || t('未知错误'));
    }
    // 统一的国家定位：先按服务器地址 DNS + IP 归属地查询（快，适合直连节点）；
    // 定位不了（CDN 前置 / 查询失败）且桌面端提供 nativeProbeExit 时，逐个节点经内核实际访问出口查询接口。
    function locateTargets(targets, nodeOf) {
      var out = targets.map(function () { return { status: 'fail', name: '' }; });
      var byServer = {};
      targets.forEach(function (tg, i) { (byServer[tg.server] = byServer[tg.server] || []).push(i); });
      var info = { probeTried: 0, probeErr: null };
      var chain = Promise.resolve();
      Object.keys(byServer).forEach(function (server) {
        chain = chain.then(function () {
          return lookupServerCountry(server).then(function (r) {
            var idxs = byServer[server];
            if (r.status === 'ok') {
              idxs.forEach(function (i) { out[i] = { status: 'ok', name: r.name }; });
              return;
            }
            if (!window.nativeProbeExit) {
              idxs.forEach(function (i) { out[i] = { status: r.status, name: '' }; });
              return;
            }
            var seq = Promise.resolve();
            idxs.forEach(function (i) {
              seq = seq.then(function () {
                info.probeTried++;
                return probeExitViaCore(nodeOf(targets[i])).then(function (pr) {
                  if (pr.status === 'ok') { out[i] = { status: 'ok', name: pr.name }; return; }
                  out[i] = { status: r.status, name: '' };
                  if (pr.status !== 'unavailable' && pr.error && !info.probeErr) info.probeErr = pr;
                  else if (pr.status !== 'unavailable' && pr.code && !info.probeErr) info.probeErr = pr;
                });
              });
            });
            return seq;
          });
        });
      });
      return chain.then(function () {
        var counts = { ok: 0, cdn: 0, fail: 0 };
        out.forEach(function (o) { counts[o.status] = (counts[o.status] || 0) + 1; });
        return { results: out, counts: counts, probeTried: info.probeTried, probeErr: info.probeErr };
      });
    }
    function lookupServerCountry(server) {
      function geo(ip) {
        if (Core.isCloudflareIp(ip)) return Promise.resolve({ status: 'cdn' });
        return fetchSubscription('https://ipwho.is/' + ip).then(function (txt) {
          var g = JSON.parse(txt);
          if (!g || !g.success || !g.country_code) return { status: 'fail' };
          var conn = g.connection || {};
          var orgTxt = (String(conn.isp || '') + ' ' + String(conn.org || '')).toLowerCase();
          if (conn.asn === 13335 || orgTxt.indexOf('cloudflare') !== -1) return { status: 'cdn' };
          var name = Core.countryNameByCode(g.country_code);
          return name ? { status: 'ok', name: name } : { status: 'fail' };
        }).catch(function () { return { status: 'fail' }; });
      }
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(server)) return geo(server);
      return fetchSubscription('https://dns.google/resolve?name=' + encodeURIComponent(server) + '&type=A').then(function (txt) {
        var dj = JSON.parse(txt);
        var ans = (dj.Answer || []).filter(function (a) { return a.type === 1 && /^\d{1,3}(\.\d{1,3}){3}$/.test(a.data); });
        if (ans.length) return geo(ans[0].data);
        return fetchSubscription('https://dns.google/resolve?name=' + encodeURIComponent(server) + '&type=AAAA').then(function (txt2) {
          var dj2 = JSON.parse(txt2);
          var ans2 = (dj2.Answer || []).filter(function (a) { return a.type === 28 && a.data.indexOf(':') !== -1; });
          if (!ans2.length) return { status: 'fail' };
          return geo(ans2[0].data);
        }).catch(function () { return { status: 'fail' }; });
      }).catch(function () { return { status: 'fail' }; });
    }
    function detectCountries(btn) {
      // 地点为空，或桌面端有内核可重测的 CF 节点（网页/移动端 CF 已标记，不再重复检测）
      var targets = subCandidates.filter(function (c) { return !c.location || (c.location === 'CF' && !!window.nativeProbeExit); });
      if (!targets.length) { msg($('sub-msg'), t('没有需要检测的节点（都已有国家）'), true); return; }
      btn.disabled = true; btn.textContent = t('检测中…');
      locateTargets(targets, function (c) {
        return { groupName: c.groupName || Core.ALL_GROUP, location: c.location || '', type: c.type, server: c.server, port: c.port, details: c.details || {} };
      }).then(function (loc) {
        var okN = 0, cdnN = 0, failN = 0;
        targets.forEach(function (c, i) {
          var r = loc.results[i];
          if (r.status === 'ok') { c.location = r.name; c.detectNote = ''; okN++; }
          else if (r.status === 'cdn') { c.location = 'CF'; c.detectNote = t('CDN 前置，出口国家不确定，地点记为 CF'); cdnN++; }
          else { c.detectNote = t('检测失败'); failN++; }
        });
        renderSubCandidates(); applyI18n($('sub-candidates'));
        var m = t('检测完成：{0} 个已定位，{1} 个 CDN 前置无法确定，{2} 个失败', okN, cdnN, failN);
        if (loc.probeErr && (cdnN || failN)) m += '；' + probeExitErrorText(loc.probeErr);
        msg($('sub-msg'), m, okN > 0);
      }).catch(function (e) {
        btn.disabled = false; btn.textContent = t('一键检测国家');
        msg($('sub-msg'), t('检测失败：{0}', (e && e.message) || e), false);
      });
    }
    $('parse-sub-btn').addEventListener('click', function () {
      var out = $('sub-msg');
      var text = $('sub-content').value;
      if (!text.trim()) { msg(out, t('请先粘贴要导入的内容'), false); return; }
      var target = importTargetGroup();
      var url = Core.extractSubUrl(text);
      if (!url) {
        // 粘贴的订阅内容 / 节点链接 / Clash YAML：解析成候选列表，可勾选、改地点、检测国家
        var built = buildCandidates(text, target);
        if (!built.cands.length) {
          resetSubResults();
          msg(out, built.errs.length ? t('没有从内容里解析出任何节点') + '（' + built.errs[0] + '）' : t('没有从内容里解析出任何节点'), false);
          return;
        }
        subDetectSeq++;
        subPending = { mode: 'content', raw: text, target: target, cands: built.cands, errs: built.errs };
        subCandidates = built.cands;
        renderSubCandidates(); applyI18n($('sub-candidates'));
        msg(out, t('已解析出 {0} 个节点，请勾选要添加的', built.cands.length), true);
        return;
      }
      // 订阅链接：只检测是否有效并显示节点数量（不铺开候选列表）
      var seq = ++subDetectSeq;
      resetSubResults();
      msg(out, t('正在检测订阅…'), true);
      fetchSubscription(url).then(function (content) {
        if (seq !== subDetectSeq) return;
        var curTarget = importTargetGroup();
        var built2 = buildCandidates(content, curTarget);
        if (!built2.cands.length) { msg(out, t('订阅无效：未解析到节点'), false); return; }
        subPending = { mode: 'url', raw: text, url: url, target: curTarget, cands: built2.cands, errs: built2.errs };
        renderSubDetected(subPending); applyI18n($('sub-candidates'));
        // 摘要卡里已有「订阅有效 + 节点数」，这里清空重复的行内提示，只弹一次 toast
        var succMsg = $('sub-msg');
        if (succMsg) { succMsg.textContent = ''; succMsg.className = 'msg'; }
        toast(t('订阅有效：共 {0} 个节点', built2.cands.length), true);
      }).catch(function (e) {
        if (seq !== subDetectSeq) return;
        msg(out, t('订阅无效：拉取失败（{0}）', (e && e.message) || 'network error'), false);
      });
    });
    // 改动输入内容后清掉上一次的解析结果，避免拿着旧结果去导入
    $('sub-content').addEventListener('input', function () {
      if (!subPending) return;
      if ($('sub-content').value === subPending.raw) return;
      subDetectSeq++;
      resetSubResults();
      var sm = $('sub-msg');
      if (sm) { sm.textContent = ''; sm.className = 'msg'; }
    });
    $('sub-candidates').addEventListener('change', function (e) {
      if (e.target.matches('input[type="checkbox"][data-ci]')) updateCandCount();
    });
    $('sub-candidates').addEventListener('input', function (e) {
      if (!e.target.matches('.cand-loc')) return;
      var c = subCandidates[Number(e.target.dataset.ci)];
      if (!c) return;
      c.location = e.target.value.trim();
      var row = e.target.closest('.cand-row');
      var nmEl = row && row.querySelector('.cand-name');
      if (nmEl) nmEl.textContent = Core.buildNodeName({ groupName: c.groupName || Core.ALL_GROUP, location: c.location || t('未知'), server: c.server, port: c.port });
    });
    $('sub-candidates').addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      var boxes = $('sub-candidates').querySelectorAll('input[type="checkbox"][data-ci]');
      if (btn.id === 'cand-all-btn') { boxes.forEach(function (b) { b.checked = true; }); updateCandCount(); return; }
      if (btn.id === 'cand-none-btn') { boxes.forEach(function (b) { b.checked = false; }); updateCandCount(); return; }
      if (btn.id === 'cand-detect-btn') { detectCountries(btn); return; }
      if (btn.id === 'sub-import-all-btn') {
        if (!subPending || subPending.mode !== 'url' || !subPending.cands.length) return;
        var pendingUrl = subPending;
        var targetUrl = importTargetGroup();
        resetSubResults();
        $('sub-content').value = '';
        importCandidates(remapCandidates(pendingUrl.cands, pendingUrl, targetUrl), pendingUrl.errs || [], $('sub-msg'));
        return;
      }
      if (btn.id === 'cand-add-btn') {
        var pendingContent = subPending;
        var targetContent = importTargetGroup();
        var picked = [];
        boxes.forEach(function (b) { if (b.checked) picked.push(subCandidates[Number(b.dataset.ci)]); });
        if (!picked.length) { msg($('sub-msg'), t('请先勾选要添加的节点'), false); return; }
        resetSubResults();
        $('sub-content').value = '';
        importCandidates(remapCandidates(picked, pendingContent, targetContent), [], $('sub-msg'));
      }
    });

    // 路由页：分组
    $('rtab-groups').addEventListener('click', function () { setRoutingView('groups'); });
    $('rtab-rules').addEventListener('click', function () { setRoutingView('rules'); });
    $('add-group-btn').addEventListener('click', function () {
      var res = Core.addGroup(state, $('new-group-name').value);
      var out = $('group-msg');
      if (!res.ok) { msg(out, res.error, false); return; }
      $('new-group-name').value = '';
      save(); renderAll();
      msg(out, t('分组已创建'), true);
    });
    $('policy-list').addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      var name = btn.getAttribute('data-name');
      openPolicy[name] = !openPolicy[name];
      renderGroups();
      applyI18n($('policy-list'));
    });
    $('group-list').addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      var name = btn.getAttribute('data-name');
      var out = $('group-msg');
      var card = btn.closest('.entity-card');
      var gact = btn.getAttribute('data-gact');
      if (gact === 'rename') {
        card.querySelector('[data-view="btns"]').style.display = 'none';
        var mv0 = card.querySelector('[data-view="move"]'); if (mv0) mv0.style.display = 'none';
        var ed = card.querySelector('[data-view="edit"]');
        ed.style.display = '';
        var inp = ed.querySelector('input'); if (inp) { inp.focus(); inp.select(); }
        return;
      }
      if (gact === 'move') {
        card.querySelector('[data-view="btns"]').style.display = 'none';
        var ed0 = card.querySelector('[data-view="edit"]'); if (ed0) ed0.style.display = 'none';
        var mv = card.querySelector('[data-view="move"]');
        if (mv) mv.style.display = '';
        return;
      }
      if (gact === 'cancel') { renderGroups(); applyI18n($('group-list')); return; }
      if (gact === 'save-rename') {
        var input = card.querySelector('[data-field="rename"]');
        var res = Core.renameGroup(state, name, input ? input.value : '');
        if (!res.ok) { msg(out, res.error, false); return; }
        msg(out, t('已改名，同步更新了 {0} 个节点', res.updatedNodes), true);
      } else if (gact === 'save-move') {
        var sel = card.querySelector('[data-field="move-target"]');
        var target = sel ? sel.value : '';
        var res3 = Core.moveGroupNodes(state, name, target);
        if (!res3.ok) { msg(out, res3.error, false); return; }
        var m3 = t('已移动 {0} 个节点到「{1}」', res3.moved, target);
        if (res3.skipped) m3 += t('，{0} 个因重名留在原分组', res3.skipped);
        msg(out, m3, true);
      } else if (gact === 'del') {
        var r2 = Core.deleteGroup(state, name);
        if (!r2.ok) { msg(out, r2.error, false); return; }
        msg(out, t('分组已删除'), true);
      }
      save(); renderAll();
    });

    // 路由页：规则
    $('rule-list').addEventListener('change', function (e) {
      var el = e.target;
      var idx = Number(el && el.dataset ? el.dataset.idx : NaN);
      if (el.closest && el.closest('.rule-target-sel')) {
        state.rules[idx].target = el.value; save(); renderRules(); refreshPreviewOnly(); applyI18n($('rule-list')); return;
      }
      if (el.closest && el.closest('.rule-name-input')) {
        state.rules[idx].name = el.value.trim(); save(); renderRules(); refreshPreviewOnly(); applyI18n($('rule-list')); return;
      }
      if (el.closest && el.closest('.rule-tag-input')) {
        state.rules[idx].tag = el.value.trim(); save(); renderRules(); refreshPreviewOnly(); applyI18n($('rule-list')); return;
      }
      if (el.closest && el.closest('.rule-order-input')) {
        var from = idx;
        var want = parseInt(el.value, 10);
        if (!isFinite(want)) want = from + 1;
        want = Math.max(1, Math.min(state.rules.length, want));
        if (Core.moveRule(state.rules, from, want - 1)) {
          save(); renderRules(); refreshPreviewOnly(); applyI18n($('rule-list'));
        } else {
          el.value = from + 1;
        }
      }
    });
    $('rule-list').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      var el = e.target;
      if (el && el.classList && (el.classList.contains('rule-order-input') || el.classList.contains('rule-name-input') || el.classList.contains('rule-tag-input'))) {
        e.preventDefault();
        el.blur();
      }
    });
    $('rule-list').addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      var i = Number(btn.dataset.idx);
      var act = btn.getAttribute('data-ract');
      if (act === 'del') state.rules.splice(i, 1);
      else if (act === 'up') { if (!Core.moveRule(state.rules, i, i - 1)) return; }
      else if (act === 'down') { if (!Core.moveRule(state.rules, i, i + 1)) return; }
      else return;
      save(); renderRules(); refreshPreviewOnly(); applyI18n($('rule-list'));
    });
    $('rule-type').addEventListener('change', syncRuleType);
    $('add-rule-btn').addEventListener('click', function () {
      var ty = $('rule-type').value;
      var payload = ty === 'RULE-SET' ? $('rule-provider').value : $('rule-payload').value.trim();
      if (ty !== 'MATCH' && !payload) { msg($('rule-msg'), t('请输入规则值'), false); return; }
      var newRule = {
        type: ty, payload: ty === 'MATCH' ? '' : payload, target: $('rule-target').value,
        noResolve: $('rule-noresolve').checked && ty !== 'MATCH', builtin: false,
        name: $('rule-name').value.trim(), tag: $('rule-tag') ? $('rule-tag').value.trim() : ''
      };
      if (ty === 'MATCH') {
        // 自定义 MATCH 仍插在已有 MATCH 之前（保持兜底语义）
        var matchIdx = -1;
        for (var ri = 0; ri < state.rules.length; ri++) { if (state.rules[ri].type === 'MATCH') { matchIdx = ri; break; } }
        if (matchIdx === -1) state.rules.push(newRule); else state.rules.splice(matchIdx, 0, newRule);
      } else {
        // 新自定义规则默认插入到局域网规则（private / private_ip）之后
        var insIdx = Core.customRuleInsertIndex(state.rules);
        state.rules.splice(insIdx, 0, newRule);
      }
      $('rule-payload').value = '';
      $('rule-name').value = '';
      if ($('rule-tag')) $('rule-tag').value = '';
      save(); renderRules(); refreshPreviewOnly(); applyI18n($('rule-list'));
      msg($('rule-msg'), t('规则已添加'), true);
    });
    $('reset-rules-btn').addEventListener('click', function () {
      if (!window.confirm(t('确定要恢复默认分流规则吗？'))) return;
      state.rules = Core.defaultRules(state.settings.template);
      save(); renderRules(); refreshPreviewOnly(); applyI18n($('rule-list'));
      msg($('rule-msg'), t('已恢复默认规则'), true);
    });

    // 设置：语言
    if (window.I18N_LANGS && $('lang-select')) {
      var sel = $('lang-select');
      sel.innerHTML = window.I18N_LANGS.map(function (l) {
        return '<option value="' + l.code + '">' + l.name + '</option>';
      }).join('');
      sel.value = window.i18nGetLang ? window.i18nGetLang() : 'zh-CN';
      sel.setAttribute('data-no-i18n', '');
      sel.addEventListener('change', function () {
        if (window.i18nSetLang) window.i18nSetLang(sel.value);
        renderAll();
      });
    }
    function bindTunCheck(id, key) {
      var el = $(id);
      if (!el) return null;
      el.checked = !state.settings || state.settings[key] !== false;
      el.addEventListener('change', function () {
        if (!state.settings) state.settings = {};
        state.settings[key] = el.checked;
        save();
        syncTunDeps();
        refreshPreviewOnly();
      });
      return el;
    }
    var tunEnableChk = bindTunCheck('tun-enable', 'tunEnable');
    var tunAutoChk = bindTunCheck('tun-auto-route', 'tunAutoRoute');
    var tunStrictChk = bindTunCheck('tun-strict-route', 'tunStrictRoute');
    var tunBypassChk = bindTunCheck('tun-bypass-lan', 'tunBypassLan');
    function syncTunDeps() {
      var on = !tunEnableChk || tunEnableChk.checked;
      var auto = on && (!tunAutoChk || tunAutoChk.checked);
      if (tunAutoChk) tunAutoChk.disabled = !on;
      if (tunStrictChk) tunStrictChk.disabled = !auto;
      if (tunBypassChk) tunBypassChk.disabled = !auto;
    }
    syncTunDeps();
    var dnsSel = $('dns-scheme');
    dnsSel.value = (state.settings && state.settings.dnsScheme) || 'bettbox';
    dnsSel.addEventListener('change', function () {
      state.settings.dnsScheme = dnsSel.value; save(); refreshPreviewOnly();
    });
    var hostsChk = $('hosts-optimize');
    hostsChk.checked = !state.settings || state.settings.hostsOptimize !== false;
    hostsChk.addEventListener('change', function () {
      state.settings.hostsOptimize = hostsChk.checked; save(); refreshPreviewOnly();
    });
    var intranetInput = $('intranet-domains');
    intranetInput.value = ((state.settings && state.settings.intranetDomains) || []).join('\n');
    intranetInput.addEventListener('change', function () {
      var r = Core.parseIntranetDomains(intranetInput.value);
      if (!r.ok) { msg($('intranet-msg'), r.error, false); return; }
      state.settings.intranetDomains = r.list;
      save();
      intranetInput.value = r.list.join('\n');
      refreshPreviewOnly();
      msg($('intranet-msg'), r.list.length ? t('已保存 {0} 条内网域名', r.list.length) : t('已清空内网域名'), true);
    });
    var regionSel = $('region-group-type');
    regionSel.value = (state.settings && state.settings.regionGroupType) || 'select';
    regionSel.addEventListener('change', function () {
      state.settings.regionGroupType = regionSel.value; save(); refreshPreviewOnly();
    });
    var preChk = $('check-prerelease');
    preChk.checked = !!(state.settings && state.settings.checkPrerelease);
    preChk.addEventListener('change', function () {
      state.settings.checkPrerelease = preChk.checked; save();
    });
    $('check-update-btn').addEventListener('click', function () { checkForUpdates(true); });
    $('update-now-btn').addEventListener('click', function () { startInAppUpdate(); });
    $('update-later-btn').addEventListener('click', function () { closeModal('update-modal'); });
    var folderBtn = $('update-open-folder-btn');
    if (folderBtn) folderBtn.addEventListener('click', function () { if (window.nativeOpenUpdateFolder) window.nativeOpenUpdateFolder(); });

    // 数据与备份
    $('export-json-btn').addEventListener('click', function () {
      download('node-yml-config-backup.json', JSON.stringify(state, null, 2), 'application/json');
      msg($('export-msg'), t('已导出数据备份'), true);
    });
    $('import-json-input').addEventListener('change', function () {
      var file = this.files[0]; if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var s = JSON.parse(reader.result);
          if (!s || !Array.isArray(s.nodes) || !Array.isArray(s.groups) || !Array.isArray(s.subscriptions)) throw new Error(t('格式不对'));
          state = migrateState(s); save(); renderAll();
          syncSettingsUI();
          msg($('export-msg'), t('备份已导入'), true);
        } catch (err) { msg($('export-msg'), t('导入失败：{0}', err.message), false); }
      };
      reader.readAsText(file);
      this.value = '';
    });
    function allLinks() { return state.nodes.map(function (n) { return Core.buildShareLink(n); }); }
    $('copy-links-btn').addEventListener('click', function () {
      if (!state.nodes.length) { msg($('export-msg'), t('还没有节点可导出'), false); return; }
      copyText(allLinks().join('\n'));
      msg($('export-msg'), t('全部 {0} 个节点的链接已复制', state.nodes.length), true);
    });
    $('download-links-btn').addEventListener('click', function () {
      if (!state.nodes.length) { msg($('export-msg'), t('还没有节点可导出'), false); return; }
      download('node-links.txt', allLinks().join('\n'), 'text/plain');
      msg($('export-msg'), t('已生成链接清单'), true);
    });
    $('quick-sub-close2').addEventListener('click', function () { closeModal('quick-sub-modal'); });
    $('quick-sub-copy').addEventListener('click', function () {
      var inp = $('quick-sub-url');
      if (!inp.value) return;
      copyText(inp.value);
      msg($('quick-sub-msg'), t('已复制订阅链接'), true);
    });
  }
  // 导入备份或旧数据后同步设置控件的显示值
  function syncSettingsUI() {
    var s = state.settings || {};
    if ($('dns-scheme')) $('dns-scheme').value = s.dnsScheme || 'bettbox';
    if ($('hosts-optimize')) $('hosts-optimize').checked = s.hostsOptimize !== false;
    if ($('intranet-domains')) $('intranet-domains').value = (s.intranetDomains || []).join('\n');
    ['tunEnable', 'tunAutoRoute', 'tunStrictRoute', 'tunBypassLan'].forEach(function (k) {
      var id = 'tun-' + k.replace(/[A-Z]/g, function (m) { return '-' + m.toLowerCase(); });
      if ($(id)) $(id).checked = s[k] !== false;
    });
    if ($('region-group-type')) $('region-group-type').value = s.regionGroupType || 'select';
    if ($('check-prerelease')) $('check-prerelease').checked = !!s.checkPrerelease;
  }

  // ================================================================== 初始化
  loadUiPrefs();
  if (!loadIssue) save();
  syncSourcesWithSubscriptions();
  applySources();
  applySavedNodeOrder();
  if (!loadIssue) save();

  $('app-version').textContent = 'v' + APP_VERSION;
  $('top-version').textContent = 'v' + APP_VERSION;
  bind();
  syncSettingsUI();
  syncRuleType();
  if (window.matchMedia) {
    var mq = window.matchMedia('(max-width: 1120px)');
    if (mq.addEventListener) mq.addEventListener('change', handleBreakpoint);
    else if (mq.addListener) mq.addListener(handleBreakpoint);
  }
  if (isCompact()) document.body.setAttribute('data-nav', activeTab);
  setRoutingView(routingView);
  syncNavUI();
  renderAll();
  setTab(activeTab);
  // 平台标记：桌面原生 / 移动原生（供分支样式与细节使用）
  try {
    var cap = window.Capacitor;
    if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) document.body.classList.add('native-app');
    if (window.nativeUpdate) document.body.classList.add('native-desktop');
  } catch (e) { /* 忽略 */ }

  if (loadIssue) {
    if (loadIssue.kind === 'corrupt') {
      toast(loadIssue.backupKey
        ? t('本地数据读取失败，原数据已备份为「{0}」，当前以空列表启动', loadIssue.backupKey)
        : t('本地数据读取失败，且原数据备份失败，当前以空列表启动'), false);
    } else {
      toast(t('无法读取本地存储，当前以空列表启动'), false);
    }
  }
  checkForUpdates(false);
  // 后台读取各订阅源的用量统计（10 分钟内不重复，不阻塞界面；桌面端由本地拉取采集）
  setTimeout(function () { refreshQuotas(null, false); }, 1500);
})();
