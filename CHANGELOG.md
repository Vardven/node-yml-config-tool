# Changelog

本文件记录 node-yml-config-tool 的所有重要变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/)。

## [1.0.42] — 2026-12-17

软件内更新的安装包改为存到系统默认下载目录：

- **Electron 主进程**（`electron/main.js`）：更新安装包从 `userData/updates` 改为保存到系统默认下载目录（`app.getPath('downloads')`，Windows 即用户的「下载」文件夹，与浏览器下载位置一致）；「打开安装包所在文件夹」也直接打开该目录；同版本已下载且大小一致的安装包仍会跳过重复下载。
- **日志不污染下载目录**：`update.log` 仍保留在 `userData/updates/update.log`，仅安装包落到下载目录。
- 回归测试新增 9.1 校验下载路径，共 29 项。

## [1.0.41] — 2026-12-17

调整两个策略组的默认选中项，避免新导入配置后 FCM 通知不可用：

- **FCM** 组默认选择从「直连」改为「默认代理」：`mtalk.google.com` 的 5228/5229/443 直连会被网络阻断，且其真实 DNS 解析依赖代理，走直连会持续连接失败；组内仍保留「直连」选项。
- **Apple** 组默认选择改为「直连」（显式写成 `default-selected: 直连`）：Apple 相关服务默认直连；组内仍保留代理选项。
- 回归测试新增 8.1 校验上述默认选择，共 28 项；`mihomo -t` 校验改为复用本机已有 GeoIP 数据，避免临时目录联网下载 MMDB 导致环境性失败。

## [1.0.40] — 2026-12-17

修复代码审计确认的 5 项缺陷，新增设置页的「内网域名」与「TUN 开关」（含 `strict-route`），并补充可重复执行的回归测试（`npm test`）。修复原则：**不丢用户已有数据、旧数据可自动迁移、导出的 YAML 能被 mihomo 直接校验通过**。

### 改动概览

| 项目 | 内容 |
| --- | --- |
| 基线提交 | `fab9cc4` |
| 版本 | 1.0.40 |
| 改动范围 | `www/js/core.js`、`www/js/app.js`、`www/index.html`、`www/js/i18n.js`、`README.md`、`package.json` 修改；新增 `tests/regression.test.js`、`CHANGELOG.md` |
| 改动统计 | 6 个文件变更，+441 / −102 行；另新增 2 个文件 |

| # | 问题 | 根因 | 修复要点 | 对应测试 |
| --- | --- | --- | --- | --- |
| 1 | 部分协议 SNI 导出/往返丢失 | SNI 同时存 `servername` 与 `sni` 两份，各协议读取不同字段 | 统一只存 `servername`，读取兼容旧 `sni`，按协议导出 | 1.1、1.2 |
| 2 | 导入 Clash YAML 丢字段、alpn 变 `[object Object]` | 自研 YAML 解析不识别块状列表；字段名映射与存储字段不一致 | 重写块状列表判定；导入字段统一映射到规范字段 | 2.1、2.2 |
| 3 | 分组名 / 订阅名缺少校验，可生成冲突或非法 YAML | 仅拦截 `\|` 和空值；未拦保留名、YAML 特殊字符、跨类型重名 | 新增统一校验函数，所有入口（新建/重命名/订阅/导入）接入 | 3.1–3.4 |
| 4 | 分享链接 / 协议字段往返丢 `fp`、`scy`、`serviceName`、`mode`、`congestion` | 生成与解析两侧用了不同的字段名 | 生成侧全部走规范化取值函数，解析侧保留规范字段 | 4.1–4.5 |
| 5 | 本地存储数据损坏时被静默清空并覆盖 | `load()` 吞异常返回空状态，启动末尾无条件 `save()` 写回 | 校验结构、原文另存备份、损坏时不回写并提示 | 5.1–5.5 |
| 6 | 设置页无法填写内网域名，生成的 DNS 没有内网域 system 例外 | 只有内置的 `*: system` 与 private 规则集，用户无法追加 | 设置页新增「内网域名」输入框，规范化后写入 `nameserver-policy: system` 与 `fake-ip-filter` | 6.1–6.3 |
| 7 | TUN 无开关、生成配置缺 `strict-route`，严格路由下局域网访问易异常 | `tun` 段写死 `enable: true` / `auto-route: true`，无严格路由、无局域网排除 | 设置页新增「启用 TUN / 自动路由 / 严格路由 / 排除局域网网段」四个开关（默认全开）；局域网私有/链路本地/组播网段写入 `route-exclude-address` | 7.1–7.3、综合.3 |

