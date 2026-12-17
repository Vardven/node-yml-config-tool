/* app.js — UI 层：状态存 localStorage，初始状态完全为空 */
(function () {
  'use strict';
  var Core = window.NodeYmlCore;
  var KEY = 'node-yml-config-tool-state-v1';
  var loadIssue = null;
  var state = load();
  var editingNodeId = null;
  var revealSubs = {};

  function load() {
    // 损坏数据由 Core 另存备份并返回 issue，绝不静默覆盖原数据
    var res = Core.loadStateFromStorage(localStorage, KEY);
    if (res.issue) { loadIssue = res.issue; return res.state; }
    return migrateState(res.state);
  }
  function migrateState(s) {
    (s.nodes || []).forEach(function (n) { if (n && n.details) Core.normalizeDetails(n.details); });
    // 旧版内置「默认」分组改为内置策略组「全部节点」
    s.groups = (s.groups || []).filter(function (g) { return g !== '默认' && g !== Core.ALL_GROUP; });
    s.nodes.forEach(function (n) { if (n.groupName === '默认') n.groupName = Core.ALL_GROUP; });
    if (!s.settings || typeof s.settings !== 'object') s.settings = {};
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
    if (!Array.isArray(s.rules)) { s.rules = Core.defaultRules(); s.rulesScheme = 'bettbox1'; return s; }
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
      var freshRules = Core.defaultRules();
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
    var defs = Core.defaultRules();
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
      var badges = '<span class="badge">' + esc(n.type) + '</span>';
      return '<div class="card">' +
        '<div class="card-head"><input type="checkbox" class="node-check" data-id="' + n.id + '"' + (selectedNodeIds[n.id] ? ' checked' : '') + '><strong>' + esc(name) + '</strong><span class="badges">' + badges + '</span></div>' +
        '<pre class="yaml">' + esc(Core.nodeYaml(n)) + '</pre>' +
        '<div class="row">' +
        '<button data-act="link" data-id="' + n.id + '">复制链接</button>' +
        '<button data-act="edit" data-id="' + n.id + '">编辑</button>' +
        '<button data-act="del" data-id="' + n.id + '" class="danger">删除</button>' +
        '</div></div>';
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

  function renderAll() { renderNodes(); renderGroups(); renderSubs(); renderRules(); renderPreview(); renderYaml(); applyI18n(); }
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

  // ---------------------------------------------------------------- 事件绑定
  function bind() {
    document.querySelectorAll('.tab-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.tab-btn').forEach(function (b) { b.classList.remove('active'); });
        document.querySelectorAll('.tab-page').forEach(function (p) { p.classList.remove('active'); });
        document.body.classList.remove('settings-open');
        $('settings-btn').classList.remove('active');
        btn.classList.add('active');
        $('tab-' + btn.dataset.tab).classList.add('active');
        if (btn.dataset.tab === 'export') renderYaml();
      });
    });
    // 右上角「设置」按钮：打开设置页（关于内容在设置页里）
    $('settings-back').addEventListener('click', function () {
      document.body.classList.remove('settings-open');
      document.querySelector('[data-tab="nodes"]').click();
    });
    $('settings-btn').addEventListener('click', function () {
      document.querySelectorAll('.tab-btn').forEach(function (b) { b.classList.remove('active'); });
      document.querySelectorAll('.tab-page').forEach(function (p) { p.classList.remove('active'); });
      document.body.classList.add('settings-open');
      $('settings-btn').classList.add('active');
      $('tab-about').classList.add('active');
    });

    $('rule-list').addEventListener('change', function (e) {
      var sel = e.target.closest('.rule-target-sel');
      if (sel) { state.rules[Number(sel.dataset.idx)].target = sel.value; save(); return; }
      var ni = e.target.closest('.rule-name-input');
      if (ni) { state.rules[Number(ni.dataset.idx)].name = ni.value.trim(); save(); }
    });
    $('rule-list').addEventListener('click', function (e) {
      var btn = e.target.closest('button'); if (!btn) return;
      var i = Number(btn.dataset.idx);
      if (btn.dataset.ract === 'del') state.rules.splice(i, 1);
      else if (btn.dataset.ract === 'up' && i > 0) { var t1 = state.rules[i - 1]; state.rules[i - 1] = state.rules[i]; state.rules[i] = t1; }
      else if (btn.dataset.ract === 'down' && i < state.rules.length - 1) { var t2 = state.rules[i + 1]; state.rules[i + 1] = state.rules[i]; state.rules[i] = t2; }
      else return;
      save(); renderRules(); applyI18n();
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
      save(); renderRules(); applyI18n();
      msg($('rule-msg'), t('规则已添加'), true);
    });
    $('reset-rules-btn').addEventListener('click', function () {
      if (!window.confirm(t('确定要恢复默认分流规则吗？'))) return;
      state.rules = Core.defaultRules();
      save(); renderRules(); applyI18n();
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
      } else if (btn.dataset.act === 'edit') {
        editingNodeId = id;
        fillForm(node);
        $('save-node-btn').textContent = t('保存修改');
        document.querySelector('[data-tab="add"]').click();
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
      });
    }
    var hostsChk = $('hosts-optimize');
    if (hostsChk) {
      hostsChk.checked = !state.settings || state.settings.hostsOptimize !== false;
      hostsChk.addEventListener('change', function () {
        if (!state.settings) state.settings = {};
        state.settings.hostsOptimize = hostsChk.checked;
        save();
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
  syncRuleType();
  renderAll();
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
