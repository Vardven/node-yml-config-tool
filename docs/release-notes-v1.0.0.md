# node-yml-config-tool v1.0.0 发布说明

> 发布日期：2026-12-17 · 标签：`v1.0.0`

**v1.0.0 是整合正式基线**：把此前 `1.0.x` 期间逐项迭代的功能、修复与体验改进统一收拢为 1.0 版本，旧版本号与零散发布不再单独维护。本文说明 1.0.0 包含的全部功能、升级注意事项与版本控制规则。

---

## 一、功能总览

### 1. 节点与订阅管理

- 解析 **vless / vmess / trojan / hysteria2 / tuic / anytls / ss** 分享链接（单条或批量，自动修复断行、清理空格），支持手动填写参数。
- 节点按 `分组名|地点名|地址|端口` 自动命名，按链接备注/域名后缀预填地区，无法判断时提示手动填写；支持重复检测、多选/全选/批量删除、按分组筛选。
- 任意节点可复制为 v2rayN 分享链接，支持一键复制/下载全部节点链接清单。
- 订阅链接导出为 `proxy-providers`，自动生成同名分组并进入手动选择与地区组；支持在线解析订阅（含国家/地区检测、CDN 前置标注）与粘贴 Base64 / Clash YAML 内容解码导入；订阅可改名、换链接、删除。

### 2. 分组、策略组与规则

- 内置 Bettbox 托管模式分组：手动选择、11 个地区组、其他节点、默认代理及 AI / YouTube / Google / Telegram / Netflix 等服务组、双直连组（IPv4 / IPv6 优先）。
- 地区组类型可切换：手动选择 / 自动测速（url-test）/ 故障转移（fallback）。
- 自定义分组支持新建、重命名（同步节点名）、删除、整组/逐个移动节点；导出为真正的策略组并挂在「手动选择」下。
- 分组名与订阅名校验：拒绝内置保留名、YAML 特殊字符与互相重名，旧数据中的非法订阅名不会生成冲突分组。
- 40 条 Bettbox 默认分流规则（`appshubcc/bett-rules`）锁定保护；自定义规则支持 RULE-SET / DOMAIN-SUFFIX / DOMAIN-KEYWORD / DOMAIN / IP-CIDR / GEOIP / MATCH，可命名、删除、任意调序。

### 3. 导出配置、DNS 与 TUN 防泄漏

- 生成完整 Clash / mihomo YAML（全局、sniffing、TUN、DNS、策略组、规则集），可复制或下载；支持 JSON 备份导出/导入。
- **DNS 设置**：Bettbox 按服务分家解析（DoH、fake-ip、`nameserver-policy`、`fake-ip-filter`）与经典方案切换；hosts 优化开关；内网域名例外（`hb.com` 自动生成 `+.hb.com: system` 并跳过 fake-ip，非法输入整批拒绝并提示）。
- **TUN 设置**：启用 TUN、自动路由、严格路由、排除局域网网段四个开关（默认全开、联动置灰）。
  - 自动路由开启时写入 `route-exclude-address`，排除 RFC1918、CGNAT、回环、链路本地、组播/保留及 IPv6 本地网段，避免严格路由下局域网访问、mDNS / SSDP 与内网 DNS 异常；
  - 关闭 TUN 时仅输出 `tun.enable: false`；关闭自动路由时不再输出严格路由与排除网段。
- 多语言界面：简体中文、繁體中文、English、Русский、فارسی、日本語、한국어。
- 本地存储损坏时自动另存 `.corrupt.<时间戳>` 备份并提示，不覆盖原数据；旧字段自动迁移。

### 4. 软件内更新与安装体验（1.0.0 重点改进）

- **更新安装包保存到系统默认下载目录**（Windows 即「下载」文件夹，与浏览器下载一致）；同版本且大小一致的安装包跳过重复下载；日志仍写 `userData/updates/update.log`，不污染下载目录；更新弹窗可打开安装包所在文件夹手动运行。
- **Windows 安装界面逐文件明细**：
  - 安装明细框默认展开；
  - 安装前扫描旧版安装目录，安装时逐条列出**被旧版卸载程序移除的旧版文件**；
  - 新版文件释放后逐条列出**写入的新版文件（相对路径 + 大小）**，并显示删除/写入文件数量与体积汇总、安装收尾信息；
  - 卸载界面同样展开并显示卸载说明，用户数据保留。
- 策略组默认选择：**FCM → 默认代理**（`mtalk.google.com` 直连被阻断）、**Apple → 直连**，组内保留全部选项。

### 5. 修复与加固

- 统一 SNI 字段为 `servername` 并按协议导出 `servername` / `sni`，兼容旧 `sni` 字段。
- 修复 Clash YAML 导入丢失 `alpn` / `client-fingerprint` / `grpc-service-name` / `xhttp.mode` / `cipher` 等字段及块状 alpn 解析异常。
- 修复分享链接往返丢失 `fp` / `scy` / `serviceName` / `mode` / `congestion` 等参数。
- 分组/订阅名校验、本地存储损坏备份、TUN 严格路由与局域网排除默认值等审计修复全部包含在 1.0.0 中。