### Fixed

#### 1）SNI 字段规范化

- **问题表现**：表单风格节点只写了 `servername` 时，`trojan` / `hysteria2` / `tuic` / `anytls` 导出的 YAML 不带 `sni`；分享链接生成读 `d.servername`，而部分导入路径只写 `d.sni`，往返后 SNI 丢失；字段双写还会让导出的 YAML 同时出现 `servername` 和 `sni`。
- **改动**（`www/js/core.js`）：
  - 新增 `normalizeDetails()`：把 `sni` 合并进 `servername` 并删除 `sni`，解析分享链接（vless/vmess/trojan 等）时不再双写。
  - `buildNodeYaml()`：`vless`/`vmess` 输出 `servername`，`trojan`/`hysteria2`/`tuic`/`anytls` 输出 `sni`，`ss` 不输出；输入用 `pickSni()` 兼容旧数据。
  - `buildShareLink()`：各协议统一用 `pickSni()` 输出 `sni`。
- **改动**（`www/js/app.js`）：表单保存不再写 `details.sni`；回填 `servername || sni`。
- **兼容性**：旧数据里只有 `sni` 的节点，在加载时的 `migrateState()` 与 `parseClashProxies()` 内都会自动迁移为 `servername`。

#### 2）Clash YAML 导入解析修复

- **问题表现**：导入形如下面的块状写法时：
  ```yaml
  alpn:
    - h2
    - http/1.1
  ```
  `parseClashProxies()` 把 `alpn` 解析成对象，再导出成为 `alpn: [[object Object]]`，导致配置非法；同时 `client-fingerprint`、`grpc-opts.grpc-service-name`、`xhttp-opts.mode`、`congestion-controller`、`cipher`（ss 的 method）等字段导入后与导出/编辑所用字段不一致，出现"导入即丢"。
- **改动**（`www/js/core.js`）：
  - `parseClashProxies()`：用 `nextMeaningful()` 向后预读，正确区分块状列表与嵌套映射；重置 `pendingKey` / `pendingObj` / `pendingSubKey`，流式写法（`alpn: [h2, http/1.1]`）保持正常。
  - `clashItemToNode()`：导入字段统一到规范字段（`clientFingerprint`、`transportServiceName`、`transportMode`、`congestionController`、`cipher`/`method`、`servername`），兼容字符串 `"true"` 与字符串形式的 `alpn`，结束后走 `normalizeDetails()`。
  - 解析出的 `alpn` 列表过滤空值与 `[object Object]` 脏值。
- **兼容性**：`normalizeDetails()` 同时识别旧别名（`fingerprint`、`serviceName`、`xhttpMode`、`congestionControl`、`cipher`），旧数据无需手工处理。

#### 3）分组名 / 订阅名校验

- **问题表现**：自定义分组名、订阅名此前只校验非空与不含 `|`，可以起名为 `全部节点`、`DIRECT`、`REJECT`、内置策略组名或 `GLOBAL`，生成 YAML 时与内置出站冲突；也可以包含 `, [ ] { } # : 引号 反斜杠` 等会破坏 YAML 的字符；分组与订阅可重名；导入 YAML 时把 `rawName` 第一段直接当分组名，旧数据里的非法名字会生成冲突分组。
- **改动**（`www/js/core.js`）：
  - 新增 `isReservedGroupName()`：保留 `全部节点`、`SERVICE_GROUPS`、内置 `POLICY_GROUPS` 名，以及 `DIRECT`/`REJECT`/`PASS`/`GLOBAL`/`REJECT-DROP`（不区分大小写）。
  - 新增 `validateGroupName()`：非空 + 禁止 YAML 特殊字符与控制字符 + 禁止保留名。
  - 新增 `validateSubscriptionName()`：在分组名校验基础上，再拒绝与已有订阅重名、与任何分组（含内置策略组）重名。
  - `addGroup()`、`renameGroup()`、`addSubscription()` 及订阅改名统一走上述校验，并互为排重（分组 ↔ 订阅不能重名）。
  - `listGroups()` 收集订阅分组时跳过非法名字。
