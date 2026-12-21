# Changelog

本文件记录 **node-yml-config-tool** 的版本变更，格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/)，版本号遵循[语义化版本（SemVer）](https://semver.org/lang/zh-CN/)。

> **版本整合说明**：自 `1.0.0` 起，此前 `1.0.x` 的逐项迭代版本统一整合为 `1.0.0` 正式基线，旧版本号与历史发布不再单独维护；后续所有变更均通过分支 + Pull Request 审计后合并，并只在发布时打新标签。

## [Unreleased] — 2026-12-21

### CDN / WARP 节点国家检测：桌面端通过本机内核实测真实出口

- **原因**：国家检测原先只解析节点服务器域名并查询该 IP 的归属地。以 `saas.sin.fan` 这类 Cloudflare 前置节点为例，域名解析到的是 Cloudflare 任意播入口（如 `172.64.229.66`，IP 库归属美国），而节点真实出口在 Cloudflare WARP（如 `104.28.157.39`，日本千叶），仅凭 DNS 无法得知；旧逻辑遇到 Cloudflare IP 直接计为「CDN 前置无法确定」。
- **桌面端出口实测**：新增 `electron/exit-probe.js`，自动查找本机 Clash / mihomo 兼容内核（Clash Verge 的 `verge-mihomo.exe`、Mihomo Party、PATH 中的 `mihomo` 等，也可用环境变量 `MIHOMO_BIN` 指定），为待测节点生成临时最小配置（随机本地端口、`bind-address: 127.0.0.1`、`allow-lan: false`）启动内核，经该节点请求 `ip-api.com`（失败时用 HTTPS `ipwho.is` 兜底）获得真实出口 IP 与国家代码，测完立即结束内核并清理临时目录。
- **接线**：主进程新增 `probe-exit` IPC（协议白名单与字段校验，用核心生成节点 YAML/节点名），preload 暴露 `nativeProbeExit`；前端国家检测统一走 `locateTargets`：DNS + IP 归属地成功直接采用，遇到 CDN 前置或查询失败且桌面端提供 `nativeProbeExit` 时逐节点实测出口；网页版与移动端无法建立代理协议连接，保持原 DNS 定位逻辑（CDN 节点提示无法确定或手动填写）。找不到内核时提示可用 `MIHOMO_BIN` 指定路径。
- 6 种界面语言补充「出口实测失败：{0}」「未知错误」与无内核提示文案；README 补充检测原理、桌面内核要求与隐私说明。
- 测试：新增 25.1（模块/最小配置/仅本机监听）、25.2（本地假 SOCKS5 出口 + 真实 mihomo 内核集成，返回 `104.28.157.39` / `JP` / `Narita`）、25.3（主进程 IPC / preload / 前端 / 六语翻译接线），回归测试共 **62 项**全部通过；Electron 冒烟验证 Cloudflare 入口节点由「未知」实测为「日本」且提示 `检测完成：1 个已定位，0 个 CDN 前置无法确定，0 个失败`，模拟无内核时给出明确提示，控制台 0 报错。

### 预览地区分组国旗在桌面端与网页版正常显示

- **问题**：预览分组卡片此前用国旗 emoji 表示地区 / 直连分组，Windows 桌面端与电脑浏览器缺少彩色旗帜字体，只能退化成 `CN`、`HK`、`JP`、`US` 等字母（手机端正常显示旗帜）。
- **修复**：改用随应用打包的 Qure 风格国旗 SVG（`www/assets/flags/`，`cn/hk/jp/us/sg/de/gb/kr/au/ch/nl` 共 11 个自包含矢量文件），`groupIconHtml` 输出 `<img class="gflag">`，不依赖系统 emoji 字体、离线可用，桌面端 / 网页版 / 移动端显示一致；预览分组列表与节点页的分组管理共用同一图标；台湾地区组使用中国国旗图标。`www/**/*` 已随桌面安装包和移动端 Capacitor 打包，网页版静态资源部署后同步生效。
- 回归测试新增 24.1（映射与本地 SVG 自包含校验、不再使用旗帜 emoji、样式与打包范围），共 **59 项**全部通过；Electron 冒烟验证桌面与 390px 移动视口下 12 个地区/直连分组国旗全部加载成功（`naturalWidth = 144`）、节点页分组管理图标正常，控制台 0 报错。

### 订阅导入本地节点自动按订阅名分组

- **行为变更**：生成页订阅卡片点「导入为本地节点 / 重新导入节点」后，不再把节点全部放进「全部节点」分组；改为按订阅名自动创建同名自定义分组（如 `AWS`），该订阅解析出的本地节点全部归入这个分组，节点名以 `AWS|` 开头，在分流预览与导出配置中作为独立自定义分组出现（同时仍会被各地区组按节点名筛选收录）。
- **已有同名分组直接复用**：如果已经存在同名分组（例如重新导入、或之前已建过该分组），节点直接进入该分组，不会重复创建空分组；订阅名为空、含 YAML 特殊字符或为内置/保留名时回落到「全部节点」。
- 订阅卡片已导入提示与导入成功提示会显示目标分组（如 `已导入为本地节点 · 分组：AWS`），6 种界面语言补充「分组：{0}」文案。
- 回归测试新增 23.1–23.4（分组自动创建与导出、已有分组复用、保留名回落、界面文案与 6 语翻译），共 **58 项**全部通过；Electron 冒烟验证订阅名 AWS 导入 8 个节点全部进入 AWS 分组、重新导入复用分组不重复创建、第二个订阅 SG 自动新建 SG 分组，控制台 0 报错。

### 修复与体验

- **「模板广场」改为「我的模板」（本机模板）**：移除弹窗内与上方三张模板卡重复的内置模板列表，弹窗只保留「保存当前配置为模板」和本机已保存模板列表；保存内容包括自定义分组、分流规则与设置（DNS / TUN 等），应用时自动补回缺失的自定义分组并保留目标有效的规则；模板仅保存在当前设备，不含节点与订阅。
- **订阅链接只检测有效性与节点数量**：在「添加节点 → 订阅内容 / 解析订阅」中粘贴订阅链接后点「解析订阅」，不再铺开数百行候选节点，只显示「订阅有效 · 共 N 个节点 · 协议分布」摘要与「导入全部节点」按钮；无效时给出明确原因（拉取失败 HTTP 状态 / 未解析到节点）。
- **修复解析后的订阅无法导入**：此前解析订阅链接后再点「导入为节点」，会把文本框里的 URL 当订阅内容解析并报红字「没有从内容里解析出任何节点」。现在「导入为节点」复用检测结果（未检测则自动先检测再导入），支持把订阅链接直接导入所选分组或新建分组；解析内容后直接导入同样复用已解析候选（含修改后的地点）；导入成功后自动关闭弹窗并提示成功 / 重复 / 跳过数量。
- 回归测试新增 18.1、18.2，共 **48 项**全部通过。

### 修复 1.0.0 → 1.1.0 升级后旧数据"丢失"

- **根因**：1.1.0 在 `electron/main.js` 顶部新增 `app.setName('Clash YML 配置工具')`，Electron 的 `userData` 目录随之从旧版的 `%APPDATA%\node-yml-config-tool` 变成 `%APPDATA%\Clash YML 配置工具`；localStorage（LevelDB）跟着换到了新目录，旧数据仍在旧目录里但新版本读不到，看起来像被清空。
- **修复**：启动时把 `userData` 固定回旧目录 `node-yml-config-tool`（`app.setPath('userData', ...)`），显示名称仍用「Clash YML 配置工具」；若旧目录没有本地存储而 1.1.0 新目录有数据（首次从 1.1.0 升级的用户），先把新目录完整复制到旧目录再使用；两个目录都有数据时优先旧目录（保留 1.0.0 及更早的原始数据，新目录保持原样不删除）。
- **验证**：用本机真实的旧版数据副本实测：修复后 `userData` 指向 `node-yml-config-tool`，旧状态成功读出（10 个节点、4 个订阅、8 条规则，无损坏备份）；模拟仅有 1.1.0 新目录数据的用户时自动复制到旧目录并同样读出；回归测试新增 20.1，共 **51 项**全部通过。

### 修复订阅检测「明明有效却提示 Failed to fetch」并支持任意格式订阅导入（2026-12-21 后续）

- **根因**：① 网页版用浏览器 `fetch` 直接请求订阅链接，订阅站未返回 CORS 头且浏览器禁止自定义 UA → `Failed to fetch`；② 桌面端与网页统一发送 `User-Agent: clash.meta`，部分订阅站会屏蔽/断开该 UA；③ 订阅源之前只能作为 `proxy-providers`，Clash 无法直接加载 v2rayN/base64 链接列表格式。
- **修复**：拉取 UA 改为 `Clash/1.18.0`（失败依次重试 `v2rayN/6.0` 与默认 UA，桌面端在主进程重试）；新增 Worker 同源代理 `GET /api/fetch-sub?url=…`（校验 `X-Requested-With` 与同源 Origin，仅允许 http/https，拦截 localhost/内网地址，5MB 与 15s 上限，带 UA 重试）；网页版优先走代理，非 Workers 静态托管自动回退直连并给出「浏览器跨域限制」提示。
- **任意格式订阅直接导入**：订阅源卡片新增「导入为本地节点 / 重新导入节点」按钮，支持 Clash YAML、Base64、v2rayN 链接列表、纯链接列表；解析后转为本地节点（`proxies`，带 `订阅导入` 来源），并停止作为 `proxy-providers` 导出；修改地址自动清理旧导入节点并恢复订阅源模式；检测结果标注格式（`Clash 配置` / `链接列表（v2rayN 等）`），链接列表格式提示需导入为本地节点。
- 6 种界面语言补充相关文案；回归测试新增 22.1（Worker `/api/fetch-sub` 校验/重试/错误码）与 22.2（UA、代理、导入为本地节点静态断言与 6 语翻译），共 **54 项**全部通过；Electron 冒烟覆盖同源代理拉取 v2rayN Base64 订阅（3 节点）、检测摘要、导入为本地节点（3 节点入 `proxies`、无 `proxy-providers`）、改地址回退 Clash 订阅并检测（2 节点 Clash 配置）、上游 404 提示，控制台 0 报错。

### 粘贴源快捷设置分组与检测国家（2026-12-21 后续）

- **粘贴节点卡片新增「分组」下拉框**：可直接选择已有分组，或选「新建分组…」行内输入名称并「应用」（Enter 亦可，支持取消）；切换后该粘贴源名下全部本地节点移入新分组并即时刷新节点名（重名自动补协议后缀 / 序号），后续修改粘贴内容重新解析时也沿用该目标分组。旧数据源自动补默认分组「全部节点」。
- **粘贴节点卡片新增「检测国家」按钮**：对地点仍为「未知」的节点按服务器地址批量查询（域名先解析 A/AAAA，Cloudflare 前置标为无法确定），回填国家/地区并即时更新节点名与导出内容；完成后在卡片下方显示「检测完成：X 个已定位，Y 个 CDN 前置无法确定，Z 个失败」。
- 6 种界面语言补充分组下拉、检测国家、新建分组校验等文案；回归测试新增 21.1，共 **52 项**全部通过；Electron 冒烟验证新建分组/切换分组/模拟 ipwho.is 回填日本/切回已有分组全流程，控制台 0 报错。

### 订阅检测与「源 → 节点」同步（2026-12-21 后续）

- **生成页订阅卡片新增「检测」按钮**：拉取订阅并校验有效性，徽章显示「有效 · N 节点」，下方显示 `订阅有效：共 N 个节点（协议分布） · 检测时间`；无效时给出「订阅无效：拉取失败（HTTP xxx）/ 未解析到节点」。检测结果写入订阅源对象（链接变化自动作废），并在左侧预览的订阅分组中显示「已检测：共 N 个节点」。
- **节点管理新增「订阅节点」只读区**：列出生成页添加的订阅，显示检测状态、节点数与「检测 / 查看节点」按钮；检测后可展开只读节点清单（协议徽章 + 地点|地址|端口），不计入本地节点、不写入 `proxies`，删除订阅源后该区域同步移除。
- **明确「源 → 节点」单向派生规则并修复同步问题**：
  - **订阅源**（远程，`proxy-providers`）：节点由 Clash 客户端加载，生成页与节点管理都可检测/只读查看；从订阅链接导入到本地的节点记录 `originSubUrl` 并标记 `订阅导入`；删除订阅源时一并删除这些本地节点与检测缓存（确认框提示将删除的本地节点数量）。
  - **粘贴源**（本地）：解析出的节点带 `quickSourceId` 并标记 `粘贴源`；删除粘贴源会删除其节点；粘贴源徽章改为按实际存活节点数统计（删除单个节点后即时更新）；编辑节点保留 `quickSourceId` / `originSubUrl`，修复编辑后删除来源漏删节点的问题。
  - **预览节点行新增删除按钮**：在生成页左侧预览直接删除本地节点，与节点管理共用 `state.nodes`，两处及来源徽章即时同步。
- 6 种界面语言补充检测、订阅节点、来源标记、删除确认等文案；回归测试新增 19.1、19.2，共 **50 项**全部通过；Electron 冒烟覆盖订阅检测、节点管理只读区展开 5 个节点、预览删除同步、订阅导入节点来源标记、删除订阅源同步清理本地节点，控制台 0 报错。

## [1.1.0] — 2026-12-19

### 统一界面重构（web / desktop / mobile）

- **合并双模式为单一自适应工作台**：移除 `quick-app` / `adv-app` 两套 HTML、重复的预览与节点源渲染函数（`renderQuickPreview` / `renderAdvPreview` / `renderQuickSources` / `renderAdvSources`）及全部双模式切换逻辑；统一为 `renderPreview / renderSources / renderNodes / renderGroups / renderRules / renderAll` 与一套事件绑定。
- **布局重设计**：桌面 / 网页为「左侧常驻预览 + 右侧工作区（生成 / 节点 / 路由 / 设置）」；≤1120px 自动切换为单列 + 底部导航（预览 / 生成 / 节点 / 路由 / 设置）；节点添加 / 编辑 / 订阅导入合并为底部抽屉式弹窗（两个标签页）。
- **视觉设计系统**：全新重写 `www/css/style.css`（CSS 变量、圆角卡片、轻阴影、蓝白配色、明暗主题切换并持久化、滚动条优化、响应式断点、移动端安全区 `viewport-fit=cover` / `env(safe-area-inset-bottom)`、16px 输入字号、底部抽屉与操作栏吸底）。
- **功能去重与整理**：订阅管理并入「导入源」卡片（订阅链接 / 粘贴节点共用同一数据源，支持自定义名称、节点数徽章、上下移、折叠、删除、拖动排序）；「添加节点」与「订阅 / 导入内容 / 解析订阅」合并到一个弹窗的两个标签页；移除重复的旧标签页导航与独立导出页（下载 / 复制 YAML 位于预览，JSON 备份与节点链接导出位于设置 → 数据与备份）。
- **逻辑修复**：粘贴源只在内容变化时重建其名下节点，保留用户删除与排序（修复旧版每次生成或编辑都会把删掉的节点加回来、删除节点源后派生节点残留的问题）；删除节点源同步清理其订阅或派生节点；节点管理行内 ↑↓ 与预览拖动共享同一 `state.nodes` 顺序；规则与 DNS/TUN 等设置改动统一实时刷新预览与 YAML；弹窗支持 Esc / 点击遮罩关闭与滚动锁定。
- **i18n**：7 种语言补充新版界面新增文案（导航、标签、空状态、错误提示）。
- **测试**：回归测试更新 15.1，为统一界面结构校验（单一渲染入口、无重复模式、页面无重复 id、`app.js` 全部 `$()` 引用存在、明暗主题/安全区样式、6 种语言关键翻译）；Electron 冒烟覆盖桌面与 390px 移动视口、弹窗底部抽屉、主题切换、内网域名实时刷新等，共 **46 项**通过。

### 桌面端（Electron，`redesign/desktop` 分支）

- **窗口记忆**：启动恢复上次窗口大小 / 位置 / 最大化状态（`userData/window-state.json`），并对多显示器变化做可见性校验；最小尺寸 960×640，首次显示前使用 `backgroundColor` 避免白屏闪烁。
- **单实例**：`requestSingleInstanceLock()`；重复启动时恢复并聚焦已有窗口，避免多窗口同时写同一份本地数据。
- **快捷键菜单**：Windows / Linux 隐藏原生菜单栏保持自定义顶栏简洁，但保留编辑（复制 / 粘贴 / 全选等）与视图（缩放）加速键；开发环境保留刷新 / 开发者工具，打包后禁用 F12 / Ctrl+Shift+I / Cmd+Opt+I。
- **导航安全**：除 `setWindowOpenHandler` 外新增 `will-navigate` 拦截，页面不能跳转到外部地址，外链统一交给系统浏览器。
- **回归测试**：新增 16.1 校验窗口记忆、单实例、菜单与安全配置，共 **45 项**通过。

### 移动端（Android / Capacitor / 移动浏览器，`redesign/mobile` 分支）

- **PWA 清单**：`manifest.webmanifest` 更新为独立显示（`standalone` + `display_override`、`scope: "./"`、`id`、`categories`、`lang`），主题色 `#2563eb`、背景色 `#eef3fa`，加入 `any` 与 `maskable` 两种用途图标。
- **Capacitor 配置**：`androidScheme: "https"`、禁止明文与混合内容（`cleartext: false`、`allowMixedContent: false`）、关闭发布环境 WebView 调试（`webContentsDebuggingEnabled: false`），保留 `CapacitorHttp`。
- **移动端交互与安全区**：补充顶部 `safe-area-inset-top`、左右安全区、横屏内边距；触控 `touch-action: manipulation` / 去除点击高亮；按钮最小高度 42px（小号 36px）、图标按钮 40px、底部导航当前项胶囊高亮；底部抽屉顶部把手；`prefers-reduced-motion` 关闭动画。
- **返回键关闭弹窗**：打开弹窗时写入一条 history 状态，Android 硬件返回键 / 浏览器返回键先关闭弹窗而不是退出应用；手动关闭时同步回退历史记录，不污染返回栈。
- **页面元信息**：`format-detection`（避免电话号码自动识别成链接）、`color-scheme: light dark`。
- **回归测试**：新增 17.1 校验清单、Capacitor 安全项、安全区/触控样式与返回键逻辑，共 **46 项**通过。

### 修复 1.0.0 发布说明中列出的剩余审计问题

- **高级模式改版（左侧预览 + 右侧细分设置）**：移除原顶部标签页，改为与快捷模式一致的双栏布局——左侧实时预览（核心统计、分组卡片可展开/拖动排序、节点列表可拖动排序、可视化/YAML 切换、下载配置/生成订阅链接），右侧手风琴折叠面板：节点导入（与快捷模式共用 `quickSources` 数据：订阅链接/粘贴节点源卡片，支持自定义名称、节点数徽章、上下移、折叠、删除与拖动排序；内嵌手动添加节点与订阅管理）、节点管理（搜索/分组/协议筛选、批量选择、协议徽章、顺序号与 ↑↓ 排序、复制链接/编辑/删除）、自定义分组、分流规则、基础和 DNS 配置、导出与备份；同一时间只展开一个主面板，底部固定「生成配置」「模板广场」；规则与 DNS/TUN 等设置改动实时刷新左侧预览与 YAML；7 种界面语言补充文案，旧元素 ID 保留以复用全部事件与测试；回归测试新增 15.1。
- **规则 `MATCH` 之后的死规则**：`defaultRules()` 移除原末尾永不生效的 `NETWORK,UDP,REJECT`（默认规则 40 → 39 条，最后一条为 `MATCH`）；旧数据加载时自动清理带 `builtin` 标记的该条死规则，用户自加规则不受影响；新增自定义规则自动插入第一个 `MATCH` 之前；若手动移到 `MATCH` 之后，页面显示警告，导出 YAML 时自动截断到 `MATCH` 为止（`Core.countRulesAfterMatch` / `Core.rulesForExport`）；7 种界面语言补充警告文案。
- **订阅强制 `skip-cert-verify`**：`proxy-providers` 的 `override` 不再写入 `skip-cert-verify: true`（仅保留 `udp: true`），订阅节点默认校验证书；节点级 `skipCertVerify` 仍按需导出。
- **桌面端更新包 SHA-256 校验**：新增 `electron/update-verify.js`，`download-update` / `update-downloaded` 强制接收并校验 Release 附件的 `asset.digest`（`sha256:<hex>`）；下载先写 `.part`，校验通过才重命名并启动安装程序；已存在的同名文件复用前重新计算哈希；`digest` 缺失/非法/不匹配一律拒绝启动并回退到 Releases 下载页；`preload.js`、`www/js/app.js` 同步传递 `asset.digest`，`update.log` 记录校验结果。
- **经典 DNS 方案防泄漏加固**：`listen` 改为仅本机 `127.0.0.1:53`；`default-nameserver` 改为 IP 型 DoH（`223.5.5.5`、`1.12.12.12#DIRECT`），不再使用明文 UDP；`nameserver` 改为 IP 型 DoH 直连，`fallback` 全部为加密 DNS（DoH/DoT）并指定 `#默认代理`，不再包含明文 `8.8.8.8`/`8.8.4.4` 或直连境外 DNS；新增 `proxy-server-nameserver` / `direct-nameserver`（国内 DoH 直连）及 `direct-nameserver-follow-policy`；`nameserver-policy` 补 `"*": system` 与 `rule-set:private: system`，`fake-ip-filter` 补齐 LAN/私有/服务域名过滤；`cn` / `fakeip_filter` / `connectcheck` 规则集在两种 DNS 方案下均输出以供引用。
- **Windows 安装界面逐文件实时明细**：新增 `scripts/patch-nsis.js`（npm `postinstall` 自动执行，幂等；`electron-builder` 锁定 `24.13.3`），将模板中 7z 解压后的整目录 `CopyFiles /SILENT` 替换为 `YmlCopyExtractedTree`：逐文件复制到安装目录，每写入一个文件立即在明细框打印 `[写入新版] 相对路径 [大小]` 并更新进度，复制完成后输出汇总；旧版文件删除清单在同一阶段列出；复制失败保留错误标志供模板重试。移除原先「解压完成后统一扫描再输出」的旧实现。
- **分流预览与拖动排序（新增「分流预览」页）**：实时预览导出配置中的全部分流组/策略组及其成员/可选成员（默认代理、手动选择、自定义分组、订阅分组、14 个服务组、AdBlock、直连、11 个地区组、其他节点，共 32 个，服务组定义与导出共用 `SERVICE_GROUP_DEFS`）；支持拖动分组卡片调整 `proxy-groups` 顺序（保存到 `settings.groupOrder`）与拖动组内节点调整 `proxies` 全局顺序（`Core.previewGroups` / `Core.moveGroup` / `Core.reorderGroupNode`，仅重排成员占用的槽位、不影响其他节点）；7 种界面语言补齐预览与拖拽文案。
- **短订阅链接**：订阅链接改为优先生成短链接（`/s/<16字节随机ID>?k=<32字节密钥>`，约 90 字符）：页面将 YAML gzip 后 AES-GCM 加密，密文存 Durable Object `SUB_DO`（`wrangler.jsonc` 增加绑定与 SQLite 迁移，90 天过期 + 闹钟清理），密钥仅在链接参数中传递、服务器不存明文；`worker/index.mjs` 新增 `POST /api/sub` 创建短链与 `GET/HEAD /s/<id>` 解密回传 YAML（过期 410、错误密钥 400、非法/超限 400/413），保留旧内嵌长链 `GET /api/sub?c=…`；短链不可用时前端自动回退长链并提示。打包/文档与 6 种语言文案同步，Worker 测试覆盖加密短链全流程。
- **网页版快捷模式（配置生成器 + 可视化预览）**：网页版默认进入单页配置生成器，顶部可切换快捷模式 / 高级模式（桌面与安卓原生默认仍为高级模式）。右侧为节点源卡片（订阅链接 → `proxy-providers`、粘贴节点 → 分享链接/Base64/Clash YAML），支持折叠、删除、拖动排序与实时解析计数；提供精简版 / 标准版 / 完整版三档模板（16/24/30 代理组、6/25/36 规则集，`Core.applyTemplate` 保留目标有效的自定义规则、丢弃指向被裁服务的规则并重建默认规则）与本地自定义模板广场；左侧实时可视化预览核心统计、分组卡片（显示类型/默认项、展开成员、拖动调整 `proxy-groups` 顺序）、节点列表（拖动调整 `proxies` 顺序）并可切换 YAML 视图；支持下载配置与生成 `/api/sub` 订阅链接。新增 `worker/index.mjs`（Cloudflare Worker 无状态解码 gzip/明文 payload 回传 YAML）与 `wrangler.jsonc` Worker 入口配置，7 种界面语言补齐文案。
- **快捷模式订阅源自定义名称**：订阅链接卡片新增「订阅名称」输入框（留空按域名自动命名），应用后写入订阅名并同步为预览里的订阅分组名与 `proxy-providers` 键；改名/新建走 `Core.validateSubscriptionName`，重名、内置保留名、YAML 特殊字符会标红「名称无效」并保留上一个有效名称；修改链接时按域名自动命名的名称自动跟随新域名，自定义名称保持不变；旧数据自动沿用已关联订阅的当前名称。补充 6 种语言词条与回归测试 14.4。
- **便携版打包修复**：`scripts/patch-nsis.js` 给模板补丁同时写入 `!include "${BUILD_RESOURCES_DIR}\installer-details.nsh"`，`build/installer-details.nsh` 增加 include guard 并处理 portable 构建中 `customInit` 未展开导致的变量使用告警，修复 `electron-builder --win` 同时构建 NSIS 安装版与 portable 版时便携版因缺少 `YmlCopyExtractedTree` / NSIS `-WX` 6001 告警而失败的问题。
- **Cloudflare 网页版部署修复**：`wrangler.jsonc` 的 Worker `name` 由 `clash-yml-config-tool` 统一为 `node-yml-config-tool`（与仓库/项目名一致，避免 Workers Builds 因名称不匹配构建失败）；`package.json` 新增 `wrangler` devDependency 与 `deploy` 脚本；README 修正「Deploy to Cloudflare」按钮链接为 `?url=https://github.com/Vardven/node-yml-config-tool`，并补充连接 GitHub 部署时各字段的填写说明。
- 回归测试新增 10.1–10.4、11.1、12.1–12.3、13.1、14.1–14.4（更新哈希校验、digest 传递链路、MATCH 死规则、订阅证书校验、NSIS 逐文件明细、分流预览与分组/节点拖动排序、Cloudflare 部署配置、快捷模式三档模板与规则裁剪、订阅 Worker 编解码、订阅自定义名称与重名/保留名校验、高级模式左预览右手风琴布局），新增综合.4（精简版/标准版通过 `mihomo -t`），并重写 6.3 经典 DNS 断言，共 **46 项**全部通过；本地构建安装包并做了静默安装/覆盖升级/卸载实机验证。

## [1.0.0] — 2026-12-17

### 核心功能

- **节点管理**：支持 vless / vmess / trojan / hysteria2 / tuic / anytls / ss 分享链接解析（单条/批量、断行自动拼接、空格清理）与手动添加；节点按 `分组名|地点名|地址|端口` 自动命名，支持按域名后缀预填地区、自动去重、多选/筛选全选/批量删除；任意节点可复制回 v2rayN 分享链接，也可一键导出全部节点链接清单。
- **订阅管理**：添加订阅链接后导出 `proxy-providers` 并生成同名分组与手动选择/地区组联动；支持在线拉取订阅解析（带国家/地区识别、CDN 前置标注）与粘贴 Base64 / Clash YAML 内容解码导入；订阅支持改名、换链接、删除。
- **分组与策略组**：按 Bettbox 托管模式生成手动选择、11 个地区组、其他节点及默认代理 / AI / YouTube / Google / Telegram / Netflix 等服务组与双直连组；支持自定义分组新建、重命名（同步节点名）、删除、整组/逐个移动节点，并支持地区组类型切换（手动选择 / 自动测速 / 故障转移）。
- **分流规则**：内置 40 条 Bettbox 默认规则（规则集 `appshubcc/bett-rules`）锁定防误改；支持自定义 RULE-SET / DOMAIN-SUFFIX / DOMAIN-KEYWORD / DOMAIN / IP-CIDR / GEOIP / MATCH 规则，可命名、删除、任意调序。
- **配置导出**：生成完整 Clash / mihomo YAML（全局、sniffing、TUN、DNS、策略组、规则集），可复制或下载；支持 JSON 备份导出/导入。
- **DNS 与防泄漏**：默认 Bettbox 按服务分家解析方案（DoH、fake-ip、nameserver-policy、fake-ip-filter）与经典方案切换、hosts 优化开关、内网域名例外（填写 `hb.com` 自动生成 `+.hb.com: system` 并加入 fake-ip-filter，格式不合法整批拒绝并提示）。
- **TUN 设置**：可开关「启用 TUN / 自动路由 / 严格路由」，默认全开；自动路由开启时默认写入 `route-exclude-address` 排除 RFC1918、CGNAT、回环、链路本地、组播、保留及 IPv6 本地网段，避免严格路由下局域网/MDNS/SSDP/内网 DNS 异常；关闭 TUN 仅输出 `enable: false`。
- **多语言与界面**：简体中文、繁體中文、English、Русский、فارسی、日本語、한국어 共 7 种界面语言；所有操作有底部悬浮提示。

### 软件内更新与安装体验

- 桌面端（Windows / macOS）支持应用内检查与下载更新包：安装包保存到**系统默认下载目录**（Windows 即「下载」文件夹，与浏览器下载位置一致），同版本且大小一致时跳过重复下载；更新日志保留在 `userData/updates/update.log`，不污染下载目录；弹窗可打开安装包所在文件夹手动运行。
- Windows NSIS 安装界面展开并显示逐文件明细：安装前列出并统计被旧版卸载程序删除的旧版文件，新版释放后列出写入的新版文件（相对路径 + 大小）及数量/体积汇总；卸载界面同样展开明细。
- 策略组默认选择：FCM 默认「默认代理」（避免 `mtalk.google.com` 直连被阻断），Apple 默认「直连」，组内保留全部选项。

### 修复与加固

- 统一 SNI 字段为 `servername`，按协议导出 `servername` / `sni`，兼容旧字段。
- 修复 Clash YAML 导入丢失 `alpn` / `client-fingerprint` / `grpc-service-name` / `xhttp.mode` / `cipher` 等字段，以及块状/流式 alpn 解析异常。
- 修复分享链接往返丢失 `fp` / `scy` / `serviceName` / `mode` / `congestion` 等参数。
- 分组与订阅名称校验：拒绝内置保留名与 YAML 特殊字符；旧数据中的非法订阅名不再生成冲突分组。
- 本地存储损坏保护：解析失败时先另存 `.corrupt.<时间戳>` 备份并以空状态提示，不再静默覆盖；旧字段自动迁移。
- TUN 段补 `strict-route`、`route-exclude-address` 等防泄漏默认值；移除固定的 `tun.enable: true` 硬编码。

### 回归测试

- `npm test` 运行 `tests/regression.test.js`：覆盖 SNI、YAML 导入、名称校验、分享链接往返、存储保护、内网域名、TUN 开关与局域网排除、策略组默认项等 **29 项用例**，并对生成的配置执行 `mihomo -t` 校验（复用本机已有 GeoIP 数据）。

[1.0.0]: https://github.com/Vardven/node-yml-config-tool/releases/tag/v1.0.0

[1.1.0]: https://github.com/Vardven/node-yml-config-tool/releases/tag/v1.1.0