### 6. 多端产物

- **Windows**：x64 / ARM64 安装版（NSIS）与免安装版（Portable），自签名证书签名。
- **macOS**：Apple Silicon / Intel DMG（未签名）。
- **Android**：通用正式签名 APK 与分架构 APK，可覆盖升级。
- **网页版**：`www/` 纯静态，可部署至 Cloudflare Pages 或任意静态托管。

---

## 二、升级与兼容性说明

- **数据兼容**：`localStorage` 键名不变（`node-yml-config-tool-state-v1`），从旧版本升级会自动迁移旧字段并补齐新设置默认值，无需手动清理。
- **生成的 YAML 默认变化**（相较早期版本）：
  - `tun` 段默认包含 `strict-route: true` 与 `route-exclude-address`（可在设置页关闭严格路由或局域网排除）；
  - 设置页填写内网域名后，`dns` 段新增对应的 `nameserver-policy: system` 与 `fake-ip-filter` 条目（不填写则与之前一致）。
- **安装包位置变化**：软件内更新下载的安装包现在位于系统「下载」文件夹，而非应用数据目录。
- **更新包校验**：当前版本暂未对下载的更新包做哈希/签名校验（见「已知问题」），下载后如遇异常请到 Releases 页手动下载核对。

### 已知问题

> 注：以下第 1–4 项已在后续修复中处理，详见 [v1.0.1 发布说明](release-notes-v1.0.1.md)（待发布）；第 5 项为 electron-builder 整包解压机制限制，安装界面会在释放完成后输出逐文件明细。

1. `MATCH` 之后的规则为死规则，暂未做提示或自动裁剪；
2. 规则生成中 `force` 与 `skip-cert-verify` 的互斥/覆盖逻辑仍有边界问题；
3. Electron 自动更新下载的安装包尚未做哈希或签名校验；
4. 经典 DNS 方案的 `default-nameserver` 仍为明文 UDP、`listen: 0.0.0.0:53`、fallback 含直连服务器等遗留项待后续版本改进；
5. Windows 安装界面基于 electron-builder 的整包解压机制：安装解压阶段只显示进度条，逐文件清单在文件释放完成后统一输出到明细框（不是逐文件实时滚动）。

---

## 三、版本控制与维护规则

### 1. 版本号（SemVer）

- 采用 `MAJOR.MINOR.PATCH` 语义化版本；
- **1.0.0 为整合基线**：此前所有 `1.0.x` 迭代统一整合为 1.0.0，不再保留旧版本号与历史发布；
- 后续：不兼容变更升 `MAJOR`，向后兼容的新功能升 `MINOR`，修复与优化升 `PATCH`；
- 版本号在 `package.json`、`www/js/app.js`、`www/index.html` 同步维护，发布以 `vX.Y.Z` 标签为准。

### 2. 分支与 PR 审计

- `main` 为主分支，保持随时可发布，**禁止直接推送**；
- 所有改动在独立分支完成：`feature/<主题>`、`fix/<主题>`、`release/<版本>`；
- 改动完成后创建 Pull Request，说明变更内容、影响范围与测试结果；
- 合并前必须经过**代码审计**（逻辑正确性、边界条件、安全与防泄漏、旧数据兼容性、测试覆盖）且 `npm test` 全部通过；审计通过后合并（推荐 Squash Merge）。

### 3. 发布流程

1. 更新版本号与 `CHANGELOG.md`；
2. 分支提交 → PR 审计 → 合并 `main`；
3. **确认后再发布**：创建并推送 `vX.Y.Z` 标签（不再对每个小改动单独发版，功能批量完成并测试通过后先询问是否发布）；
4. GitHub Actions 自动构建 Windows / macOS / Android 并将产物上传到 Release；
5. 发布说明写明新增功能、修复项、升级注意事项与版本控制说明。

### 4. 质量保障

- 仓库内置回归测试 `tests/regression.test.js`（`npm test`，当前 29 项），覆盖核心解析、校验、生成与存储保护逻辑，并对生成配置执行 `mihomo -t` 校验；
- 每次 PR 合并前必须跑通全部测试；涉及 YAML 生成、DNS/TUN 的改动需同时通过 `mihomo -t`。

---

## 四、下载

请在本 Release 附件中按系统与架构选择：

- Windows：`node-yml-config-tool-1.0.0-x64-setup.exe` / `-arm64-setup.exe` / 对应 Portable；
- macOS：`node-yml-config-tool-1.0.0-arm64.dmg` / `-x64.dmg`；
- Android：`app-release.apk`（推荐）或分架构 APK。

许可证：CC BY-NC-SA 4.0 · 作者：Vardven · 仓库：https://github.com/Vardven/node-yml-config-tool