- **改动**（`www/js/app.js`）：保存节点时的分组名、订阅改名、批量导入时 `rawName` 前缀识别都改为调用 `Core.validateGroupName` / `Core.validateSubscriptionName`；前缀不合法时回退到默认分组并用 `detectCountry` 推断地区。
- **说明**：保留原有合法命名习惯，未放宽 `|` 的限制（节点名分段格式依赖它）。

#### 4）分享链接与协议字段往返

- **问题表现**：`buildShareLink()` 中 vless/trojan/anytls 写 `d.fingerprint`（实际存的是 `clientFingerprint`），`scy` 写 `d.method`（vmess 实际存 `cipher`），xhttp 写 `xhttpMode`，gRPC 写 `serviceName`，tuic 写 `congestionControl` —— 这些字段在规范数据里已改名，导致生成分享链接时静默丢字段。
- **改动**（`www/js/core.js`）：`buildShareLink()` 全部改用 `pickSni()` / `pickFingerprint()` / `pickServiceName()` / `pickXhttpMode()` / `pickCongestion()` / `pickCipher()` / `alpnList()` 取值；`ss` 分享链接兼容 `method || cipher`；`alpn` 统一规整为数组输出。

#### 5）本地存储损坏保护

- **问题表现**：`app.js` 的 `load()` 在 `JSON.parse` 抛错或结构不合法时直接返回 `emptyState()`，紧接着启动末尾的 `save()` 把空状态写回 `localStorage`，用户原有节点/分组/订阅被永久覆盖且无任何提示。
- **改动**（`www/js/core.js`）：
  - 新增 `parseStoredState()`：校验 JSON 可解析且 `nodes`/`groups`/`subscriptions` 均为数组。
  - 新增 `loadStateFromStorage()`：数据损坏时把原始字符串另存为 `node-yml-config-tool-state-v1.corrupt.<时间戳>` 备份，返回空状态 + `issue`；读取本身抛异常时返回 `read` 类 `issue` 而不崩溃。
- **改动**（`www/js/app.js`）：
  - `load()` 改走 `Core.loadStateFromStorage()`；有 `issue` 时跳过 `migrateState` 与启动回写 `save()`。
  - 启动时若存在 `loadIssue`，用 toast 提示"本地数据读取失败，原数据已备份为「…」"（备份失败或无备份键时给出对应文案）。
  - 正常加载路径仍执行 `migrateState()` 并回写一次，旧数据迁移照常生效。

### Added

#### 6）内网域名设置（设置 → DNS 设置）

- **背景**：生成的 DNS 只有 `"*": system`（仅匹配无点主机名）与 `rule-set:private: system`，公司/家庭内网域名（如 `hb.com`）无法走系统 DNS，且会被 fake-ip 接管。
- **改动**：
  - `www/js/core.js`：新增 `normalizeIntranetDomain()` / `parseIntranetDomains()`。支持每行一个、逗号/空白分隔；`hb.com` 规范化为 `+.hb.com`（覆盖自身及子域名），`+.hb.com`、`*.hb.com` 原样保留前缀，统一转小写、去重；非法项（含协议、IP、下划线、空格等）返回错误并列出具体项。
  - `www/js/core.js` 生成 YAML：
    - Bettbox 方案：在 `nameserver-policy` 的 `rule-set:private: system` 之后追加每条形如 `"+.hb.com": system`；同时把这些域名追加到 `fake-ip-filter`。
    - 经典方案：填写了内网域名时才输出 `fake-ip-filter: [...]` 与 `nameserver-policy`（每项 `"+.hb.com": system`）；未填时不改变原输出。
  - `www/js/app.js`：`migrateState()` 把 `settings.intranetDomains` 规范化为数组（兼容旧数据或手填字符串）；设置页文本框 `#intranet-domains` 修改（失焦/确认）时校验，合法则保存并提示「已保存 N 条内网域名」/「已清空内网域名」，不合法则不保存并在输入框下方提示错误。
  - `www/index.html`：DNS 设置卡片新增「内网域名（每行一个，走系统 DNS 解析并跳过 fake-ip）」文本框与说明。
