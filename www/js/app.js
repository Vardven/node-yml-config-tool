/* app.js — UI 层：状态存 localStorage，初始状态完全为空 */
(function () {
  'use strict';
  var Core = window.NodeYmlCore;
  var KEY = 'node-yml-config-tool-state-v1';
  var QUICK_MODE_KEY = 'node-yml-config-tool-ui-mode';
  var TEMPLATES_KEY = 'node-yml-config-tool-templates-v1';
  var loadIssue = null;
  var state = load();
  var editingNodeId = null;
  var revealSubs = {};
  var uiMode = loadUiMode();
  var quickParsed = {};
  var quickOpenGroups = {};
  var quickDebounce = null;
  var quickView = 'visual';
  // 高级模式（左侧预览 + 右侧细分设置）独立状态
  var advOpenGroups = {};
  var advDragGroup = null;
  var advDragNode = null;
  var advDragSource = null;
  var advView = 'visual';
  var advDebounce = null;

  function loadUiMode() {
    try {
      var m = localStorage.getItem(QUICK_MODE_KEY);
      if (m === 'quick' || m === 'advanced') return m;
    } catch (e) { /* 忽略 */ }
    var cap = window.Capacitor;
    var native = typeof window.nativeFetch === 'function' || !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
    return native ? 'advanced' : 'quick';
  }

  function load() {
    // 损坏数据由 Core 另存备份并返回 issue，绝不静默覆盖原数据
    var res = Core.loadStateFromStorage(localStorage, KEY);
    if (res.issue) { loadIssue = res.issue; return res.state; }
    return migrateState(res.state);
  }
  function migrateState(s) {
    var hadTemplate = !!(s.settings && s.settings.template);
    var freshEmpty = !s.settings || (Object.keys(s.settings).length === 0 && !(s.nodes || []).length && !(s.groups || []).length && !(s.subscriptions || []).length);
    (s.nodes || []).forEach(function (n) { if (n && n.details) Core.normalizeDetails(n.details); });
    // 旧版内置「默认」分组改为内置策略组「全部节点」
    s.groups = (s.groups || []).filter(function (g) { return g !== '默认' && g !== Core.ALL_GROUP; });
    s.nodes.forEach(function (n) { if (n.groupName === '默认') n.groupName = Core.ALL_GROUP; });
    if (!s.settings || typeof s.settings !== 'object') s.settings = {};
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
    // 分流预览拖动自定义的分组顺序（空数组表示使用标准顺序）
    if (!Array.isArray(s.settings.groupOrder)) s.settings.groupOrder = [];
    // 快捷模式节点源：旧数据没有时按现有订阅生成，并补一个空白粘贴源
    if (!Array.isArray(s.settings.quickSources)) {
      var qs = [];
      (s.subscriptions || []).forEach(function (sub) {
        qs.push({ id: Core.uid(), kind: 'url', name: sub.name || '', url: sub.url || '', subId: sub.id, collapsed: false });
      });
      if (!qs.length) qs.push({ id: Core.uid(), kind: 'url', name: '', url: '', subId: '', collapsed: false });
      qs.push({ id: Core.uid(), kind: 'paste', content: '', collapsed: false });
      s.settings.quickSources = qs;
    }
    if (!Array.isArray(s.rules)) { s.rules = Core.defaultRules(s.settings.template); s.rulesScheme = 'bettbox1'; return s; }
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
    // 旧版内置规则里 MATCH 之后的 NETWORK,UDP,REJECT 是永不生效的死规则：升级时清理，
    // 只清理带 builtin 标记的旧内置项，用户自己添加的同规则保留不动
    if (s.rulesScheme === 'bettbox1') s.rules = Core.stripRetiredBuiltinRules(s.rules);
    // 内置（默认）规则完全锁定：每次加载都按类型+值与出厂默认对齐——
    // 目标/no-resolve 被旧版本改过的强制改回，缺失的默认规则按规范位置补回；
    // 用户自加规则（匹配不上默认签名的）原样保留，位置与名称不动。
    // 默认规则里允许同签名出现多次（如 private_ip 出现两次），按出现次数逐个对齐。
    var defs = Core.defaultRules(s.settings.template);
    var canonIdx = {};
    var defCount = {};
    var defQueue = {};
    defs.forEach(function (d, ix) {
      var key = d.type + '|' + (d.payload || '');
      if (canonIdx[key] === undefined) canonIdx[key] = ix;
      defCount[key] = (defCount[key] || 0) + 1;
      (defQueue[key] = defQueue[key] || []).push(ix);
    });
    var matchedCount = {};
    var matchedDefs = {};
    s.rules.forEach(function (r) {
      var key = r.type + '|' + (r.payload || '');
      if (canonIdx[key] !== undefined && (matchedCount[key] || 0) < (defCount[key] || 0)) {
        var dix = defQueue[key][matchedCount[key] || 0];
        var d = defs[dix];
        r.target = d.target;
        if (d.noResolve) r.noResolve = true; else delete r.noResolve;
        r.builtin = true;
        matchedCount[key] = (matchedCount[key] || 0) + 1;
        matchedDefs[dix] = true;
      } else {
        r.builtin = false;
      }
    });
    defs.forEach(function (d, ix) {
      if (matchedDefs[ix]) return;
      var pos = s.rules.length;
      for (var i = 0; i < s.rules.length; i++) {
        var k2 = s.rules[i].type + '|' + (s.rules[i].payload || '');
        if (s.rules[i].builtin && canonIdx[k2] !== undefined && canonIdx[k2] > ix) { pos = i; break; }
      }
      var copy = {}; Object.keys(d).forEach(function (k) { copy[k] = d[k]; });
      s.rules.splice(pos, 0, copy);
      matchedDefs[ix] = true;
    });
    return s;
  }
  function save() { localStorage.setItem(KEY, JSON.stringify(state)); }
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function msg(el, text, ok) {
    el.textContent = text || '';
    el.className = 'msg ' + (ok ? 'ok' : 'err');
    applyI18n(el);
    if (text) toast(text, ok);
  }
  // 屏幕底部悬浮提示：pointer-events:none，不挡滑动和点击，几秒后自动消失
  var toastTimer = null;
  function toast(text, ok) {
    var el = $('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = text || '';
    el.className = 'toast show ' + (ok ? 'ok' : 'err');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast'; }, 2800);
  }
  var t = window.t || function (s) { return s; };
  function applyI18n(root) { if (window.i18nApply) window.i18nApply(root || document.body); }

  // ---------------------------------------------------------------- 节点列表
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
  var selectedNodeIds = {};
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
  function renderNodes() {
    var list = filteredNodeList();
    $('node-count').textContent = t('共 {0} 个节点', state.nodes.length) + (list.length !== state.nodes.length ? t('，筛选后 {0} 个', list.length) : '');
    $('node-empty').style.display = state.nodes.length ? 'none' : 'block';
    $('node-list').innerHTML = list.map(function (n) {
      var name = Core.buildNodeName(n);
      var order = state.nodes.indexOf(n) + 1;
      var proto = String(n.type || '').toLowerCase();
      return '<div class="adv-node-row" data-node-id="' + esc(n.id) + '">' +
        '<input type="checkbox" class="node-check" data-id="' + esc(n.id) + '"' + (selectedNodeIds[n.id] ? ' checked' : '') + ' aria-label="' + esc(t('选择')) + '">' +
        '<span class="proto-badge proto-' + esc(proto) + '">' + esc(n.type) + '</span>' +
        '<strong class="adv-node-name" title="' + esc(name) + '">' + esc(name) + '</strong>' +
        '<span class="adv-node-order"><span class="adv-order-label">' + esc(t('顺序')) + '</span><span class="adv-order-num">' + order + '</span></span>' +
        '<button type="button" data-act="up" data-id="' + esc(n.id) + '" title="' + esc(t('上移')) + '" aria-label="' + esc(t('上移')) + '"' + (order === 1 ? ' disabled' : '') + '>↑</button>' +
        '<button type="button" data-act="down" data-id="' + esc(n.id) + '" title="' + esc(t('下移')) + '" aria-label="' + esc(t('下移')) + '"' + (order === state.nodes.length ? ' disabled' : '') + '>↓</button>' +
        '<button type="button" data-act="link" data-id="' + esc(n.id) + '">' + esc(t('复制链接')) + '</button>' +
        '<button type="button" data-act="edit" data-id="' + esc(n.id) + '">' + esc(t('编辑')) + '</button>' +
        '<button type="button" data-act="del" data-id="' + esc(n.id) + '" class="danger">' + esc(t('删除')) + '</button>' +
        '</div>';
    }).join('');
    // 分组筛选下拉
    var cur = $('node-group-filter').value;
    $('node-group-filter').innerHTML = '<option value="">全部分组</option>' + Core.listGroups(state).map(function (g) {
      return '<option value="' + esc(g.name) + '"' + (g.name === cur ? ' selected' : '') + '>' + esc(g.name) + '</option>';
    }).join('');
    updateBatchBar();
    renderSubGroupSelect();
  }
  // 订阅导入的目标分组：下拉选已有分组，或选「新建分组…」后填新名
  function renderSubGroupSelect() {
    var sel = $('sub-content-group');
    if (!sel) return;
    var cur = sel.value;
    var names = Core.listGroups(state).map(function (g) { return g.name; });
    sel.innerHTML = names.map(function (n) {
      return '<option value="' + esc(n) + '"' + (n === cur ? ' selected' : '') + '>' + esc(n) + '</option>';
    }).join('') + '<option value="__new__"' + (cur === '__new__' ? ' selected' : '') + '>＋ ' + t('新建分组…') + '</option>';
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

  // ---------------------------------------------------------------- 分组
  var openPolicy = {};
  function renderGroups() {
    var policyHtml = Core.POLICY_GROUPS.map(function (pg) {
      var members = Core.policyGroupMembers(state, pg.name);
      var open = !!openPolicy[pg.name];
      return '<div class="card"><div class="card-head"><strong>' + esc(pg.name) + '</strong><span>' + esc(t('{0} 个节点', members.length)) + '</span></div>' +
        '<div class="row"><button data-pact="view" data-name="' + esc(pg.name) + '">' + (open ? '收起' : '查看节点') + '</button></div>' +
        (open ? '<div class="member-list">' + (members.length ? members.map(function (n) { return '<div class="member-item">' + esc(Core.buildNodeName(n)) + '</div>'; }).join('') : '<div class="hint">暂无节点</div>') + '</div>' : '') +
        '</div>';
    }).join('');
    // 订阅分组：与导出配置一致，每个订阅自动生成一个同名分组挂在「手动选择」下；
    // 成员是订阅在客户端加载的节点，工具内不拉取、不计数
    var subHtml = Core.subscriptionGroupNames(state).map(function (name) {
      return '<div class="card"><div class="card-head"><strong>' + esc(name) + '</strong><span>' + esc(t('订阅分组')) + '</span></div>' +
        '<div class="hint">节点由该订阅提供，导出配置后在客户端里加载；订阅改名或删除后此分组随之变化。</div></div>';
    }).join('');
    $('policy-list').innerHTML = policyHtml + subHtml;
    var groups = Core.listGroups(state).filter(function (g) { return g.custom; });
    $('group-empty').style.display = groups.length ? 'none' : 'block';
    $('group-list').innerHTML = groups.map(function (g) {
      var targets = Core.listGroups(state).filter(function (x) { return x.name !== g.name; }).map(function (x) {
        return '<option value="' + esc(x.name) + '">' + esc(x.name) + '</option>';
      }).join('');
      return '<div class="card"><div class="card-head"><strong>' + esc(g.name) + '</strong><span>' + esc(t('{0} 个节点', g.count)) + '</span></div>' +
        '<div class="row" data-view="btns">' +
        '<button data-gact="rename" data-name="' + esc(g.name) + '">重命名</button>' +
        (g.count > 0 ? '<button data-gact="move" data-name="' + esc(g.name) + '">移动节点</button>' : '') +
        '<button data-gact="del" data-name="' + esc(g.name) + '" class="danger">删除</button>' +
        '</div>' +
        '<div class="row" data-view="edit" style="display:none">' +
        '<input type="text" data-field="rename" value="' + esc(g.name) + '">' +
        '<button data-gact="save-rename" data-name="' + esc(g.name) + '">保存</button>' +
        '<button data-gact="cancel" data-name="' + esc(g.name) + '">取消</button>' +
        '</div>' +
        '<div class="row" data-view="move" style="display:none">' +
        '<label>移动到分组：<select data-field="move-target">' + targets + '</select></label>' +
        '<button data-gact="save-move" data-name="' + esc(g.name) + '" class="primary">确认移动</button>' +
        '<button data-gact="cancel" data-name="' + esc(g.name) + '">取消</button>' +
        '</div></div>';
    }).join('');
    renderGroupSelect();
  }
  function cssId(name) { return 'g' + Array.prototype.map.call(name, function (c) { return c.charCodeAt(0).toString(36); }).join(''); }
  // 分组选择：真下拉框，列出全部分组；选「＋ 新建分组…」后出现输入框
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
    var cur = getGroupValue();
    var names = groupNames();
    $('f-group-select').innerHTML = names.map(function (n) {
      return '<option value="' + esc(n) + '">' + esc(n) + '</option>';
    }).join('') + '<option value="__new__">＋ 新建分组…</option>';
    setGroupValue(cur || Core.ALL_GROUP);
  }

  // ---------------------------------------------------------------- 订阅
  function renderSubs() {
    $('sub-empty').style.display = state.subscriptions.length ? 'none' : 'block';
    $('sub-list').innerHTML = state.subscriptions.map(function (s) {
      var shown = revealSubs[s.id] ? s.url : Core.maskUrl(s.url);
      return '<div class="card"><div class="card-head"><strong>' + esc(s.name) + '</strong></div>' +
        '<div class="url-line">' + esc(shown) + '</div>' +
        '<div class="row">' +
        '<button data-sact="toggle" data-id="' + s.id + '">' + (revealSubs[s.id] ? '隐藏' : '显示') + '</button>' +
        '<button data-sact="rename" data-id="' + s.id + '">改名</button>' +
        '<button data-sact="url" data-id="' + s.id + '">换链接</button>' +
        '<button data-sact="del" data-id="' + s.id + '" class="danger">删除</button>' +
        '</div>' +
        '<div class="row sub-edit" data-edit="rename" style="display:none">' +
        '<input type="text" data-field="name" value="' + esc(s.name) + '">' +
        '<button data-sact="save-name" data-id="' + s.id + '">保存</button>' +
        '<button data-sact="cancel" data-id="' + s.id + '">取消</button>' +
        '</div>' +
        '<div class="row sub-edit" data-edit="url" style="display:none">' +
        '<input type="text" data-field="url" value="' + esc(s.url) + '">' +
        '<button data-sact="save-url" data-id="' + s.id + '">保存</button>' +
        '<button data-sact="cancel" data-id="' + s.id + '">取消</button>' +
        '</div></div>';
    }).join('');
  }

  // ------------------------------------------------------------ 分流规则页
  function ruleText(r) {
    if (r.type === 'MATCH') return 'MATCH';
    return r.type + ',' + r.payload + (r.noResolve ? ' · no-resolve' : '');
  }
  function renderRules() {
    var targets = Core.ruleTargets(state);
    var box = $('rule-list');
    box.innerHTML = state.rules.map(function (r, i) {
      var opts = targets.map(function (tg) {
        return '<option value="' + esc(tg) + '"' + (tg === r.target ? ' selected' : '') + '>' + esc(tg) + '</option>';
      }).join('');
      var nameInput = r.builtin ? '' :
        '<input class="rule-name-input" data-idx="' + i + '" value="' + esc(r.name || '') + '" placeholder="' + esc(t('规则名称（可选）')) + '">';
      var targetHtml = r.builtin
        ? '<span class="rule-target-text">' + esc(r.target) + '</span>'
        : '<select class="rule-target-sel" data-idx="' + i + '">' + opts + '</select>';
      var acts = r.builtin
        ? '<span class="rule-badge">' + esc(t('默认')) + '</span>'
        : '<button data-ract="up" data-idx="' + i + '"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
          '<button data-ract="down" data-idx="' + i + '"' + (i === state.rules.length - 1 ? ' disabled' : '') + '>↓</button>' +
          '<button data-ract="del" data-idx="' + i + '">' + esc(t('删除')) + '</button>';
      return '<div class="rule-row">' + nameInput + '<span class="rule-text">' + esc(ruleText(r)) + '</span>' +
        targetHtml + acts + '</div>';
    }).join('');
    var warn = $('rule-warn');
    if (warn) {
      var after = Core.countRulesAfterMatch(state.rules);
      if (after > 0) {
        warn.textContent = t('MATCH 之后有 {0} 条规则不会生效，请用 ↑ 移到 MATCH 之前（导出时会自动忽略 MATCH 之后的规则）', after);
        warn.style.display = '';
      } else {
        warn.textContent = '';
        warn.style.display = 'none';
      }
    }
    $('rule-provider').innerHTML = Core.RULE_PROVIDERS.map(function (p) { return '<option value="' + esc(p) + '">' + esc(p) + '</option>'; }).join('');
    var cur = $('rule-target').value;
    $('rule-target').innerHTML = targets.map(function (tg) { return '<option value="' + esc(tg) + '">' + esc(tg) + '</option>'; }).join('');
    if (cur && targets.indexOf(cur) !== -1) $('rule-target').value = cur;
    applyI18n(box);
  }
  function syncRuleType() {
    var ty = $('rule-type').value;
    $('rule-provider-row').style.display = ty === 'RULE-SET' ? '' : 'none';
    $('rule-payload-row').style.display = (ty === 'RULE-SET' || ty === 'MATCH') ? 'none' : '';
  }

  // ------------------------------------------------------------ 分流预览页
  // 实时渲染导出配置里的全部分流组及其成员/选项；支持拖动调整分组顺序和节点顺序
  function renderPreview() {
    var box = $('preview-list');
    if (!box) return;
    var groups = Core.previewGroups(state);
    $('preview-empty').style.display = groups.length ? 'none' : 'block';
    box.innerHTML = groups.map(function (g) {
      var badges = '<span class="badge">' + esc(g.groupType) + '</span>';
      if (g.defaultSelected) badges += '<span class="rule-badge">' + esc(t('默认：{0}', g.defaultSelected)) + '</span>';
      var countLabel = '';
      if (g.kind === 'subscription') countLabel = t('订阅分组');
      else if (g.kind === 'region' || g.kind === 'custom' || g.kind === 'manual') countLabel = t('{0} 个节点', g.nodeCount);
      else countLabel = t('{0} 个选项', g.options.length);

      var body = '';
      if (g.nodes && g.nodes.length) {
        body += '<div class="preview-members">' + g.nodes.map(function (n) {
          return '<div class="preview-node" draggable="true" data-preview-node="' + esc(n.id) + '" data-group="' + esc(g.name) + '">' +
            '<span class="drag-handle" title="' + esc(t('拖动调整节点顺序')) + '" aria-hidden="true">⋮⋮</span>' +
            '<span class="preview-node-name">' + esc(n.name) + '</span>' +
            '<span class="badge">' + esc(n.type || '') + '</span></div>';
        }).join('') + '</div>';
      }
      if (g.options && g.options.length) {
        body += '<div class="preview-options"><span class="hint">' + esc(t('可选成员：')) + '</span>' +
          g.options.map(function (o) { return '<span class="preview-chip">' + esc(o) + '</span>'; }).join('') + '</div>';
      }
      if (g.providerNotes && g.providerNotes.length) {
        g.providerNotes.forEach(function (note) { body += '<div class="hint">' + esc(t(note)) + '</div>'; });
      }
      if (g.kind === 'subscription') body += '<div class="hint">' + esc(t('节点由订阅提供，导出后在 Clash 客户端中加载。')) + '</div>';
      if ((!g.nodes || !g.nodes.length) && (!g.options || !g.options.length) && g.kind !== 'subscription') {
        body += '<div class="hint">' + esc(t('暂无可显示的节点')) + '</div>';
      }
      return '<div class="card preview-group" draggable="true" data-preview-group="' + esc(g.name) + '">' +
        '<div class="card-head preview-head">' +
        '<span class="drag-handle" title="' + esc(t('拖动调整分组顺序')) + '" aria-hidden="true">⋮⋮</span>' +
        '<strong class="preview-group-name">' + esc(g.name) + '</strong>' +
        '<span class="badges">' + badges + '</span>' +
        '<span class="hint preview-count">' + esc(countLabel) + '</span>' +
        '</div>' + body + '</div>';
    }).join('');
  }

  function renderAll() { renderNodes(); renderGroups(); renderSubs(); renderRules(); renderPreview(); renderYaml(); renderQuick(); renderAdv(); applyI18n(); }
  function renderYaml() { $('yaml-out').value = Core.generateFullYaml(state); }

  // ---------------------------------------------------------------- 添加/编辑节点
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

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text); return; }
    var ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
  }
  // 把候选节点批量写入（批量粘贴链接 / 导入订阅内容共用）
  function importCandidates(cands, parseErrs, out) {
    var added = 0, dupCount = 0, suffixCount = 0, skipped = (parseErrs || []).slice();
    cands.forEach(function (c) {
      var res = Core.addNode(state, { groupName: c.groupName || Core.ALL_GROUP, location: c.location || t('未知'), type: c.type, server: c.server, port: c.port, details: c.details });
      if (res.ok) { added++; if (res.suffixed) suffixCount++; } else if (res.dup) dupCount++; else skipped.push(res.error);
    });
    save(); renderAll();
    var m = t('导入完成：成功 {0} 条', added);
    if (dupCount) m += t('，{0} 个节点重复没有导入', dupCount);
    if (suffixCount) m += t('，{0} 个同名节点已自动添加协议后缀', suffixCount);
    if (skipped.length) m += t('，跳过 {0} 条（{1}）', skipped.length, skipped[0]);
    msg(out, m, added > 0);
  }
  function onParse() {
    var text = $('link-input').value.trim();
    var out = $('parse-msg');
    if (!text) { msg(out, '请先粘贴分享链接', false); return; }
    var lines = text.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
    var first = lines[0] || '';
    // 链接被复制时折行成多行（后续行不含 ://）时，拼回完整链接再解析
    if (lines.length > 1 && first.indexOf('://') !== -1 && lines.slice(1).join('').indexOf('://') === -1) first = lines.join('');
    // 多条链接（一行一条）→ 批量直接导入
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
    if (!node.groupName) { msg(out, '请填分组名（可先到「分组」页新建，或直接输入新分组名）', false); return; }
    if (node.groupName !== Core.ALL_GROUP) {
      var gv = Core.validateGroupName(node.groupName);
      if (!gv.ok) { msg(out, gv.error, false); return; }
      node.groupName = gv.name;
    }
    if (!node.location) { msg(out, '请填地点名（建议用国家/地区名，如 日本、美国）', false); return; }
    if (!node.server || !node.port) { msg(out, '请填服务器地址和端口', false); return; }
    if (editingNodeId) {
      var idx = state.nodes.findIndex(function (n) { return n.id === editingNodeId; });
      if (idx === -1) { msg(out, '要编辑的节点不存在', false); return; }
      var others = state.nodes.filter(function (n) { return n.id !== editingNodeId; });
      var dup = others.some(function (n) { return Core.buildNodeName(n) === Core.buildNodeName(node); });
      if (dup) { msg(out, t('节点名重复：{0}', Core.buildNodeName(node)), false); return; }
      var idDup = others.some(function (n) { return n.groupName === node.groupName && Core.nodeIdentity(n) === Core.nodeIdentity(node); });
      if (idDup) { msg(out, t('节点重复：该分组里已有相同节点'), false); return; }
      node.id = editingNodeId;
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
    save(); renderAll();
  }

  // ------------------------------------------------------ 快捷模式（配置生成器）
  var quickDragSource = null;
  var quickDragGroup = null;
  var quickDragNode = null;

  function ensureQuickSources() {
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
          // 旧数据没有 name：沿用已关联订阅的当前名称（含高级模式里改过的名字）
          var linkedSub = src.subId ? (state.subscriptions || []).filter(function (x) { return x && x.id === src.subId; })[0] : null;
          src.name = linkedSub && linkedSub.name ? String(linkedSub.name) : '';
        }
      } else if (typeof src.content !== 'string') src.content = '';
      if (typeof src.collapsed !== 'boolean') src.collapsed = false;
    });
    if (!list.length) {
      list.push({ id: Core.uid(), kind: 'url', name: '', url: '', subId: '', collapsed: false });
      list.push({ id: Core.uid(), kind: 'paste', content: '', collapsed: false });
    }
    return list;
  }
  function syncQuickSourcesWithState() {
    var list = ensureQuickSources();
    var subById = {};
    (state.subscriptions || []).forEach(function (s) { if (s && s.id) subById[s.id] = s; });
    var filtered = list.filter(function (src) {
      return !(src.kind === 'url' && src.subId && !subById[src.subId]);
    });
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
  function findQuickSource(id) {
    return ensureQuickSources().filter(function (s) { return s.id === id; })[0] || null;
  }
  function parseQuickContent(text) {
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
        else {
          var det = Core.detectCountry({ remark: it.rawName, server: it.server });
          loc = det && det.loc ? det.loc : '';
        }
        out.cands.push({ type: it.type, server: it.server, port: it.port, details: it.details, groupName: g, location: loc });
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
  function applySavedQuickNodeOrder() {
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
  // 把左侧节点源同步进 state：URL 源 ↔ 订阅（proxy-providers），粘贴源 ↔ 节点
  function applyQuickSources() {
    var list = syncQuickSourcesWithState();
    var desiredOrder = [];
    list.forEach(function (src) {
      if (src.kind !== 'url') return;
      src.err = '';
      src.nameErr = '';
      var url = String(src.url || '').trim();
      var nameInput = String(src.name || '').trim();
      if (!url) {
        if (src.subId) {
          state.subscriptions = (state.subscriptions || []).filter(function (s) { return s.id !== src.subId; });
          src.subId = '';
        }
        return;
      }
      if (!/^https?:\/\/\S+$/i.test(url)) { src.err = t('不是有效的 http(s) 链接'); return; }
      var sub = src.subId ? (state.subscriptions || []).filter(function (s) { return s.id === src.subId; })[0] : null;
      if (sub) {
        var urlChanged = sub.url !== url;
        if (urlChanged && state.subscriptions.some(function (s) { return s.id !== sub.id && s.url === url; })) {
          src.err = t('该订阅链接已经存在');
          return;
        }
        // 原来用的是按域名自动起的名字且这次改了链接：名称跟着新域名自动更新；自定义名称保持不变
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
      (state.subscriptions || []).forEach(function (s) { if (byId[s.id]) ordered.push(s); });
      state.subscriptions = ordered;
    }
    // 粘贴源：重建所有由快捷模式管理的节点（带 quickSourceId），不动高级模式手动添加的节点
    state.nodes = (state.nodes || []).filter(function (n) { return !n || !n.quickSourceId; });
    quickParsed = {};
    list.forEach(function (src) {
      if (src.kind !== 'paste') return;
      var parsed = parseQuickContent(src.content);
      var added = 0, dup = 0;
      parsed.cands.forEach(function (c) {
        var node = {
          groupName: c.groupName || Core.ALL_GROUP, location: c.location || t('未知'),
          type: c.type, server: c.server, port: c.port, details: c.details, quickSourceId: src.id
        };
        var res = Core.addNode(state, node);
        if (res.ok) added++;
        else if (res.dup) dup++;
      });
      quickParsed[src.id] = { parsed: parsed.cands.length, added: added, dup: dup, errs: parsed.errs, hasProviders: parsed.hasProviders, empty: parsed.empty };
    });
    applySavedQuickNodeOrder();
    return list;
  }
  function scheduleQuickApply() {
    if (quickDebounce) clearTimeout(quickDebounce);
    quickDebounce = setTimeout(function () {
      quickDebounce = null;
      applyQuickSources();
      if (!loadIssue) save();
      refreshQuickAfterApply(false);
    }, 450);
  }
  function updateQuickSourceMeta() {
    var list = ensureQuickSources();
    var totalNodes = 0, anyProviders = false;
    list.forEach(function (src) {
      var badge = document.querySelector('[data-qbadge="' + src.id + '"]');
      var hint = document.querySelector('[data-qhint="' + src.id + '"]');
      if (src.kind === 'paste') {
        var info = quickParsed[src.id];
        if (!info) {
          var parsed = parseQuickContent(src.content);
          info = { parsed: parsed.cands.length, errs: parsed.errs, hasProviders: parsed.hasProviders };
        }
        if (badge) {
          if (info.parsed > 0) { badge.className = 'quick-badge ok'; badge.textContent = t('{0} 节点', info.parsed); }
          else { badge.className = 'quick-badge'; badge.textContent = ''; }
        }
        if (hint) {
          if (src.content && src.content.trim() && info.parsed === 0 && !info.hasProviders) {
            hint.className = 'quick-source-hint err';
            hint.textContent = t('没有解析到节点（请粘贴分享链接、Base64 订阅内容或 Clash YAML 的 proxies）');
          } else {
            hint.className = 'quick-source-hint';
            hint.textContent = '';
          }
        }
        totalNodes += info.parsed || 0;
        if (info.hasProviders) anyProviders = true;
      } else {
        var nameEl = document.querySelector('[data-qfield="name"][data-qid="' + src.id + '"]');
        if (nameEl && document.activeElement !== nameEl && nameEl.value !== String(src.name || '')) nameEl.value = src.name || '';
        if (badge) {
          if (src.nameErr) { badge.className = 'quick-badge warn'; badge.textContent = t('名称无效'); }
          else if (src.err) { badge.className = 'quick-badge warn'; badge.textContent = t('链接无效'); }
          else if (src.subId) { badge.className = 'quick-badge info'; badge.textContent = t('订阅源'); }
          else { badge.className = 'quick-badge'; badge.textContent = ''; }
        }
        if (hint) {
          var linkErr = src.nameErr || src.err;
          if (linkErr) { hint.className = 'quick-source-hint err'; hint.textContent = linkErr; }
          else { hint.className = 'quick-source-hint'; hint.textContent = ''; }
        }
      }
    });
    var warn = $('quick-warn');
    if (warn) {
      warn.hidden = !anyProviders;
      warn.textContent = anyProviders ? t('检测到 proxy-providers 配置，由于浏览器限制无法自动拉取，请直接粘贴节点内容') : '';
    }
    var st = $('quick-status');
    if (st) st.innerHTML = totalNodes > 0 ? '<span class="quick-badge ok">' + esc(t('{0} 个节点已解析', totalNodes)) + '</span>' : '';
  }
  function renderQuickSources() {
    var box = $('quick-sources');
    if (!box) return;
    var list = ensureQuickSources();
    box.innerHTML = list.map(function (src, idx) {
      var isUrl = src.kind === 'url';
      var title = isUrl ? t('订阅链接 #{0}', idx + 1) : t('粘贴节点 #{0}', idx + 1);
      var body;
      if (isUrl) {
        body = '<input class="quick-name-input" data-qfield="name" data-qid="' + esc(src.id) + '" type="text" value="' + esc(src.name || '') + '" placeholder="' + esc(t('订阅名称（留空按域名自动命名）')) + '" maxlength="80" autocomplete="off" spellcheck="false">' +
          '<input class="quick-url-input" data-qfield="url" data-qid="' + esc(src.id) + '" type="url" value="' + esc(src.url || '') + '" placeholder="https://example.com/sub?token=xxx" autocomplete="off" spellcheck="false">';
      } else {
        body = '<textarea class="quick-paste-input" data-qfield="content" data-qid="' + esc(src.id) + '" rows="5" placeholder="' + esc(t('在此粘贴节点分享链接（vless://、ss://…）、Base64 订阅内容或 Clash YAML（proxies）。')) + '">' + esc(src.content || '') + '</textarea>';
      }
      return '<div class="quick-source' + (src.collapsed ? ' collapsed' : '') + '" draggable="true" data-qsrc="' + esc(src.id) + '">' +
        '<div class="quick-source-head">' +
          '<span class="drag-handle" title="' + esc(t('拖动调整顺序')) + '" aria-hidden="true">⋮⋮</span>' +
          '<span class="quick-source-icon" aria-hidden="true">' + (isUrl ? '🔗' : '📝') + '</span>' +
          '<span class="quick-source-title">' + esc(title) + '</span>' +
          '<span class="quick-badge" data-qbadge="' + esc(src.id) + '"></span>' +
          '<span class="quick-head-spacer"></span>' +
          '<button type="button" class="quick-collapse" data-qact="collapse" data-qid="' + esc(src.id) + '" aria-label="' + esc(t('折叠/展开')) + '">▾</button>' +
          '<button type="button" class="quick-x" data-qact="del" data-qid="' + esc(src.id) + '" aria-label="' + esc(t('删除')) + '">×</button>' +
        '</div>' +
        '<div class="quick-source-body">' + body + '<p class="quick-source-hint" data-qhint="' + esc(src.id) + '"></p></div>' +
      '</div>';
    }).join('');
    updateQuickSourceMeta();
  }
  var QUICK_GROUP_ICONS = {
    '默认代理': '🚀', '手动选择': '🎯', '直连': '直', 'AdBlock': '🛡️', 'AI': '🤖', 'YouTube': '▶️', 'FCM': '📲',
    'Google': '🔍', 'Telegram': '✈️', 'GitHub': '🐙', 'Microsoft': '🪟', 'Apple': '🍎', 'Steam': '🎮', 'TikTok': '🎵',
    'Twitter': '🐦', 'Meta': '🌐', 'Netflix': '🎬', 'Crypto': '₿', '其他节点': '🌍',
    '香港': '港', '日本': '日', '美国': '美', '新加坡': '新', '台湾': '台', '德国': '德', '英国': '英',
    '韩国': '韩', '澳大利亚': '澳', '瑞士': '瑞', '荷兰': '荷'
  };
  function quickGroupMeta(g) {
    var typeLabel = g.groupType === 'url-test' ? t('自动测速') : g.groupType === 'fallback' ? t('故障转移') : t('手动选择');
    var parts = [typeLabel];
    if (g.defaultSelected) parts.push(t('默认：{0}', g.defaultSelected));
    if (g.nodes && g.nodes.length) parts.push(t('{0} 个节点', g.nodeCount));
    else if (g.kind === 'subscription') parts.push(t('订阅分组'));
    else if (g.options && g.options.length) parts.push(t('{0} 个选项', g.options.length));
    return parts.join(' · ');
  }
  function renderQuickPreview() {
    var groups = Core.previewGroups(state);
    var statsEl = $('quick-stats');
    if (statsEl) {
      var sets = {};
      Core.rulesForExport(state.rules || []).forEach(function (r) { if (r && r.type === 'RULE-SET') sets[r.payload] = true; });
      statsEl.innerHTML =
        '<div class="quick-stat"><strong>' + state.nodes.length + '</strong><span>' + esc(t('节点')) + '</span></div>' +
        '<div class="quick-stat"><strong>' + groups.length + '</strong><span>' + esc(t('代理组')) + '</span></div>' +
        '<div class="quick-stat"><strong>' + Object.keys(sets).length + '</strong><span>' + esc(t('规则集')) + '</span></div>';
    }
    var box = $('quick-groups');
    if (box) {
      box.innerHTML = groups.map(function (g) {
        var open = !!quickOpenGroups[g.name];
        var icon = QUICK_GROUP_ICONS[g.name] || '📦';
        var body = '';
        (g.providerNotes || []).forEach(function (note) { body += '<div class="hint">' + esc(t(note)) + '</div>'; });
        if (g.nodes && g.nodes.length) {
          body += '<div class="quick-options">' + g.nodes.map(function (n) {
            return '<span class="quick-chip node">' + esc(n.name) + '</span>';
          }).join('') + '</div>';
        }
        if (g.options && g.options.length) {
          if (g.nodes && g.nodes.length) body += '<div style="height:6px"></div>';
          body += '<div class="hint">' + esc(t('可选成员：')) + '</div><div class="quick-options">' +
            g.options.map(function (o) { return '<span class="quick-chip">' + esc(o) + '</span>'; }).join('') + '</div>';
        }
        if (g.kind === 'subscription') body += '<div class="hint">' + esc(t('节点由订阅提供，导出后在 Clash 客户端中加载。')) + '</div>';
        if (!body) body = '<div class="hint">' + esc(t('暂无可显示的节点')) + '</div>';
        return '<div class="quick-group' + (open ? ' open' : '') + '" draggable="true" data-qgroup="' + esc(g.name) + '">' +
          '<div class="quick-group-head" data-qgtoggle="' + esc(g.name) + '">' +
            '<span class="drag-handle" title="' + esc(t('拖动调整分组顺序')) + '" aria-hidden="true">⋮⋮</span>' +
            '<span class="quick-group-icon" aria-hidden="true">' + icon + '</span>' +
            '<span class="quick-group-name">' + esc(g.name) + '</span>' +
            '<span class="quick-group-meta">' + esc(quickGroupMeta(g)) + '</span>' +
            '<span class="quick-chev" aria-hidden="true">▸</span>' +
          '</div>' +
          '<div class="quick-group-body">' + body + '</div>' +
        '</div>';
      }).join('');
    }
    var nodeList = $('quick-node-list');
    if (nodeList) {
      var html = '';
      ['🇨🇳 直连 | IPv4优先', '🇨🇳 直连 | IPv6优先'].forEach(function (nm) {
        html += '<div class="quick-node-row builtin"><span class="quick-node-name">' + esc(nm) + '</span><span class="quick-node-type">DIRECT</span></div>';
      });
      state.nodes.forEach(function (n) {
        html += '<div class="quick-node-row" draggable="true" data-qnode="' + esc(n.id) + '">' +
          '<span class="drag-handle" title="' + esc(t('拖动调整节点顺序')) + '" aria-hidden="true">⋮⋮</span>' +
          '<span class="quick-node-name">' + esc(Core.buildNodeName(n)) + '</span>' +
          '<span class="quick-node-type">' + esc(n.type || '') + '</span></div>';
      });
      if (!state.nodes.length) html += '<div class="quick-empty">' + esc(t('还没有节点：在左侧粘贴分享链接或订阅内容，或添加订阅链接')) + '</div>';
      nodeList.innerHTML = html;
    }
    var countEl = $('quick-node-count');
    if (countEl) countEl.textContent = t('共 {0} 个', state.nodes.length);
    var yamlEl = $('quick-yaml');
    if (yamlEl) yamlEl.textContent = Core.generateFullYaml(state);
  }
  function renderQuickTemplates() {
    var box = $('quick-templates');
    if (!box) return;
    var cur = Core.normalizeTemplate(state.settings && state.settings.template);
    var html = Core.TEMPLATES.map(function (tpl) {
      var st = Core.templateStats(state, tpl.id);
      return '<button type="button" class="template-card' + (tpl.id === cur ? ' active' : '') + '" data-template="' + tpl.id + '">' +
        '<span class="tpl-radio" aria-hidden="true"></span>' +
        '<span class="tpl-main"><strong>' + esc(t(tpl.name)) + '</strong><small>' + esc(t(tpl.desc)) + '</small></span>' +
        '<span class="tpl-meta">' + esc(t('{0} 代理组 · {1} 规则集', st.groups, st.ruleSets)) + '</span>' +
      '</button>';
    }).join('');
    html += '<button type="button" class="template-card template-market" data-template="market">' +
      '<span class="tpl-radio" aria-hidden="true"></span>' +
      '<span class="tpl-main"><strong>' + esc(t('模板广场')) + '</strong><small>' + esc(t('选择并应用广场中的配置模板')) + '</small></span>' +
      '<span class="tpl-meta">' + esc(t('从广场选择')) + '</span>' +
    '</button>';
    box.innerHTML = html;
  }
  function applyQuickView() {
    var visual = $('quick-preview-visual'), yaml = $('quick-preview-yaml');
    if (visual) visual.hidden = quickView !== 'visual';
    if (yaml) yaml.hidden = quickView !== 'yaml';
    var vb = $('quick-view-visual'), yb = $('quick-view-yaml');
    if (vb) vb.classList.toggle('active', quickView === 'visual');
    if (yb) yb.classList.toggle('active', quickView === 'yaml');
  }
  function renderQuick() {
    renderQuickSources();
    renderQuickTemplates();
    renderQuickPreview();
    applyQuickView();
  }
  function refreshQuickAfterApply(rebuildSources) {
    if (rebuildSources) renderQuickSources();
    else updateQuickSourceMeta();
    if (rebuildSources && $('adv-sources')) renderAdvSources();
    else updateAdvSourceMeta();
    renderQuickTemplates();
    renderQuickPreview();
    renderAdvPreview();
    renderNodes();
    renderSubs();
    renderPreview();
    renderYaml();
  }
  function clearQuickMarks(box) {
    if (!box) return;
    box.querySelectorAll('.dragging,.drop-before,.drop-after').forEach(function (el) {
      el.classList.remove('dragging', 'drop-before', 'drop-after');
    });
  }
  function setUiMode(mode, opts) {
    uiMode = mode === 'advanced' ? 'advanced' : 'quick';
    try { localStorage.setItem(QUICK_MODE_KEY, uiMode); } catch (e) { /* 忽略 */ }
    if (uiMode === 'quick') {
      document.body.classList.remove('settings-open');
      if ($('adv-app')) $('adv-app').hidden = true;
      syncQuickSourcesWithState();
      applyQuickSources();
      if (!loadIssue) save();
      document.body.classList.add('quick-mode');
      $('quick-app').hidden = false;
      renderQuick();
      applyI18n($('quick-app'));
      window.scrollTo(0, 0);
    } else {
      document.body.classList.remove('quick-mode');
      $('quick-app').hidden = true;
      if ($('adv-app')) $('adv-app').hidden = false;
      renderAll();
      renderAdv();
      applyI18n($('adv-app'));
      if (opts && opts.settings) openAdvSettings();
    }
  }
  // ------------------------------------------------------ 模板广场 / 自定义模板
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
  function snapshotQuickSettings() {
    var s = state.settings || {};
    var out = {};
    ['template', 'dnsScheme', 'hostsOptimize', 'intranetDomains', 'tunEnable', 'tunAutoRoute', 'tunStrictRoute', 'tunBypassLan', 'regionGroupType', 'groupOrder'].forEach(function (k) {
      if (s[k] !== undefined) out[k] = JSON.parse(JSON.stringify(s[k]));
    });
    return out;
  }
  function renderTemplateModal() {
    var builtinBox = $('quick-template-builtins');
    if (builtinBox) {
      builtinBox.innerHTML = Core.TEMPLATES.map(function (tpl) {
        var st = Core.templateStats(state, tpl.id);
        return '<div class="quick-tpl-row"><span class="tpl-main"><strong>' + esc(t(tpl.name)) + '</strong><small>' +
          esc(t(tpl.desc)) + ' · ' + esc(t('{0} 代理组 · {1} 规则集', st.groups, st.ruleSets)) + '</small></span>' +
          '<button type="button" class="primary" data-tpl-apply="' + tpl.id + '">' + esc(t('应用')) + '</button></div>';
      }).join('');
    }
    var list = readCustomTemplates();
    var box = $('quick-template-list');
    if (box) {
      box.innerHTML = list.length ? list.map(function (rec) {
        return '<div class="quick-tpl-row"><span class="tpl-main"><strong>' + esc(rec.name) + '</strong><small>' +
          esc(new Date(rec.createdAt || Date.now()).toLocaleString()) + '</small></span>' +
          '<button type="button" data-tpl-custom-apply="' + esc(rec.id) + '">' + esc(t('应用')) + '</button>' +
          '<button type="button" class="danger" data-tpl-custom-del="' + esc(rec.id) + '">' + esc(t('删除')) + '</button></div>';
      }).join('') : '<p class="hint">' + esc(t('还没有保存的模板')) + '</p>';
    }
  }
  function openTemplateModal() {
    renderTemplateModal();
    msg($('quick-template-msg'), '', true);
    $('quick-template-modal').hidden = false;
  }
  function applyCustomTemplate(rec) {
    var tpl = Core.normalizeTemplate(rec.settings && rec.settings.template);
    Core.applyTemplate(state, tpl);
    Object.keys(rec.settings || {}).forEach(function (k) {
      if (k === 'template' || k === 'quickSources') return;
      state.settings[k] = JSON.parse(JSON.stringify(rec.settings[k]));
    });
    state.settings.template = tpl;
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
    $('quick-template-modal').hidden = true;
    renderAll();
    applyI18n();
    toast(t('已应用模板：{0}', rec.name), true);
  }
  // ------------------------------------------------------ 订阅链接
  // 优先生成短链接：gzip + AES-GCM 加密后存 Cloudflare Durable Object，链接只有随机 ID 与密钥；
  // 短链接服务不可用时回退为内嵌完整配置的长链接（/api/sub?c=…）。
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
  // 内嵌长链接（旧方案 / 回退）：配置压缩后直接编码进 URL
  function buildSubscriptionLink(yaml) {
    return new Promise(function (resolve, reject) {
      if (!/^https?:$/.test(location.protocol) || !location.origin || location.origin === 'null') {
        reject(new Error(t('订阅链接需要部署到网页版（Cloudflare Workers）后使用')));
        return;
      }
      var bytes = new TextEncoder().encode(yaml);
      gzipBytes(bytes).then(function (gz) {
        if (!gz) { resolve(location.origin + '/api/sub?c=p' + b64urlFromBytes(bytes)); return; }
        resolve(location.origin + '/api/sub?c=g' + b64urlFromBytes(gz));
      }).catch(reject);
    });
  }
  // 短链接：POST 加密后的配置换随机 ID，返回 /s/<id>?k=<key>（约 80 字符）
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
          return fetch(location.origin + '/api/sub', {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
            body: payload
          }).then(function (resp) {
            if (!resp.ok) throw new Error('HTTP ' + resp.status);
            return resp.json();
          }).then(function (j) {
            if (!j || !j.id) throw new Error('bad response');
            return {
              url: location.origin + '/s/' + encodeURIComponent(j.id) + '?k=' + b64urlFromBytes(keyBytes),
              mode: 'short'
            };
          });
        });
      }).then(resolve).catch(reject);
    });
  }
  function showQuickSubModal(url, mode) {
    $('quick-sub-url').value = url;
    var note = $('quick-sub-note');
    if (note) {
      note.textContent = mode === 'short'
        ? t('短链接已生成：配置加密后暂存在 Cloudflare 存储（90 天内有效），密钥放在链接参数中；服务器不保存明文。')
        : t('内嵌长链接已生成：配置压缩在链接中，服务器不保存数据；当前站点未启用短链接存储。');
    }
    var subMsg = $('quick-sub-msg');
    if (mode !== 'short' && url.length > 8000) msg(subMsg, t('节点较多，订阅链接较长；如客户端无法拉取请改用下载配置'), false);
    else msg(subMsg, '', true);
    $('quick-sub-modal').hidden = false;
    msg($('quick-action-msg'), t('订阅链接已生成'), true);
  }
  function bindQuick() {
    var qa = $('quick-app');
    if (!qa) return;
    $('quick-mode-quick').addEventListener('click', function () { if (uiMode !== 'quick') setUiMode('quick'); });
    $('quick-mode-adv').addEventListener('click', function () { if (uiMode !== 'advanced') setUiMode('advanced'); });
    $('quick-settings-btn').addEventListener('click', function () { setUiMode('advanced', { settings: true }); });

    $('quick-add-url').addEventListener('click', function () {
      var list = ensureQuickSources();
      var src = { id: Core.uid(), kind: 'url', name: '', url: '', subId: '', collapsed: false };
      list.push(src);
      if (!loadIssue) save();
      renderQuickSources();
      applyI18n($('quick-app'));
      var inp = document.querySelector('[data-qfield="url"][data-qid="' + src.id + '"]');
      if (inp) inp.focus();
    });
    $('quick-add-paste').addEventListener('click', function () {
      var list = ensureQuickSources();
      var src = { id: Core.uid(), kind: 'paste', content: '', collapsed: false };
      list.push(src);
      if (!loadIssue) save();
      renderQuickSources();
      applyI18n($('quick-app'));
      var inp = document.querySelector('[data-qfield="content"][data-qid="' + src.id + '"]');
      if (inp) inp.focus();
    });

    var srcBox = $('quick-sources');
    srcBox.addEventListener('input', function (e) {
      var field = e.target.getAttribute && e.target.getAttribute('data-qfield');
      if (!field) return;
      var src = findQuickSource(e.target.getAttribute('data-qid'));
      if (!src) return;
      src[field] = e.target.value;
      scheduleQuickApply();
    });
    srcBox.addEventListener('click', function (e) {
      var btn = e.target.closest('button'); if (!btn) return;
      var act = btn.getAttribute('data-qact');
      var src = findQuickSource(btn.getAttribute('data-qid'));
      if (!src) return;
      if (act === 'collapse') {
        src.collapsed = !src.collapsed;
        if (!loadIssue) save();
        renderQuickSources();
        applyI18n($('quick-app'));
      } else if (act === 'del') {
        if (!confirm(t('删除这个节点源？'))) return;
        if (src.kind === 'url' && src.subId) {
          state.subscriptions = (state.subscriptions || []).filter(function (s) { return s.id !== src.subId; });
        }
        var list = ensureQuickSources().filter(function (s) { return s.id !== src.id; });
        state.settings.quickSources = list;
        applyQuickSources();
        if (!loadIssue) save();
        renderQuickSources();
        refreshQuickAfterApply(false);
        applyI18n($('quick-app'));
        toast(t('已删除节点源'), true);
      }
    });
    // 节点源拖动排序
    srcBox.addEventListener('dragstart', function (e) {
      if (e.target.closest && e.target.closest('input,textarea,button')) { e.preventDefault(); return; }
      var card = e.target.closest('.quick-source'); if (!card) return;
      quickDragSource = card.getAttribute('data-qsrc');
      card.classList.add('dragging');
      if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', quickDragSource); } catch (err) { /* 忽略 */ } }
    });
    srcBox.addEventListener('dragover', function (e) {
      if (!quickDragSource) return;
      var card = e.target.closest('.quick-source'); if (!card) return;
      e.preventDefault();
      clearQuickMarks(srcBox);
      if (card.getAttribute('data-qsrc') === quickDragSource) return;
      var r = card.getBoundingClientRect();
      card.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
    });
    srcBox.addEventListener('drop', function (e) {
      if (!quickDragSource) return;
      var card = e.target.closest('.quick-source'); if (!card) return;
      e.preventDefault();
      var target = card.getAttribute('data-qsrc');
      var dragId = quickDragSource;
      quickDragSource = null;
      var r = card.getBoundingClientRect();
      var after = e.clientY >= r.top + r.height / 2;
      clearQuickMarks(srcBox);
      if (!target || target === dragId) return;
      var list = ensureQuickSources();
      var di = list.findIndex(function (s) { return s.id === dragId; });
      if (di === -1) return;
      var item = list.splice(di, 1)[0];
      var ni = list.findIndex(function (s) { return s.id === target; });
      if (ni === -1) return;
      list.splice(after ? ni + 1 : ni, 0, item);
      applyQuickSources();
      if (!loadIssue) save();
      renderQuickSources();
      refreshQuickAfterApply(false);
      applyI18n($('quick-app'));
      toast(t('节点源顺序已更新'), true);
    });
    srcBox.addEventListener('dragend', function () { quickDragSource = null; clearQuickMarks(srcBox); });

    $('quick-templates').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-template]'); if (!btn) return;
      var id = btn.getAttribute('data-template');
      if (id === 'market') { openTemplateModal(); return; }
      var res = Core.applyTemplate(state, id);
      if (!res.ok) { toast(res.error, false); return; }
      if (!loadIssue) save();
      renderAll();
      applyI18n();
      var tpl = Core.TEMPLATES.filter(function (x) { return x.id === id; })[0];
      toast(t('已应用模板：{0}', t(tpl.name)), true);
    });

    $('quick-generate-btn').addEventListener('click', function () {
      if (quickDebounce) { clearTimeout(quickDebounce); quickDebounce = null; }
      applyQuickSources();
      if (!loadIssue) save();
      refreshQuickAfterApply(true);
      applyI18n($('quick-app'));
      var groups = Core.previewGroups(state);
      msg($('quick-action-msg'), t('配置已生成：{0} 个节点 / {1} 个代理组', state.nodes.length, groups.length), true);
      toast(t('配置已生成'), true);
      if (window.innerWidth < 980 && $('quick-preview-visual')) {
        $('quick-preview-visual').scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });

    $('quick-view-visual').addEventListener('click', function () {
      quickView = 'visual'; renderQuickPreview(); applyQuickView();
    });
    $('quick-view-yaml').addEventListener('click', function () {
      quickView = 'yaml'; renderQuickPreview(); applyQuickView();
    });

    // 可视化分组卡：点击展开、拖动调整分组顺序
    var gbox = $('quick-groups');
    gbox.addEventListener('click', function (e) {
      if (e.target.closest('.drag-handle')) return;
      var head = e.target.closest('[data-qgtoggle]'); if (!head) return;
      var name = head.getAttribute('data-qgtoggle');
      quickOpenGroups[name] = !quickOpenGroups[name];
      renderQuickPreview();
    });
    gbox.addEventListener('dragstart', function (e) {
      if (e.target.closest && e.target.closest('button,input,textarea')) { e.preventDefault(); return; }
      var card = e.target.closest('.quick-group'); if (!card) return;
      quickDragGroup = card.getAttribute('data-qgroup');
      card.classList.add('dragging');
      if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', quickDragGroup); } catch (err) { /* 忽略 */ } }
    });
    gbox.addEventListener('dragover', function (e) {
      if (!quickDragGroup) return;
      var card = e.target.closest('.quick-group'); if (!card) return;
      e.preventDefault();
      clearQuickMarks(gbox);
      if (card.getAttribute('data-qgroup') === quickDragGroup) return;
      var r = card.getBoundingClientRect();
      card.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
    });
    gbox.addEventListener('drop', function (e) {
      if (!quickDragGroup) return;
      var card = e.target.closest('.quick-group'); if (!card) return;
      e.preventDefault();
      var target = card.getAttribute('data-qgroup');
      var dragName = quickDragGroup;
      quickDragGroup = null;
      var r = card.getBoundingClientRect();
      var after = e.clientY >= r.top + r.height / 2;
      clearQuickMarks(gbox);
      if (!target || target === dragName) return;
      var res = Core.moveGroup(state, dragName, target, after);
      if (!res.ok) { toast(res.error, false); return; }
      if (!loadIssue) save();
      renderQuickPreview();
      renderPreview();
      renderYaml();
      toast(t('分组顺序已更新'), true);
    });
    gbox.addEventListener('dragend', function () { quickDragGroup = null; clearQuickMarks(gbox); });

    // 节点列表拖动调整全局顺序
    var nbox = $('quick-node-list');
    nbox.addEventListener('dragstart', function (e) {
      var row = e.target.closest ? e.target.closest('.quick-node-row[draggable="true"]') : null;
      if (!row) return;
      quickDragNode = row.getAttribute('data-qnode');
      row.classList.add('dragging');
      if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', quickDragNode); } catch (err) { /* 忽略 */ } }
    });
    nbox.addEventListener('dragover', function (e) {
      if (!quickDragNode) return;
      var row = e.target.closest('.quick-node-row[draggable="true"]'); if (!row) return;
      e.preventDefault();
      clearQuickMarks(nbox);
      if (row.getAttribute('data-qnode') === quickDragNode) return;
      var r = row.getBoundingClientRect();
      row.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
    });
    nbox.addEventListener('drop', function (e) {
      if (!quickDragNode) return;
      var row = e.target.closest('.quick-node-row[draggable="true"]'); if (!row) return;
      e.preventDefault();
      var targetId = row.getAttribute('data-qnode');
      var dragId = quickDragNode;
      quickDragNode = null;
      var r = row.getBoundingClientRect();
      var after = e.clientY >= r.top + r.height / 2;
      clearQuickMarks(nbox);
      if (!targetId || targetId === dragId) return;
      var ids = state.nodes.map(function (n) { return n.id; });
      var res = Core.reorderGroupNode(state, ids, dragId, targetId, after);
      if (!res.ok) { toast(res.error, false); return; }
      state.settings.quickNodeOrder = state.nodes.map(function (n) { return Core.nodeIdentity(n); });
      if (!loadIssue) save();
      renderQuickPreview();
      renderPreview();
      renderYaml();
      toast(t('节点顺序已更新'), true);
    });
    nbox.addEventListener('dragend', function () { quickDragNode = null; clearQuickMarks(nbox); });

    $('quick-download-btn').addEventListener('click', function () {
      if (quickDebounce) { clearTimeout(quickDebounce); quickDebounce = null; applyQuickSources(); if (!loadIssue) save(); }
      var y = Core.generateFullYaml(state);
      download('clash-config.yaml', y, 'text/yaml');
      msg($('quick-action-msg'), t('已下载配置'), true);
    });
    $('quick-sublink-btn').addEventListener('click', function () {
      var out = $('quick-action-msg');
      var btn = this;
      if (quickDebounce) { clearTimeout(quickDebounce); quickDebounce = null; applyQuickSources(); if (!loadIssue) save(); refreshQuickAfterApply(false); }
      var y = Core.generateFullYaml(state);
      btn.disabled = true;
      buildShortSubscriptionLink(y).then(function (res) {
        showQuickSubModal(res.url, res.mode);
      }, function (err) {
        if (err && err.tooLarge) {
          msg(out, err.message, false);
          return null;
        }
        // 短链接服务不可用（未部署 Worker / 版本不支持 Durable Object / 旧浏览器）：回退内嵌长链接
        return buildSubscriptionLink(y).then(function (url) {
          showQuickSubModal(url, 'inline');
          msg(out, t('短链接服务不可用，已回退为内嵌长链接。'), true);
        }, function (e2) {
          msg(out, t('生成订阅链接失败：{0}', (e2 && e2.message) || e2), false);
        });
      }).then(function () { btn.disabled = false; }, function () { btn.disabled = false; });
    });
    $('quick-sub-close').addEventListener('click', function () { $('quick-sub-modal').hidden = true; });
    $('quick-sub-close2').addEventListener('click', function () { $('quick-sub-modal').hidden = true; });
    $('quick-sub-copy').addEventListener('click', function () {
      var inp = $('quick-sub-url');
      if (!inp.value) return;
      copyText(inp.value);
      msg($('quick-sub-msg'), t('已复制订阅链接'), true);
    });

    // 模板广场弹窗
    $('quick-template-close').addEventListener('click', function () { $('quick-template-modal').hidden = true; });
    $('quick-template-builtins').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-tpl-apply]'); if (!btn) return;
      var id = btn.getAttribute('data-tpl-apply');
      var res = Core.applyTemplate(state, id);
      if (!res.ok) { msg($('quick-template-msg'), res.error, false); return; }
      if (!loadIssue) save();
      $('quick-template-modal').hidden = true;
      renderAll();
      applyI18n();
      var tpl = Core.TEMPLATES.filter(function (x) { return x.id === id; })[0];
      toast(t('已应用模板：{0}', t(tpl.name)), true);
    });
    $('quick-template-save').addEventListener('click', function () {
      var name = String($('quick-template-name').value || '').trim();
      if (!name) { msg($('quick-template-msg'), t('请填写模板名称'), false); return; }
      var arr = readCustomTemplates();
      if (arr.some(function (x) { return x.name === name; })) { msg($('quick-template-msg'), t('模板「{0}」已经存在', name), false); return; }
      arr.push({ id: Core.uid(), name: name, createdAt: Date.now(), settings: snapshotQuickSettings(), rules: JSON.parse(JSON.stringify(state.rules || [])) });
      writeCustomTemplates(arr);
      $('quick-template-name').value = '';
      renderTemplateModal();
      msg($('quick-template-msg'), t('模板已保存'), true);
    });
    $('quick-template-list').addEventListener('click', function (e) {
      var btn = e.target.closest('button'); if (!btn) return;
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
  }

  // ============================================== 高级模式：左侧预览 + 右侧细分设置
  function openAdvSettings() {
    if (!$('adv-app')) return;
    if (uiMode !== 'advanced') setUiMode('advanced');
    openAdvPanel('adv-panel-settings');
  }
  function openAdvPanel(panelId, subId) {
    var panel = $(panelId);
    if (panel) panel.open = true;
    var sub = subId ? $(subId) : null;
    if (sub) sub.open = true;
    var target = sub || panel;
    if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function renderAdvSources() {
    var box = $('adv-sources');
    if (!box) return;
    var list = ensureQuickSources();
    box.innerHTML = list.map(function (src, idx) {
      var isUrl = src.kind === 'url';
      var title = isUrl ? t('订阅链接 #{0}', idx + 1) : t('粘贴节点 #{0}', idx + 1);
      var body;
      if (isUrl) {
        body = '<input class="quick-name-input" data-afield="name" data-aid="' + esc(src.id) + '" type="text" value="' + esc(src.name || '') + '" placeholder="' + esc(t('订阅名称（留空按域名自动命名）')) + '" maxlength="80" autocomplete="off" spellcheck="false">' +
          '<input class="quick-url-input" data-afield="url" data-aid="' + esc(src.id) + '" type="url" value="' + esc(src.url || '') + '" placeholder="https://example.com/sub?token=xxx" autocomplete="off" spellcheck="false">';
      } else {
        body = '<textarea class="quick-paste-input" data-afield="content" data-aid="' + esc(src.id) + '" rows="5" placeholder="' + esc(t('在此粘贴节点分享链接（vless://、ss://…）、Base64 订阅内容或 Clash YAML（proxies）。')) + '">' + esc(src.content || '') + '</textarea>';
      }
      return '<div class="quick-source' + (src.collapsed ? ' collapsed' : '') + '" draggable="true" data-asrc="' + esc(src.id) + '">' +
        '<div class="quick-source-head">' +
          '<span class="drag-handle" title="' + esc(t('拖动调整顺序')) + '" aria-hidden="true">⋮⋮</span>' +
          '<span class="quick-source-icon" aria-hidden="true">' + (isUrl ? '🔗' : '📝') + '</span>' +
          '<span class="quick-source-title">' + esc(title) + '</span>' +
          '<span class="quick-badge" data-abadge="' + esc(src.id) + '"></span>' +
          '<span class="quick-head-spacer"></span>' +
          '<button type="button" class="quick-mini" data-aact="up" data-aid="' + esc(src.id) + '" title="' + esc(t('上移')) + '" aria-label="' + esc(t('上移')) + '"' + (idx === 0 ? ' disabled' : '') + '>↑</button>' +
          '<button type="button" class="quick-mini" data-aact="down" data-aid="' + esc(src.id) + '" title="' + esc(t('下移')) + '" aria-label="' + esc(t('下移')) + '"' + (idx === list.length - 1 ? ' disabled' : '') + '>↓</button>' +
          '<button type="button" class="quick-collapse" data-aact="collapse" data-aid="' + esc(src.id) + '" aria-label="' + esc(t('折叠/展开')) + '">▾</button>' +
          '<button type="button" class="quick-x" data-aact="del" data-aid="' + esc(src.id) + '" aria-label="' + esc(t('删除')) + '">×</button>' +
        '</div>' +
        '<div class="quick-source-body">' + body + '<p class="quick-source-hint" data-ahint="' + esc(src.id) + '"></p></div>' +
      '</div>';
    }).join('');
    updateAdvSourceMeta();
  }
  function updateAdvSourceMeta() {
    var box = $('adv-sources');
    if (!box) return;
    var list = ensureQuickSources();
    var totalNodes = 0, anyProviders = false;
    list.forEach(function (src) {
      var badge = box.querySelector('[data-abadge="' + src.id + '"]');
      var hint = box.querySelector('[data-ahint="' + src.id + '"]');
      if (src.kind === 'paste') {
        var info = quickParsed[src.id];
        if (!info) {
          var parsed = parseQuickContent(src.content);
          info = { parsed: parsed.cands.length, errs: parsed.errs, hasProviders: parsed.hasProviders };
        }
        if (badge) {
          if (info.parsed > 0) { badge.className = 'quick-badge ok'; badge.textContent = t('{0} 节点', info.parsed); }
          else { badge.className = 'quick-badge'; badge.textContent = ''; }
        }
        if (hint) {
          if (src.content && src.content.trim() && info.parsed === 0 && !info.hasProviders) {
            hint.className = 'quick-source-hint err';
            hint.textContent = t('没有解析到节点（请粘贴分享链接、Base64 订阅内容或 Clash YAML 的 proxies）');
          } else {
            hint.className = 'quick-source-hint';
            hint.textContent = '';
          }
        }
        totalNodes += info.parsed || 0;
        if (info.hasProviders) anyProviders = true;
      } else {
        var nameEl = box.querySelector('[data-afield="name"][data-aid="' + src.id + '"]');
        if (nameEl && document.activeElement !== nameEl && nameEl.value !== String(src.name || '')) nameEl.value = src.name || '';
        if (badge) {
          if (src.nameErr) { badge.className = 'quick-badge warn'; badge.textContent = t('名称无效'); }
          else if (src.err) { badge.className = 'quick-badge warn'; badge.textContent = t('链接无效'); }
          else if (src.subId) { badge.className = 'quick-badge info'; badge.textContent = t('订阅源'); }
          else { badge.className = 'quick-badge'; badge.textContent = ''; }
        }
        if (hint) {
          var linkErr = src.nameErr || src.err;
          if (linkErr) { hint.className = 'quick-source-hint err'; hint.textContent = linkErr; }
          else { hint.className = 'quick-source-hint'; hint.textContent = ''; }
        }
      }
    });
    var warn = $('adv-warn');
    if (warn) {
      warn.hidden = !anyProviders;
      warn.textContent = anyProviders ? t('检测到 proxy-providers 配置，由于浏览器限制无法自动拉取，请直接粘贴节点内容') : '';
    }
    var st = $('adv-status');
    if (st) st.innerHTML = totalNodes > 0 ? '<span class="quick-badge ok">' + esc(t('{0} 个节点已解析', totalNodes)) + '</span>' : '';
  }
  function applyAdvSourcesNow(rebuildSources) {
    applyQuickSources();
    if (!loadIssue) save();
    if (rebuildSources) {
      renderAdvSources();
      renderQuickSources();
    } else {
      updateAdvSourceMeta();
      updateQuickSourceMeta();
    }
    renderQuickPreview();
    renderAdvPreview();
    renderNodes();
    renderSubs();
    renderGroups();
    renderYaml();
    renderPreview();
  }
  function scheduleAdvApply() {
    if (advDebounce) clearTimeout(advDebounce);
    advDebounce = setTimeout(function () {
      advDebounce = null;
      applyAdvSourcesNow(false);
    }, 450);
  }
  function renderAdvPreview() {
    var groups = Core.previewGroups(state);
    var statsEl = $('adv-stats');
    if (statsEl) {
      var sets = {};
      Core.rulesForExport(state.rules || []).forEach(function (r) { if (r && r.type === 'RULE-SET') sets[r.payload] = true; });
      statsEl.innerHTML =
        '<div class="quick-stat"><strong>' + state.nodes.length + '</strong><span>' + esc(t('节点')) + '</span></div>' +
        '<div class="quick-stat"><strong>' + groups.length + '</strong><span>' + esc(t('代理组')) + '</span></div>' +
        '<div class="quick-stat"><strong>' + Object.keys(sets).length + '</strong><span>' + esc(t('规则集')) + '</span></div>';
    }
    var box = $('adv-groups');
    if (box) {
      box.innerHTML = groups.map(function (g) {
        var open = !!advOpenGroups[g.name];
        var icon = QUICK_GROUP_ICONS[g.name] || '📦';
        var body = '';
        (g.providerNotes || []).forEach(function (note) { body += '<div class="hint">' + esc(t(note)) + '</div>'; });
        if (g.nodes && g.nodes.length) {
          body += '<div class="quick-options">' + g.nodes.map(function (n) {
            return '<span class="quick-chip node">' + esc(n.name) + '</span>';
          }).join('') + '</div>';
        }
        if (g.options && g.options.length) {
          if (g.nodes && g.nodes.length) body += '<div style="height:6px"></div>';
          body += '<div class="hint">' + esc(t('可选成员：')) + '</div><div class="quick-options">' +
            g.options.map(function (o) { return '<span class="quick-chip">' + esc(o) + '</span>'; }).join('') + '</div>';
        }
        if (g.kind === 'subscription') body += '<div class="hint">' + esc(t('节点由订阅提供，导出后在 Clash 客户端中加载。')) + '</div>';
        if (!body) body = '<div class="hint">' + esc(t('暂无可显示的节点')) + '</div>';
        return '<div class="quick-group' + (open ? ' open' : '') + '" draggable="true" data-agroup="' + esc(g.name) + '">' +
          '<div class="quick-group-head" data-agtoggle="' + esc(g.name) + '">' +
            '<span class="drag-handle" title="' + esc(t('拖动调整分组顺序')) + '" aria-hidden="true">⋮⋮</span>' +
            '<span class="quick-group-icon" aria-hidden="true">' + icon + '</span>' +
            '<span class="quick-group-name">' + esc(g.name) + '</span>' +
            '<span class="quick-group-meta">' + esc(quickGroupMeta(g)) + '</span>' +
            '<span class="quick-chev" aria-hidden="true">▸</span>' +
          '</div>' +
          '<div class="quick-group-body">' + body + '</div>' +
        '</div>';
      }).join('');
    }
    var nodeList = $('adv-node-list');
    if (nodeList) {
      var html = '';
      ['🇨🇳 直连 | IPv4优先', '🇨🇳 直连 | IPv6优先'].forEach(function (nm) {
        html += '<div class="quick-node-row builtin"><span class="quick-node-name">' + esc(nm) + '</span><span class="quick-node-type">DIRECT</span></div>';
      });
      state.nodes.forEach(function (n) {
        html += '<div class="quick-node-row" draggable="true" data-anode="' + esc(n.id) + '">' +
          '<span class="drag-handle" title="' + esc(t('拖动调整节点顺序')) + '" aria-hidden="true">⋮⋮</span>' +
          '<span class="quick-node-name">' + esc(Core.buildNodeName(n)) + '</span>' +
          '<span class="quick-node-type">' + esc(n.type || '') + '</span></div>';
      });
      if (!state.nodes.length) html += '<div class="quick-empty">' + esc(t('还没有节点：在右侧粘贴分享链接或订阅内容，或添加订阅链接')) + '</div>';
      nodeList.innerHTML = html;
    }
    var countEl = $('adv-node-count');
    if (countEl) countEl.textContent = t('共 {0} 个', state.nodes.length);
    var yamlEl = $('adv-yaml');
    if (yamlEl) yamlEl.textContent = Core.generateFullYaml(state);
    // 面板标题计数
    var cs = $('adv-count-sources');
    if (cs) cs.textContent = t('{0} 个导入源', ensureQuickSources().length);
    var cn = $('adv-count-nodes');
    if (cn) cn.textContent = t('{0} 个节点', state.nodes.length);
    var cg = $('adv-count-groups');
    if (cg) cg.textContent = t('{0} 个分组', Core.listGroups(state).filter(function (g) { return g.custom; }).length);
    var cr = $('adv-count-rules');
    if (cr) {
      var adjustable = (state.rules || []).filter(function (r) { return !r.builtin; }).length;
      cr.textContent = t('可调 {0} / 全部 {1}', adjustable, (state.rules || []).length);
    }
  }
  function applyAdvView() {
    var visual = $('adv-preview-visual'), yaml = $('adv-preview-yaml');
    if (visual) visual.hidden = advView !== 'visual';
    if (yaml) yaml.hidden = advView !== 'yaml';
    var vb = $('adv-view-visual'), yb = $('adv-view-yaml');
    if (vb) vb.classList.toggle('active', advView === 'visual');
    if (yb) yb.classList.toggle('active', advView === 'yaml');
  }
  function renderAdv() {
    if (!$('adv-app')) return;
    renderAdvSources();
    renderAdvPreview();
    applyAdvView();
  }
  // 高级模式左侧预览实时联动（规则/设置改动后刷新分组统计与 YAML）
  function refreshAdvPreview() {
    if (!$('adv-app') || $('adv-app').hidden) return;
    renderAdvPreview();
    renderYaml();
  }
  function bindAdv() {
    var app = $('adv-app');
    if (!app) return;
    $('adv-mode-quick').addEventListener('click', function () { if (uiMode !== 'quick') setUiMode('quick'); });
    $('adv-mode-adv').addEventListener('click', function () { if (uiMode !== 'advanced') setUiMode('advanced'); });
    $('adv-settings-btn').addEventListener('click', openAdvSettings);

    // 手风琴：同一时间只展开一个主面板
    var panels = app.querySelectorAll('.adv-panel');
    panels.forEach(function (p) {
      p.addEventListener('toggle', function () {
        if (!p.open) return;
        panels.forEach(function (o) { if (o !== p && o.open) o.open = false; });
      });
    });

    $('adv-add-url').addEventListener('click', function () {
      var list = ensureQuickSources();
      var src = { id: Core.uid(), kind: 'url', name: '', url: '', subId: '', collapsed: false };
      list.push(src);
      if (!loadIssue) save();
      renderAdvSources(); renderQuickSources();
      applyI18n(app);
      var inp = app.querySelector('[data-afield="url"][data-aid="' + src.id + '"]');
      if (inp) inp.focus();
    });
    $('adv-add-paste').addEventListener('click', function () {
      var list = ensureQuickSources();
      var src = { id: Core.uid(), kind: 'paste', content: '', collapsed: false };
      list.push(src);
      if (!loadIssue) save();
      renderAdvSources(); renderQuickSources();
      applyI18n(app);
      var inp = app.querySelector('[data-afield="content"][data-aid="' + src.id + '"]');
      if (inp) inp.focus();
    });

    var srcBox = $('adv-sources');
    srcBox.addEventListener('input', function (e) {
      var field = e.target.getAttribute && e.target.getAttribute('data-afield');
      if (!field) return;
      var src = findQuickSource(e.target.getAttribute('data-aid'));
      if (!src) return;
      src[field] = e.target.value;
      scheduleAdvApply();
    });
    srcBox.addEventListener('click', function (e) {
      var btn = e.target.closest('button'); if (!btn) return;
      var act = btn.getAttribute('data-aact');
      var src = findQuickSource(btn.getAttribute('data-aid'));
      if (!src) return;
      if (act === 'collapse') {
        src.collapsed = !src.collapsed;
        if (!loadIssue) save();
        renderAdvSources(); renderQuickSources();
        applyI18n(app);
      } else if (act === 'del') {
        if (!confirm(t('删除这个节点源？'))) return;
        if (src.kind === 'url' && src.subId) {
          state.subscriptions = (state.subscriptions || []).filter(function (s) { return s.id !== src.subId; });
        }
        state.settings.quickSources = ensureQuickSources().filter(function (s) { return s.id !== src.id; });
        applyAdvSourcesNow(true);
        applyI18n(app);
        toast(t('已删除节点源'), true);
      } else if (act === 'up' || act === 'down') {
        var list = ensureQuickSources();
        var i = list.findIndex(function (s) { return s.id === src.id; });
        var j = act === 'up' ? i - 1 : i + 1;
        if (i < 0 || j < 0 || j >= list.length) return;
        var tmp = list[i]; list[i] = list[j]; list[j] = tmp;
        applyAdvSourcesNow(true);
        applyI18n(app);
        toast(t('节点源顺序已更新'), true);
      }
    });
    // 节点源拖动排序
    srcBox.addEventListener('dragstart', function (e) {
      if (e.target.closest && e.target.closest('input,textarea,button')) { e.preventDefault(); return; }
      var card = e.target.closest('.quick-source'); if (!card) return;
      advDragSource = card.getAttribute('data-asrc');
      card.classList.add('dragging');
      if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', advDragSource); } catch (err) { /* 忽略 */ } }
    });
    srcBox.addEventListener('dragover', function (e) {
      if (!advDragSource) return;
      var card = e.target.closest('.quick-source'); if (!card) return;
      e.preventDefault();
      clearQuickMarks(srcBox);
      if (card.getAttribute('data-asrc') === advDragSource) return;
      var r = card.getBoundingClientRect();
      card.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
    });
    srcBox.addEventListener('drop', function (e) {
      if (!advDragSource) return;
      var card = e.target.closest('.quick-source'); if (!card) return;
      e.preventDefault();
      var target = card.getAttribute('data-asrc');
      var dragId = advDragSource;
      advDragSource = null;
      var r = card.getBoundingClientRect();
      var after = e.clientY >= r.top + r.height / 2;
      clearQuickMarks(srcBox);
      if (!target || target === dragId) return;
      var list = ensureQuickSources();
      var di = list.findIndex(function (s) { return s.id === dragId; });
      if (di === -1) return;
      var item = list.splice(di, 1)[0];
      var ni = list.findIndex(function (s) { return s.id === target; });
      if (ni === -1) return;
      list.splice(after ? ni + 1 : ni, 0, item);
      applyAdvSourcesNow(true);
      applyI18n(app);
      toast(t('节点源顺序已更新'), true);
    });
    srcBox.addEventListener('dragend', function () { advDragSource = null; clearQuickMarks(srcBox); });

    // 预览：分组展开与拖动排序
    var gbox = $('adv-groups');
    gbox.addEventListener('click', function (e) {
      if (e.target.closest('.drag-handle')) return;
      var head = e.target.closest('[data-agtoggle]'); if (!head) return;
      var name = head.getAttribute('data-agtoggle');
      advOpenGroups[name] = !advOpenGroups[name];
      renderAdvPreview();
    });
    gbox.addEventListener('dragstart', function (e) {
      if (e.target.closest && e.target.closest('button,input,textarea')) { e.preventDefault(); return; }
      var card = e.target.closest('.quick-group'); if (!card) return;
      advDragGroup = card.getAttribute('data-agroup');
      card.classList.add('dragging');
      if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', advDragGroup); } catch (err) { /* 忽略 */ } }
    });
    gbox.addEventListener('dragover', function (e) {
      if (!advDragGroup) return;
      var card = e.target.closest('.quick-group'); if (!card) return;
      e.preventDefault();
      clearQuickMarks(gbox);
      if (card.getAttribute('data-agroup') === advDragGroup) return;
      var r = card.getBoundingClientRect();
      card.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
    });
    gbox.addEventListener('drop', function (e) {
      if (!advDragGroup) return;
      var card = e.target.closest('.quick-group'); if (!card) return;
      e.preventDefault();
      var target = card.getAttribute('data-agroup');
      var dragName = advDragGroup;
      advDragGroup = null;
      var r = card.getBoundingClientRect();
      var after = e.clientY >= r.top + r.height / 2;
      clearQuickMarks(gbox);
      if (!target || target === dragName) return;
      var res = Core.moveGroup(state, dragName, target, after);
      if (!res.ok) { toast(res.error, false); return; }
      if (!loadIssue) save();
      renderAdvPreview();
      renderQuickPreview();
      renderPreview();
      renderYaml();
      toast(t('分组顺序已更新'), true);
    });
    gbox.addEventListener('dragend', function () { advDragGroup = null; clearQuickMarks(gbox); });

    // 预览：节点拖动排序
    var nbox = $('adv-node-list');
    nbox.addEventListener('dragstart', function (e) {
      var row = e.target.closest ? e.target.closest('.quick-node-row[draggable="true"]') : null;
      if (!row) return;
      advDragNode = row.getAttribute('data-anode');
      row.classList.add('dragging');
      if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', advDragNode); } catch (err) { /* 忽略 */ } }
    });
    nbox.addEventListener('dragover', function (e) {
      if (!advDragNode) return;
      var row = e.target.closest('.quick-node-row[draggable="true"]'); if (!row) return;
      e.preventDefault();
      clearQuickMarks(nbox);
      if (row.getAttribute('data-anode') === advDragNode) return;
      var r = row.getBoundingClientRect();
      row.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
    });
    nbox.addEventListener('drop', function (e) {
      if (!advDragNode) return;
      var row = e.target.closest('.quick-node-row[draggable="true"]'); if (!row) return;
      e.preventDefault();
      var targetId = row.getAttribute('data-anode');
      var dragId = advDragNode;
      advDragNode = null;
      var r = row.getBoundingClientRect();
      var after = e.clientY >= r.top + r.height / 2;
      clearQuickMarks(nbox);
      if (!targetId || targetId === dragId) return;
      var ids = state.nodes.map(function (n) { return n.id; });
      var res = Core.reorderGroupNode(state, ids, dragId, targetId, after);
      if (!res.ok) { toast(res.error, false); return; }
      state.settings.quickNodeOrder = state.nodes.map(function (n) { return Core.nodeIdentity(n); });
      if (!loadIssue) save();
      renderAdvPreview();
      renderQuickPreview();
      renderNodes();
      renderPreview();
      renderYaml();
      toast(t('节点顺序已更新'), true);
    });
    nbox.addEventListener('dragend', function () { advDragNode = null; clearQuickMarks(nbox); });

    $('adv-view-visual').addEventListener('click', function () {
      advView = 'visual'; renderAdvPreview(); applyAdvView();
    });
    $('adv-view-yaml').addEventListener('click', function () {
      advView = 'yaml'; renderAdvPreview(); applyAdvView();
    });
    $('adv-download-btn').addEventListener('click', function () {
      if (advDebounce) { clearTimeout(advDebounce); advDebounce = null; applyAdvSourcesNow(false); }
      var y = Core.generateFullYaml(state);
      download('clash-config.yaml', y, 'text/yaml');
      msg($('adv-action-msg'), t('已下载配置'), true);
    });
    $('adv-sublink-btn').addEventListener('click', function () {
      var out = $('adv-action-msg');
      var btn = this;
      if (advDebounce) { clearTimeout(advDebounce); advDebounce = null; applyAdvSourcesNow(false); }
      var y = Core.generateFullYaml(state);
      btn.disabled = true;
      buildShortSubscriptionLink(y).then(function (res) {
        showQuickSubModal(res.url, res.mode);
      }, function (err) {
        if (err && err.tooLarge) {
          msg(out, err.message, false);
          return null;
        }
        return buildSubscriptionLink(y).then(function (url) {
          showQuickSubModal(url, 'inline');
          msg(out, t('短链接服务不可用，已回退为内嵌长链接。'), true);
        }, function (e2) {
          msg(out, t('生成订阅链接失败：{0}', (e2 && e2.message) || e2), false);
        });
      }).then(function () { btn.disabled = false; }, function () { btn.disabled = false; });
    });
    $('adv-generate-btn').addEventListener('click', function () {
      if (advDebounce) { clearTimeout(advDebounce); advDebounce = null; }
      applyAdvSourcesNow(true);
      renderGroups();
      renderAdv();
      applyI18n(app);
      var groups = Core.previewGroups(state);
      msg($('adv-msg'), t('配置已生成：{0} 个节点 / {1} 个代理组', state.nodes.length, groups.length), true);
      toast(t('配置已生成'), true);
    });
    $('adv-template-btn').addEventListener('click', function () { openTemplateModal(); });
  }

  // ---------------------------------------------------------------- 事件绑定
  function bind() {
    $('rule-list').addEventListener('change', function (e) {
      var sel = e.target.closest('.rule-target-sel');
      if (sel) { state.rules[Number(sel.dataset.idx)].target = sel.value; save(); refreshAdvPreview(); return; }
      var ni = e.target.closest('.rule-name-input');
      if (ni) { state.rules[Number(ni.dataset.idx)].name = ni.value.trim(); save(); refreshAdvPreview(); }
    });
    $('rule-list').addEventListener('click', function (e) {
      var btn = e.target.closest('button'); if (!btn) return;
      var i = Number(btn.dataset.idx);
      if (btn.dataset.ract === 'del') state.rules.splice(i, 1);
      else if (btn.dataset.ract === 'up' && i > 0) { var t1 = state.rules[i - 1]; state.rules[i - 1] = state.rules[i]; state.rules[i] = t1; }
      else if (btn.dataset.ract === 'down' && i < state.rules.length - 1) { var t2 = state.rules[i + 1]; state.rules[i + 1] = state.rules[i]; state.rules[i] = t2; }
      else return;
      save(); renderRules(); applyI18n(); refreshAdvPreview();
    });
    $('rule-type').addEventListener('change', syncRuleType);
    $('add-rule-btn').addEventListener('click', function () {
      var ty = $('rule-type').value;
      var payload = ty === 'RULE-SET' ? $('rule-provider').value : $('rule-payload').value.trim();
      if (ty !== 'MATCH' && !payload) { msg($('rule-msg'), t('请输入规则值'), false); return; }
      var newRule = { type: ty, payload: ty === 'MATCH' ? '' : payload, target: $('rule-target').value, noResolve: $('rule-noresolve').checked && ty !== 'MATCH', builtin: false, name: $('rule-name').value.trim() };
      // 有 MATCH 兜底规则时新规则插到它前面（MATCH 之后的规则不会生效）
      var matchIdx = -1;
      for (var ri = 0; ri < state.rules.length; ri++) { if (state.rules[ri].type === 'MATCH') { matchIdx = ri; break; } }
      if (matchIdx === -1) state.rules.push(newRule); else state.rules.splice(matchIdx, 0, newRule);
      $('rule-payload').value = '';
      $('rule-name').value = '';
      save(); renderRules(); applyI18n(); refreshAdvPreview();
      msg($('rule-msg'), t('规则已添加'), true);
    });
    $('reset-rules-btn').addEventListener('click', function () {
      if (!window.confirm(t('确定要恢复默认分流规则吗？'))) return;
      state.rules = Core.defaultRules(state.settings.template);
      save(); renderRules(); applyI18n(); refreshAdvPreview();
      msg($('rule-msg'), t('已恢复默认规则'), true);
    });
    $('node-search').addEventListener('input', renderNodes);
    $('node-list').addEventListener('change', function (e) {
      var cb = e.target.closest('.node-check');
      if (!cb) return;
      if (cb.checked) selectedNodeIds[cb.dataset.id] = true; else delete selectedNodeIds[cb.dataset.id];
      updateBatchBar();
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
    $('sub-content-group').addEventListener('change', function () {
      var nw = $('sub-content-group-new');
      if (nw) { nw.hidden = $('sub-content-group').value !== '__new__'; if (!nw.hidden) nw.focus(); }
    });
    var backTop = $('back-top');
    if (backTop) {
      window.addEventListener('scroll', function () { backTop.hidden = window.scrollY < 600; }, { passive: true });
      backTop.addEventListener('click', function () { window.scrollTo({ top: 0, behavior: 'smooth' }); });
    }
    $('node-group-filter').addEventListener('change', renderNodes);
    $('node-type-filter').addEventListener('change', renderNodes);
    $('node-list').addEventListener('click', function (e) {
      var btn = e.target.closest('button'); if (!btn) return;
      var id = btn.dataset.id;
      var node = state.nodes.find(function (n) { return n.id === id; });
      if (!node) return;
      if (btn.dataset.act === 'link') {
        copyText(Core.buildShareLink(node));
        var oldTxt = btn.textContent; btn.textContent = t('已复制');
        setTimeout(function () { btn.textContent = oldTxt; }, 1200);
        return;
      }
      if (btn.dataset.act === 'del') {
        if (confirm(t('删除节点 {0}？', Core.buildNodeName(node)))) {
          state.nodes = state.nodes.filter(function (n) { return n.id !== id; });
          save(); renderAll();
        }
      } else if (btn.dataset.act === 'up' || btn.dataset.act === 'down') {
        var idx = state.nodes.indexOf(node);
        var swapIdx = btn.dataset.act === 'up' ? idx - 1 : idx + 1;
        if (idx === -1 || swapIdx < 0 || swapIdx >= state.nodes.length) return;
        var tmpNode = state.nodes[idx];
        state.nodes[idx] = state.nodes[swapIdx];
        state.nodes[swapIdx] = tmpNode;
        save(); renderAll();
      } else if (btn.dataset.act === 'edit') {
        editingNodeId = id;
        fillForm(node);
        $('save-node-btn').textContent = t('保存修改');
        openAdvPanel('adv-panel-import', 'adv-sub-manual');
        var formEl = $('tab-add');
        if (formEl && formEl.scrollIntoView) formEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });

    $('parse-btn').addEventListener('click', onParse);
    $('save-node-btn').addEventListener('click', onSaveNode);
    $('clear-form-btn').addEventListener('click', function () {
      editingNodeId = null;
      $('save-node-btn').textContent = t('保存节点');
      fillForm({ details: {} });
    });

    $('f-group-select').addEventListener('change', function () {
      $('f-group-new').style.display = this.value === '__new__' ? '' : 'none';
      if (this.value === '__new__') $('f-group-new').focus();
    });

    $('add-group-btn').addEventListener('click', function () {
      var res = Core.addGroup(state, $('new-group-name').value);
      var out = $('group-msg');
      if (!res.ok) { msg(out, res.error, false); return; }
      $('new-group-name').value = '';
      msg(out, '分组已创建', true);
      save(); renderAll();
    });
    $('policy-list').addEventListener('click', function (e) {
      var btn = e.target.closest('button'); if (!btn) return;
      var name = btn.dataset.name;
      openPolicy[name] = !openPolicy[name];
      renderGroups(); applyI18n();
    });
    $('group-list').addEventListener('click', function (e) {
      var btn = e.target.closest('button'); if (!btn) return;
      var name = btn.dataset.name;
      var out = $('group-msg');
      var card = btn.closest('.card');
      if (btn.dataset.gact === 'rename') {
        // 点重命名后才出现编辑框，且预填当前分组名
        card.querySelector('[data-view="btns"]').style.display = 'none';
        var mv0 = card.querySelector('[data-view="move"]'); if (mv0) mv0.style.display = 'none';
        var ed = card.querySelector('[data-view="edit"]');
        ed.style.display = '';
        var inp = ed.querySelector('input'); if (inp) { inp.focus(); inp.select(); }
        return;
      }
      if (btn.dataset.gact === 'move') {
        card.querySelector('[data-view="btns"]').style.display = 'none';
        var ed0 = card.querySelector('[data-view="edit"]'); if (ed0) ed0.style.display = 'none';
        var mv = card.querySelector('[data-view="move"]');
        if (mv) mv.style.display = '';
        return;
      }
      if (btn.dataset.gact === 'cancel') { renderGroups(); applyI18n(); return; }
      if (btn.dataset.gact === 'save-rename') {
        var input = card.querySelector('[data-field="rename"]');
        var res = Core.renameGroup(state, name, input ? input.value : '');
        if (!res.ok) { msg(out, res.error, false); return; }
        msg(out, t('已改名，同步更新了 {0} 个节点', res.updatedNodes), true);
      } else if (btn.dataset.gact === 'save-move') {
        var sel = card.querySelector('[data-field="move-target"]');
        var target = sel ? sel.value : '';
        var res3 = Core.moveGroupNodes(state, name, target);
        if (!res3.ok) { msg(out, res3.error, false); return; }
        var m3 = t('已移动 {0} 个节点到「{1}」', res3.moved, target);
        if (res3.skipped) m3 += t('，{0} 个因重名留在原分组', res3.skipped);
        msg(out, m3, true);
      } else if (btn.dataset.gact === 'del') {
        var r2 = Core.deleteGroup(state, name);
        if (!r2.ok) { msg(out, r2.error, false); return; }
        msg(out, '分组已删除', true);
      }
      save(); renderAll();
    });

    $('add-sub-btn').addEventListener('click', function () {
      var res = Core.addSubscription(state, $('sub-name').value, $('sub-url').value);
      var out = $('sub-msg');
      if (!res.ok) { msg(out, res.error, false); return; }
      $('sub-name').value = ''; $('sub-url').value = '';
      msg(out, t('已添加订阅：{0}', res.sub.name), true);
      save(); renderAll();
    });
    $('sub-list').addEventListener('click', function (e) {
      var btn = e.target.closest('button'); if (!btn) return;
      var sub = state.subscriptions.find(function (s) { return s.id === btn.dataset.id; });
      if (!sub) return;
      var out = $('sub-msg');
      if (btn.dataset.sact === 'toggle') { revealSubs[sub.id] = !revealSubs[sub.id]; renderSubs(); applyI18n(); return; }
      var card = btn.closest('.card');
      if (btn.dataset.sact === 'rename' || btn.dataset.sact === 'url') {
        // 不用系统 prompt（在桌面端/部分浏览器里不弹出），改成卡片内编辑
        card.querySelectorAll('.sub-edit').forEach(function (el) { el.style.display = 'none'; });
        var ed = card.querySelector('[data-edit="' + btn.dataset.sact + '"]');
        if (ed) { ed.style.display = ''; var inp = ed.querySelector('input'); if (inp) { inp.focus(); inp.select(); } }
        return;
      }
      if (btn.dataset.sact === 'cancel') { renderSubs(); applyI18n(); return; }
      if (btn.dataset.sact === 'save-name') {
        var sv = Core.validateSubscriptionName(state, card.querySelector('[data-field="name"]').value, sub.id);
        if (!sv.ok) { msg(out, sv.error, false); return; }
        sub.name = sv.name;
      } else if (btn.dataset.sact === 'save-url') {
        var nu = card.querySelector('[data-field="url"]').value.trim();
        if (!/^https?:\/\/\S+$/i.test(nu)) { msg(out, '不是有效的 http(s) 链接', false); return; }
        if (state.subscriptions.some(function (s) { return s.id !== sub.id && s.url === nu; })) { msg(out, '该链接已经存在', false); return; }
        sub.url = nu;
      } else if (btn.dataset.sact === 'del') {
        if (confirm(t('删除订阅「{0}」？', sub.name))) { state.subscriptions = state.subscriptions.filter(function (s) { return s.id !== sub.id; }); }
        else return;
      } else return;
      save(); renderAll();
    });

    function allLinks() { return state.nodes.map(function (n) { return Core.buildShareLink(n); }); }
    $('copy-links-btn').addEventListener('click', function () {
      if (!state.nodes.length) { msg($('export-msg'), '还没有节点可导出', false); return; }
      copyText(allLinks().join('\n'));
      msg($('export-msg'), t('全部 {0} 个节点的链接已复制', state.nodes.length), true);
    });
    $('download-links-btn').addEventListener('click', function () {
      if (!state.nodes.length) { msg($('export-msg'), '还没有节点可导出', false); return; }
      download('node-links.txt', allLinks().join('\n'), 'text/plain');
      msg($('export-msg'), '已生成链接清单', true);
    });
    // 把订阅内容（base64 / 链接列表 / Clash YAML）解析成候选节点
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
    $('import-content-btn').addEventListener('click', function () {
      var out = $('sub-msg');
      var text = $('sub-content').value;
      if (!text.trim()) { msg(out, '请先粘贴要导入的内容', false); return; }
      var target = importTargetGroup();
      var built = buildCandidates(text, target);
      if (!built.cands.length) { msg(out, t('没有从内容里解析出任何节点'), false); return; }
      $('sub-content').value = '';
      importCandidates(built.cands, built.errs, out);
    });
    // ------------------------------------------------ 解析订阅：拉取链接 → 勾选 → 添加
    var subCandidates = [];
    function renderSubCandidates() {
      var box = $('sub-candidates');
      if (!subCandidates.length) { box.innerHTML = ''; return; }
      var rows = subCandidates.map(function (c, i) {
        var nm = Core.buildNodeName({ groupName: c.groupName || Core.ALL_GROUP, location: c.location || t('未知'), server: c.server, port: c.port });
        return '<div class="cand-row"><label class="cand-main"><input type="checkbox" data-ci="' + i + '" checked><span class="cand-name">' + esc(nm) + '</span></label><input class="cand-loc" data-ci="' + i + '" value="' + esc(c.location || '') + '" placeholder="地点"><span class="rule-badge">' + esc(c.type) + '</span>' + (c.detectNote ? '<span class="hint">' + esc(c.detectNote) + '</span>' : '') + '</div>';
      }).join('');
      box.innerHTML = '<div class="card"><div class="card-head"><strong>' + esc(t('解析结果')) + '</strong><span id="cand-count"></span></div>' +
        '<div class="row"><button id="cand-all-btn">全选</button><button id="cand-none-btn">全不选</button><button id="cand-add-btn" class="primary">添加选中节点</button><button id="cand-detect-btn">一键检测国家</button></div>' +
        '<div class="cand-list">' + rows + '</div></div>';
      updateCandCount();
    }
    function updateCandCount() {
      var el = $('cand-count'); if (!el) return;
      var n = 0;
      $('sub-candidates').querySelectorAll('input[type="checkbox"][data-ci]').forEach(function (b) { if (b.checked) n++; });
      el.textContent = t('共 {0} 个节点，已选 {1} 个', subCandidates.length, n);
    }
    $('sub-candidates').addEventListener('change', function (e) {
      if (e.target.matches('input[type="checkbox"][data-ci]')) updateCandCount();
    });
    // 候选行里直接改地点（CDN 前置等自动定不了的，自己知道出口就改这里），名字实时跟着变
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
      var btn = e.target.closest('button'); if (!btn) return;
      var boxes = $('sub-candidates').querySelectorAll('input[type="checkbox"][data-ci]');
      if (btn.id === 'cand-all-btn') { boxes.forEach(function (b) { b.checked = true; }); updateCandCount(); return; }
      if (btn.id === 'cand-none-btn') { boxes.forEach(function (b) { b.checked = false; }); updateCandCount(); return; }
      if (btn.id === 'cand-detect-btn') { detectCountries(btn); return; }
      if (btn.id === 'cand-add-btn') {
        var picked = [];
        boxes.forEach(function (b) { if (b.checked) picked.push(subCandidates[Number(b.dataset.ci)]); });
        if (!picked.length) { msg($('sub-msg'), t('请先勾选要添加的节点'), false); return; }
        subCandidates = [];
        renderSubCandidates();
        importCandidates(picked, [], $('sub-msg'));
      }
    });
    // 按服务器地址查国家：域名先 DoH 解析成 IP，再查 IP 地理库；
    // 入口落在 Cloudflare 段或运营商是 Cloudflare 的判为 CDN 前置——只能定入口、定不了出口，不猜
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
        // 没有 IPv4 记录的纯 v6 域名再查 AAAA
        return fetchSubscription('https://dns.google/resolve?name=' + encodeURIComponent(server) + '&type=AAAA').then(function (txt2) {
          var dj2 = JSON.parse(txt2);
          var ans2 = (dj2.Answer || []).filter(function (a) { return a.type === 28 && a.data.indexOf(':') !== -1; });
          if (!ans2.length) return { status: 'fail' };
          return geo(ans2[0].data);
        }).catch(function () { return { status: 'fail' }; });
      }).catch(function () { return { status: 'fail' }; });
    }
    function detectCountries(btn) {
      var targets = subCandidates.filter(function (c) { return !c.location; });
      if (!targets.length) { msg($('sub-msg'), t('没有需要检测的节点（都已有国家）'), true); return; }
      btn.disabled = true; btn.textContent = t('检测中…');
      var byServer = {};
      targets.forEach(function (c) { (byServer[c.server] = byServer[c.server] || []).push(c); });
      var okN = 0, cdnN = 0, failN = 0;
      var chain = Promise.resolve();
      Object.keys(byServer).forEach(function (server) {
        chain = chain.then(function () {
          return lookupServerCountry(server).then(function (r) {
            byServer[server].forEach(function (c) {
              if (r.status === 'ok') { c.location = r.name; c.detectNote = ''; }
              else if (r.status === 'cdn') c.detectNote = t('CDN 前置，出口国家不确定');
              else c.detectNote = t('检测失败');
            });
            if (r.status === 'ok') okN += byServer[server].length;
            else if (r.status === 'cdn') cdnN += byServer[server].length;
            else failN += byServer[server].length;
          });
        });
      });
      chain.then(function () {
        renderSubCandidates(); applyI18n($('sub-candidates'));
        msg($('sub-msg'), t('检测完成：{0} 个已定位，{1} 个 CDN 前置无法确定，{2} 个失败', okN, cdnN, failN), okN > 0);
      });
    }
    function fetchSubscription(url) {
      var headers = { 'User-Agent': 'clash.meta' };
      if (window.nativeFetch) return window.nativeFetch(url, headers);
      return fetch(url, { headers: headers }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
      });
    }
    $('parse-sub-btn').addEventListener('click', function () {
      var out = $('sub-msg');
      var text = $('sub-content').value;
      if (!text.trim()) { msg(out, '请先粘贴要导入的内容', false); return; }
      var target = importTargetGroup();
      function useContent(content) {
        var built = buildCandidates(content, target);
        if (!built.cands.length) { msg(out, t('没有从内容里解析出任何节点'), false); return; }
        subCandidates = built.cands;
        renderSubCandidates(); applyI18n($('sub-candidates'));
        msg(out, t('已解析出 {0} 个节点，请勾选要添加的', built.cands.length), true);
      }
      // 整框就是一个订阅链接（可能被折行）时直接拉取；否则按粘贴的内容解析
      var compact = text.replace(/\s+/g, '');
      var url = null;
      if (/^https?:\/\/\S+$/.test(compact)) url = compact;
      else { var m = text.match(/https?:\/\/\S+/i); if (m) url = m[0]; }
      if (!url) { useContent(text); return; }
      msg(out, t('正在拉取订阅内容…'), true);
      fetchSubscription(url).then(useContent).catch(function (e) {
        msg(out, t('拉取订阅失败：{0}（也可以把订阅内容直接粘贴到上方框里导入）', (e && e.message) || 'network error'), false);
      });
    });
    $('copy-yaml-btn').addEventListener('click', function () {
      renderYaml();
      var text = $('yaml-out').value;
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text);
      else { $('yaml-out').select(); document.execCommand('copy'); }
      msg($('export-msg'), '完整 YAML 已复制', true);
    });
    $('download-yaml-btn').addEventListener('click', function () {
      renderYaml();
      download('config.yaml', $('yaml-out').value, 'text/yaml');
    });
    $('export-json-btn').addEventListener('click', function () {
      download('node-yml-config-backup.json', JSON.stringify(state, null, 2), 'application/json');
    });
    $('import-json-input').addEventListener('change', function () {
      var file = this.files[0]; if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var s = JSON.parse(reader.result);
          if (!s || !Array.isArray(s.nodes) || !Array.isArray(s.groups) || !Array.isArray(s.subscriptions)) throw new Error(t('格式不对'));
          state = migrateState(s); save(); renderAll();
          msg($('export-msg'), '备份已导入', true);
        } catch (err) { msg($('export-msg'), t('导入失败：{0}', err.message), false); }
      };
      reader.readAsText(file);
      this.value = '';
    });

    // 语言设置：填充语言下拉并绑定切换（立即生效并记住选择）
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

    $('check-update-btn').addEventListener('click', function () { checkForUpdates(true); });
    // 预发布版检查开关：默认关（只查正式版）；勾选后检查更新会连预发布版一起查
    var preChk = $('check-prerelease');
    if (preChk) {
      preChk.checked = !!(state.settings && state.settings.checkPrerelease);
      preChk.addEventListener('change', function () {
        if (!state.settings) state.settings = {};
        state.settings.checkPrerelease = preChk.checked;
        save();
      });
    }
    // DNS 设置：方案切换与 hosts 优化开关，改动立即保存并用于下次导出
    var dnsSel = $('dns-scheme');
    if (dnsSel) {
      dnsSel.value = (state.settings && state.settings.dnsScheme) || 'bettbox';
      dnsSel.addEventListener('change', function () {
        if (!state.settings) state.settings = {};
        state.settings.dnsScheme = dnsSel.value;
        save();
        refreshAdvPreview();
      });
    }
    var hostsChk = $('hosts-optimize');
    if (hostsChk) {
      hostsChk.checked = !state.settings || state.settings.hostsOptimize !== false;
      hostsChk.addEventListener('change', function () {
        if (!state.settings) state.settings = {};
        state.settings.hostsOptimize = hostsChk.checked;
        save();
        refreshAdvPreview();
      });
    }
    // 内网域名：每行一个，修改后校验并保存；格式不对时不保存并提示
    var intranetInput = $('intranet-domains');
    if (intranetInput) {
      intranetInput.value = ((state.settings && state.settings.intranetDomains) || []).join('\n');
      intranetInput.addEventListener('change', function () {
        var r = Core.parseIntranetDomains(intranetInput.value);
        if (!r.ok) { msg($('intranet-msg'), r.error, false); return; }
        if (!state.settings) state.settings = {};
        state.settings.intranetDomains = r.list;
        save();
        intranetInput.value = r.list.join('\n');
        refreshAdvPreview();
        msg($('intranet-msg'), r.list.length ? t('已保存 {0} 条内网域名', r.list.length) : t('已清空内网域名'), true);
      });
    }
    // TUN 开关：启用 / 自动路由 / 严格路由，改动立即保存并用于下次导出
    function bindTunCheck(id, key) {
      var el = $(id);
      if (!el) return null;
      el.checked = !state.settings || state.settings[key] !== false;
      el.addEventListener('change', function () {
        if (!state.settings) state.settings = {};
        state.settings[key] = el.checked;
        save();
        syncTunDeps();
        refreshAdvPreview();
      });
      return el;
    }
    var tunEnableChk = bindTunCheck('tun-enable', 'tunEnable');
    var tunAutoChk = bindTunCheck('tun-auto-route', 'tunAutoRoute');
    var tunStrictChk = bindTunCheck('tun-strict-route', 'tunStrictRoute');
    var tunBypassChk = bindTunCheck('tun-bypass-lan', 'tunBypassLan');
    function syncTunDeps() {
      // 关闭 TUN 时下级开关不生效，置灰；严格路由与局域网排除都依赖自动路由
      var on = !tunEnableChk || tunEnableChk.checked;
      var auto = on && (!tunAutoChk || tunAutoChk.checked);
      if (tunAutoChk) tunAutoChk.disabled = !on;
      if (tunStrictChk) tunStrictChk.disabled = !auto;
      if (tunBypassChk) tunBypassChk.disabled = !auto;
    }
    syncTunDeps();
    // 地区组类型：手动选择 / 自动测速 / 故障转移，改动立即保存并用于下次导出
    var regionSel = $('region-group-type');
    if (regionSel) {
      regionSel.value = (state.settings && state.settings.regionGroupType) || 'select';
      regionSel.addEventListener('change', function () {
        if (!state.settings) state.settings = {};
        state.settings.regionGroupType = regionSel.value;
        save();
        renderPreview();
        refreshAdvPreview();
      });
    }

    // 分流预览：拖动调整分组顺序与组内节点顺序
    var previewDrag = null;
    function clearPreviewDropMarks() {
      document.querySelectorAll('#preview-list .drop-before, #preview-list .drop-after').forEach(function (el) {
        el.classList.remove('drop-before', 'drop-after');
      });
    }
    var previewList = $('preview-list');
    if (previewList) {
      previewList.addEventListener('dragstart', function (e) {
        if (!e.target || !e.target.closest) return;
        var nodeEl = e.target.closest('.preview-node');
        var grpEl = e.target.closest('.preview-group');
        if (nodeEl) {
          previewDrag = { type: 'node', id: nodeEl.dataset.previewNode, group: nodeEl.dataset.group, overEl: null, overId: '', after: false };
          nodeEl.classList.add('dragging');
        } else if (grpEl) {
          previewDrag = { type: 'group', name: grpEl.dataset.previewGroup, overEl: null, overId: '', after: false };
          grpEl.classList.add('dragging');
        } else {
          return;
        }
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          try { e.dataTransfer.setData('text/plain', previewDrag.type === 'node' ? previewDrag.id : previewDrag.name); } catch (err) {}
        }
      });
      previewList.addEventListener('dragover', function (e) {
        if (!previewDrag || !e.target || !e.target.closest) return;
        var target = null;
        if (previewDrag.type === 'node') {
          target = e.target.closest('.preview-node');
          if (!target || target.dataset.group !== previewDrag.group || target.dataset.previewNode === previewDrag.id) return;
        } else {
          target = e.target.closest('.preview-group');
          if (!target || target.dataset.previewGroup === previewDrag.name) return;
        }
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        var rect = target.getBoundingClientRect();
        var after = e.clientY > rect.top + rect.height / 2;
        if (previewDrag.overEl && previewDrag.overEl !== target) {
          previewDrag.overEl.classList.remove('drop-before', 'drop-after');
        }
        target.classList.remove('drop-before', 'drop-after');
        target.classList.add(after ? 'drop-after' : 'drop-before');
        previewDrag.overEl = target;
        previewDrag.overId = previewDrag.type === 'node' ? target.dataset.previewNode : target.dataset.previewGroup;
        previewDrag.after = after;
      });
      previewList.addEventListener('drop', function (e) {
        if (!previewDrag) return;
        e.preventDefault();
        var d = previewDrag;
        previewDrag = null;
        clearPreviewDropMarks();
        if (!d.overId) return;
        if (d.type === 'node') {
          var pg = Core.previewGroups(state).filter(function (x) { return x.name === d.group; })[0];
          var ids = pg && pg.nodes ? pg.nodes.map(function (n) { return n.id; }) : [];
          var res = Core.reorderGroupNode(state, ids, d.id, d.overId, d.after);
          if (!res.ok) { msg($('preview-msg'), res.error || t('排序失败'), false); return; }
          save(); renderAll();
          msg($('preview-msg'), t('节点顺序已更新'), true);
        } else {
          var res2 = Core.moveGroup(state, d.name, d.overId, d.after);
          if (!res2.ok) { msg($('preview-msg'), res2.error || t('排序失败'), false); return; }
          save(); renderAll();
          msg($('preview-msg'), t('分组顺序已更新'), true);
        }
      });
      previewList.addEventListener('dragend', function () {
        previewDrag = null;
        clearPreviewDropMarks();
        document.querySelectorAll('#preview-list .dragging').forEach(function (el) { el.classList.remove('dragging'); });
      });
    }

    $('update-now-btn').addEventListener('click', function () { startInAppUpdate(); });
    $('update-later-btn').addEventListener('click', function () { $('update-modal').hidden = true; });
    var openFolderBtn = $('update-open-folder-btn');
    if (openFolderBtn) openFolderBtn.addEventListener('click', function () { if (window.nativeOpenUpdateFolder) window.nativeOpenUpdateFolder(); });
  }

  // ---------------------------------------------------------------- 更新检测
  var APP_VERSION = '1.0.0';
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
    if (manual && out) msg(out, '正在检查更新…', true);
    var includePre = !!(state.settings && state.settings.checkPrerelease);
    var ghHeaders = { headers: { 'Accept': 'application/vnd.github+json' } };
    // 默认只查正式版（releases/latest 天然跳过预发布）；开启预发布检查后
    // 改查发布列表，取版本号最高的一个（正式版与预发布版一起比较）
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
    req
      .then(function (d) {
        var latest = d ? String(d.tag_name || '').replace(/^v/i, '') : '';
        if (d && latest && isNewerVersion(latest, APP_VERSION)) {
          latestRelease = d;
          updateReleaseUrl = d.html_url || updateReleaseUrl;
          var title = d.prerelease ? t('发现预发布版 v{0}', latest) : t('发现新版本 v{0}', latest);
          $('update-title').textContent = title;
          $('update-desc').textContent = t('当前版本 v{0}，最新版本 v{1}。点「立即更新」将直接在软件内下载并安装。', APP_VERSION, latest);
          $('update-modal').hidden = false;
          applyI18n($('update-modal'));
          // 桌面版：该版本的安装包若已下载过，按钮直接变「立即安装」；
          // 并提供打开安装包文件夹的入口，自动安装没起来时可手动运行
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
      })
      .catch(function () {
        if (manual && out) msg(out, '检查更新失败，请检查网络后重试', false);
      });
  }

  // 桌面版按当前平台/架构从发布附件里挑安装包（更新弹窗与开始更新共用）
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

  // 软件内更新：优先在应用内下载安装包并调起系统安装程序；任何一步做不到才打开下载页。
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
      $('update-modal').hidden = true;
      toast(t('软件内更新失败，已打开下载页'), false);
      window.open(updateReleaseUrl, '_blank');
    }
    // 桌面版（Electron）：主进程下载安装包（已下载同版本会跳过下载）并打开安装程序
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
    // 安卓版：按 CPU 架构选对应的 APK，原生下载到缓存后调起系统安装器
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
    // 网页版或找不到对应安装包：打开下载页
    $('update-modal').hidden = true;
    window.open(updateReleaseUrl, '_blank');
  }

  function b64utf8(s) { return btoa(unescape(encodeURIComponent(s))); }
  // 兜底保存：写缓存文件后调系统分享面板（可从面板里存到文件/发给其它应用）
  function shareDownload(filename, text) {
    var cap = window.Capacitor;
    var fs = cap.Plugins.Filesystem;
    var share = cap.Plugins.Share;
    fs.writeFile({ path: filename, data: text, directory: 'CACHE', encoding: 'utf8' })
      .then(function () { return fs.getUri({ path: filename, directory: 'CACHE' }); })
      .then(function (r) { return share.share({ title: filename, url: r.uri }); })
      .catch(function () {
        var em = $('export-msg');
        if (em) msg(em, '保存失败，请改用「复制 YAML」', false);
      });
  }
  function download(filename, text, type) {
    // 安卓 App（Capacitor 的 WebView）不处理 blob 链接下载，点了没反应；
    // 原生环境优先走系统「另存为」对话框（SaveAs 插件 / SAF）：用户在文件管理器里自己选保存位置；
    // 没有该插件时退回 Filesystem 写缓存 + 系统分享面板。
    var cap = window.Capacitor;
    if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform() && cap.Plugins) {
      if (cap.Plugins.SaveAs) {
        var mime = type || (filename.slice(-5) === '.json' ? 'application/json' : (filename.slice(-4) === '.txt' ? 'text/plain' : 'text/yaml'));
        var payload = { filename: filename, contentType: mime, data: b64utf8(text) };
        var safSave = function () {
          cap.Plugins.SaveAs.saveAs(payload)
            .then(function () {
              var em = $('export-msg');
              if (em) msg(em, t('文件已保存'), true);
            })
            .catch(function (e) {
              // 只有用户在系统对话框里主动取消才算取消；其它失败（写入出错、进程被回收等）
              // 自动退回分享保存，别让导出的内容丢了
              if (e && /cancel/i.test(e.message || '')) {
                var em = $('export-msg');
                if (em) msg(em, t('已取消保存'), false);
                return;
              }
              shareDownload(filename, text);
            });
        };
        // 首选直接存到系统「下载」文件夹：不离开应用、不弹选位置对话框，
        // 从根上避开「选位置期间应用被系统回收 → 只剩 0 KB 空文件」；旧系统不支持时再走对话框保存
        if (typeof cap.Plugins.SaveAs.saveToDownloads === 'function') {
          cap.Plugins.SaveAs.saveToDownloads(payload)
            .then(function () {
              var em = $('export-msg');
              if (em) msg(em, t('已保存到下载文件夹'), true);
            })
            .catch(function () { safSave(); });
        } else {
          safSave();
        }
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

  // 仅在正常加载时回写（持久化旧数据迁移）；损坏数据已另存备份，绝不覆盖原存储
  if (!loadIssue) save();
  bind();
  bindQuick();
  bindAdv();
  syncRuleType();
  renderAll();
  // 初始界面模式：网页版默认快捷模式，桌面/安卓原生默认高级模式；用户切换后记住选择
  document.body.classList.toggle('quick-mode', uiMode === 'quick');
  if ($('quick-app')) $('quick-app').hidden = uiMode !== 'quick';
  if ($('adv-app')) $('adv-app').hidden = uiMode === 'quick';
  if (uiMode === 'quick') {
    syncQuickSourcesWithState();
    applyQuickSources();
    if (!loadIssue) save();
    renderQuick();
    renderAdv();
    applyI18n($('quick-app'));
  } else {
    renderAdv();
    applyI18n($('adv-app'));
  }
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
})();