- **注意**：内网域名只在 DNS 层改为系统解析并跳过 fake-ip，不改变分流规则；走直连还是走代理仍由规则决定（内网 IP 段默认直连由原有规则处理）。

#### 7）TUN 开关与局域网排除（设置 → TUN 设置）

- **改动**：
  - `www/index.html`：新增「TUN 设置」卡片，提供四个复选框：`tun-enable`（启用 TUN）、`tun-auto-route`（自动路由 auto-route）、`tun-strict-route`（严格路由 strict-route）、`tun-bypass-lan`（排除局域网网段 route-exclude-address）。
  - `www/js/app.js`：`migrateState()` 为旧数据补默认值（四项默认均为 `true`）；四个开关改动立即保存，并与 `syncTunDeps()` 联动（关闭 TUN 时其余三项置灰；关闭自动路由时严格路由与局域网排除置灰）。
  - `www/js/core.js`：`generateFullYaml()` 的 `tun` 段改为读取设置：
    - 默认输出 `enable: true`、`stack: mixed`、`mtu: 9000`、`dns-hijack`、`auto-route: true`、`auto-redirect: true`、`strict-route: true`、`route-exclude-address`（局域网网段列表）、`auto-detect-interface: true`；
    - `tunEnable: false` 时只输出 `tun:\n  enable: false`；
    - `tunStrictRoute: false` 时输出 `strict-route: false`；
    - `tunAutoRoute: false` 时 `auto-route`、`auto-redirect` 输出 `false`，且 `strict-route` 强制为 `false`、不输出 `route-exclude-address`（两者都依赖自动路由）；
    - `tunBypassLan: false` 时不输出 `route-exclude-address`。
  - **局域网排除网段**（新增常量 `Core.LAN_ROUTE_EXCLUDE`，写入 `tun.route-exclude-address`）：`10.0.0.0/8`、`100.64.0.0/10`、`127.0.0.0/8`、`169.254.0.0/16`、`172.16.0.0/12`、`192.168.0.0/16`、`224.0.0.0/4`、`240.0.0.0/4`、`::1/128`、`fc00::/7`、`fe80::/10`、`ff00::/8`。这些目标地址不进入 TUN、走系统原路由，覆盖 RFC1918 私有网段、CGNAT、回环、链路本地（APIPA）、组播/保留段（mDNS 224.0.0.251、SSDP 239.255.255.250 等）以及 IPv6 回环/ULA/链路本地/组播段，避免严格路由下访问局域网设备、局域网服务发现、内网 DNS 异常。
  - `www/js/i18n.js`：7 种语言（zh-TW / en / ru / fa / ja / ko 词典）补充 TUN 设置与内网域名相关文案。
  - `README.md`：设置功能说明补充内网域名与 TUN 开关。

#### 测试与工程

- `tests/regression.test.js`：无第三方依赖，直接用 Node 运行（通过 `vm` 加载 `www/js/core.js`），共 27 项用例（原 20 项 + 6.1–6.3 内网域名 + 7.1–7.3 TUN 开关与局域网排除 + 综合.3）。
- `package.json`：新增 `"test": "node tests/regression.test.js"` 脚本。

### 验证结果

本机 Node + mihomo 内核环境下执行 `npm test`：

```
共 27 项，通过 27，失败 0
```

| 分组 | 用例 |
| --- | --- |
| 1. SNI | 表单风格只有 `servername` 时 trojan/hysteria2/tuic/anytls 导出 `sni`；vless/vmess 仍用 `servername`，旧数据只有 `sni` 也能导出 |
| 2. YAML 导入 | 块状/流式 `alpn`、`client-fingerprint`、`grpc-service-name`、`xhttp.mode`、`cipher` 导入后不丢且可再导出；`alpn` 不再出现 `[object Object]` |
| 3. 名称校验 | 分组新建/重命名拒绝保留名与特殊字符并同步节点；订阅名拒绝保留名、特殊字符、与分组重名；旧数据非法订阅名不生成冲突分组 |
| 4. 往返 | vless gRPC 的 `fp`/`serviceName`、vless xhttp 的 `mode`、vmess 的 `scy`/`fp`、tuic/anytls 的 `congestion`/`fp` 经分享链接与 YAML 往返后保留；旧字段别名仍可读取 |
| 5. 存储保护 | 损坏 JSON / 结构不合法 → 返回空状态并另存备份；正常与空数据不产生 `issue`/备份；读取抛异常不崩溃；`normalizeDetails()` 迁移旧别名 |
| 6. 内网域名 | 规范化（补 `+.`、小写、去重、非法项报错）；Bettbox 方案写入 `nameserver-policy: system` 并加入 `fake-ip-filter`；经典方案只在填写时输出例外 |
| 7. TUN 开关与局域网排除 | 默认 `enable`/`auto-route`/`strict-route` 均为 `true` 且输出 `route-exclude-address`（12 个私有/链路本地/组播/保留段）；关闭 TUN 只输出 `enable: false`（无 `dns-hijack`、无 `route-exclude-address`）；关严格路由 → `strict-route: false`；关自动路由 → `auto-route`/`auto-redirect`/`strict-route` 均为 `false` 且无 `route-exclude-address`；`tunBypassLan: false` 时不输出排除段 |
| 综合 | 生成 YAML 含新分组/订阅且无重复策略组；默认配置通过 `mihomo -t` 校验；关闭 TUN + 关闭 hosts + 经典方案 + 内网域名的配置也通过 `mihomo -t` 校验 |

> 注：综合.2、综合.3 依赖本机 mihomo 内核路径，内核不存在时会自动 SKIP。

### 兼容性与影响面

- **旧数据**：`localStorage` 键名不变（`node-yml-config-tool-state-v1`）；加载时通过 `migrateState()` + `normalizeDetails()` 自动把旧别名合并为规范字段、补齐 `intranetDomains` / `tunEnable` / `tunAutoRoute` / `tunStrictRoute` / `tunBypassLan` 默认值；无需用户手动清理。
- **导出**：修正 SNI 字段按协议输出及规范化字段取值；**生成的配置有两处默认变化**：`tun` 段新增 `strict-route: true` 与 `route-exclude-address`（局域网私有/链路本地/组播段直连不进 TUN），设置页填写内网域名后 `dns` 段新增对应 `nameserver-policy` 与 `fake-ip-filter` 条目（不填写则与之前一致）；YAML 结构、节点命名格式（`分组|地区|服务器|端口`）、策略组/规则生成逻辑未改。
- **行为变化（用户可感知）**：
  - 新建/重命名分组或订阅时，若名称是内置保留名或含 YAML 特殊字符会被拒绝并给出中文提示；
  - 本地存储损坏时不再静默变空，会提示并保留备份键；
  - 之前已保存但名字不合法的订阅，在生成 YAML 时不再产出冲突分组；
  - 设置页新增「内网域名」文本框与「TUN 设置」卡片；TUN 默认开启 `strict-route` 并通过 `route-exclude-address` 排除局域网网段（均可在设置里关闭）；关闭 TUN 后生成的配置只保留 `tun.enable: false`，仅系统代理生效。
  - 局域网排除依赖 `auto-route`：关闭自动路由时不会输出 `route-exclude-address`；若局域网使用不在上述列表内的特殊网段（如公网 IP 内网），需自行在配置里补充 `route-exclude-address` 或关闭严格路由。
- **未改动**：规则生成、策略组编排、订阅拉取、Electron 壳与更新逻辑均未改。

### 已知问题（不在本次范围内）

以下为审计中发现、尚未修复的问题，待后续版本处理：

1. `MATCH` 之后的规则为死规则，未做提示或裁剪；
2. `force` 与 `skip-cert-verify` 的互斥/覆盖逻辑（`core.js` 规则生成侧）；
3. `electron/main.js` 自动更新下载未做哈希/签名校验；
4. classic DNS 方案的其余遗留问题：`default-nameserver` 仍为明文 UDP、`listen: 0.0.0.0:53`、`fallback` 含直连明文/TLS 服务器，以及整体防泄漏策略。
