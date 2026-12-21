# Clash YML 配置工具（node-yml-config-tool）

把 **v2rayN 的单个节点** 与 **Clash 订阅** 融合到一份配置里：在一个工具里统一管理单个节点与订阅，自由分组，一键导出完整、可直接导入 Clash Verge / mihomo 的 YAML；反过来，也能把订阅里的节点拆成单个节点、复制成分享链接粘回 v2rayN 单独使用。

同一份代码提供四种形态：

| 形态 | 说明 |
| --- | --- |
| **网页版** | 纯静态 `www/`，可部署到任意静态托管，浏览器直接打开 |
| **Windows** | Electron 打包的安装版 / 免安装版（x64、ARM64） |
| **Android** | Capacitor 打包的 APK（正式签名、可覆盖升级，含通用包与分架构包） |
| **macOS** | Electron 打包的 DMG（Apple Silicon、Intel x64，未签名） |

当前版本：**v1.1.2**（在 v1.1.1 基础上的修复版本：订阅站点直连规则与导入失败提示、原创小猫应用图标、订阅用量统计透传与短链动态读取（订阅节点导入为本地节点后仍显示余量），详见 [CHANGELOG.md](CHANGELOG.md) 与 [v1.1.2 发布说明](docs/release-notes-v1.1.2.md)）。

---

## 功能特性

### 节点管理

- 支持 **vless / vmess / trojan / hysteria2 / tuic / anytls / ss** 分享链接解析：单条或一次粘贴多条批量添加，自动拼接被换行断开的长链接、清理多余空格；也可手动填写参数。
- 节点按 `分组名|地点名|地址|端口` 自动命名；添加时优先按链接备注、再按域名后缀预填国家/地区，CDN 前置或纯 IP 无法确定时提示手动填写，不随意猜测。
- **国家/地区检测**：先解析服务器域名并用 IP 归属地接口定位（适合直连节点）；遇到 Cloudflare 前置（CDN / WARP / 中转）节点时，仅凭 DNS 只能拿到 Anycast 入口 IP（其归属地往往不是真实出口），桌面端会自动调用本机 Clash / mihomo 兼容内核（自动查找 Clash Verge 的 `verge-mihomo.exe`、Mihomo Party、PATH 中的 `mihomo`，也可用环境变量 `MIHOMO_BIN` 指定路径）临时加载该节点，经节点实际访问 IP 归属地接口得到真实出口 IP 与国家/地区，测完立即退出内核并清理临时文件；网页版与移动端受浏览器限制无法直连代理协议，只能使用 DNS 定位，**无法确定真实出口的 CDN / Cloudflare 节点地点统一记为 `CF`**（再次检测会跳过，也可手动改地点），找不到本机内核时同样记为 `CF` 并给出明确提示。
- 列表支持勾选多选、按当前筛选全选、批量删除；导入时同分组内同类型、同地址端口与凭据的重复节点自动去重并提示。
- 任意节点可复制为 v2rayN 分享链接；导出页支持一键复制全部节点链接或下载链接清单 `.txt`。
- 本地节点带来源标记（`粘贴源` / `订阅导入` / 手动）：在左侧预览节点行或节点管理中删除节点会即时同步到两处，粘贴源徽章按实际存活节点数统计；编辑节点保留来源归属；粘贴源节点被全部删完后，修改粘贴内容可重新解析。
- **订阅节点（只读）**：节点管理页顶部展示「生成」页添加的订阅链接，可点「检测」校验有效性并查看节点清单（只读，不计入本地节点、不写入 `proxies`）；与左侧预览的订阅分组检测提示同步。

### 订阅管理

- 添加订阅链接后，导出配置会为每条订阅生成 `proxy-providers`，节点自动进入「手动选择」与各地区组，并生成同名分组挂在「手动选择」下；订阅改名、换链接、删除时联动更新。订阅 `override` 只补充 `udp: true`，**不再强制关闭证书校验**（`skip-cert-verify`），节点证书校验默认开启，单节点仍按自身设置导出。
- **生成页订阅卡片「检测」**：每张订阅链接卡片动作栏提供「检测」按钮，拉取订阅校验有效性，徽章显示「有效 · N 节点」，下方显示节点数、协议分布、格式（Clash 配置 / 链接列表（v2rayN 等））与检测时间；无效时提示具体原因（拉取失败 / 未解析到节点）。检测结果在节点管理「订阅节点」只读区与预览订阅分组中同步展示。删除订阅源会同时清理检测结果、订阅节点缓存以及从该订阅导入的本地节点（确认框会提示数量）。
- **订阅拉取修复**：订阅拉取优先使用 `Clash/1.18.0` UA（部分订阅站屏蔽 `clash.meta` 或按 UA 返回不同格式），失败时依次换 `v2rayN/6.0` 与默认 UA 重试；网页版通过同源 Worker 代理 `/api/fetch-sub` 拉取（绕过浏览器 CORS，限制 http/https、拒绝内网/本地地址、5MB / 15s 上限），非 Workers 静态托管时自动回退浏览器直连并给出跨域提示。
- **任意格式订阅直接导入为本地节点**：订阅源卡片新增「导入为本地节点 / 重新导入节点」按钮，支持 Clash YAML、Base64、v2rayN 链接列表、纯链接列表等格式，解析后转为本地节点（`proxies`）并记 `订阅导入` 来源；导入后的节点按订阅名自动进入同名自定义分组（如订阅 `AWS` 的节点进入 `AWS` 分组，已有同名分组则直接复用、不重复创建，订阅名不可用作分组名时回落到「全部节点」），已导入提示会显示所在分组；导入后该源不再作为 `proxy-providers` 导出（v2rayN/base64 订阅 Clash 无法直接加载），修改订阅地址会自动清理旧导入节点并恢复普通订阅源模式，删除订阅源同样同步删除其导入的本地节点。
- **检测订阅链接**：在「添加节点」弹窗粘贴订阅链接后点「解析订阅」，只检测订阅是否有效并显示节点总数与协议分布（不再铺开候选列表）；确认后点「导入全部节点」或「导入为节点」即可全部加入所选分组，无效时给出具体原因（拉取失败 / 未解析到节点）。从订阅链接导入的本地节点会标记 `订阅导入` 并记录来源地址，便于删除订阅源时一并清理。
- **解析订阅内容**：粘贴 Base64 内容自动解码（标准 / 无填充 / URL 安全字母表 / 双层编码均可），链接列表或 Clash YAML 均可解析为候选节点并列出，可勾选、一键检测国家/地区（桌面端遇到 CDN 前置节点会通过本机内核实测真实出口；网页端 / 移动端或找不到内核时标注「出口国家不确定」并允许手动修改）后再添加；Windows / Android 原生拉取不受跨域限制。
- **粘贴源快捷设置**：生成页每个「粘贴节点」卡片底部提供「分组」下拉框（可直接选已有分组，或选「新建分组…」行内输入并应用；切换后该源名下节点整体移动、重名自动加后缀）与「检测国家」按钮（对地点仍为「未知」的节点先按服务器地址查询，CDN 前置节点在桌面端再通过本机内核实测真实出口并回填地点，测不了/无内核的 CDN 节点地点记为 `CF`；失败时在卡片提示中给出数量与原因）。

### 分组与策略组

- 内置策略组与规则方案来自 **Bettbox 托管模式**：手动选择、11 个地区组、其他节点，以及默认代理 / AI / YouTube / Google / Telegram / Netflix 等服务组与双直连组（IPv4 优先 / IPv6 优先）。
- 地区组类型可切换：**手动选择**（选哪个用哪个）、**自动测速**（url-test）、**故障转移**（fallback），作用于 11 个地区组与「其他节点」。
- 支持**自定义分组**：新建、重命名（同步组内节点名）、删除、整组或逐个「移动节点」；导出时生成真正的策略组并挂在「手动选择」下，也可被自定义规则选为目标。
- 分组名 / 订阅名统一校验：拒绝内置保留名（如 `全部节点`、`DIRECT`、`REJECT`、`GLOBAL`、内置策略组名等）与 YAML 特殊字符，并与内置分组互斥重名。

### 实时预览与拖动排序

- **实时预览**：工作台**左侧预览区**（桌面）或「预览」页（手机）实时展示导出配置中的**全部 30+ 个分流组/策略组**（默认代理、手动选择、自定义分组、订阅分组、14 个服务组、AdBlock、直连、11 个地区组、其他节点）及其成员：地区组/自定义组/手动选择显示实际节点列表，服务组显示可选成员与默认项，订阅分组标注由客户端加载；按「全部 / 核心 / 服务 / 地区 / 自定义 / 订阅」分类筛选；地区组与直连组使用随应用打包的 Qure 风格国旗 SVG（`www/assets/flags/`，不依赖系统 emoji 字体，Windows 桌面端 / 网页版 / 移动端显示一致）；节点增删改、分组移动、订阅变化后即时刷新。
- **拖动调整分组顺序**：拖动分组卡片左侧的 ⋮⋮ 手柄调整 `proxy-groups` 顺序，顺序保存在本地 `settings.groupOrder`，并随 YAML 导出。
- **拖动调整节点顺序**：拖动节点前的 ⋮⋮ 手柄调整该组内节点顺序；只重排这些节点在 `state.nodes` 中占用的位置，写入导出 YAML 的 `proxies` 顺序，因此影响所有按节点筛选的分组（地区组、自定义组、其他节点、手动选择）以及 `url-test` / `fallback` 的尝试顺序，其余节点位置不变。

### 分流规则

- 内置 **39 条** Bettbox 默认规则（规则集 `appshubcc/bett-rules`）**不再锁定**，与自定义规则统一卡片样式（不再显示无用的「默认」标签徽章）；规则列表以卡片展示**可读名称 + 应用标签 + 原始规则文本 + 目标策略组 + 顺序号**（如 `AI 服务 · AI · RULE-SET,ai → AI`、`局域网 / 私有地址 · 局域网 · RULE-SET,private → DIRECT`）。
- **分流策略 / 应用标签配色与对齐**：参考 SubBoost 徽章风格，目标策略组与自定义应用标签均显示为圆角胶囊：浅色半透明同色底 + 同色描边 + 同色文字（直连 / DIRECT 绿、拒绝 红、AdBlock / 广告 / 金融 琥珀、AI 紫、Google / Telegram / 默认代理 蓝、Steam / FCM / 游戏 青、GitHub / Apple 等 灰，未知标签按名称稳定配色），明暗主题自动适配；目标策略组胶囊内嵌无边框下拉，切换后颜色即时更新；应用标签统一放在固定标签列（桌面 88px / 移动 86px）等宽居中，各行位置与宽度完全对齐，名称超长省略而不挤动标签。
- 所有规则（含默认规则）均可直接修改名称与应用标签（未填时按内置元数据或规则类型自动归类为域名 / IP / 逻辑 / 自定义）、切换目标策略组、删除，并用「顺序」数字框输入目标位置后回车跳转或用 ↑↓ 逐位移动；修改、移动、删除都会保存并在下次打开时保留，不再被加载逻辑还原；点「恢复默认规则」可重建当前模板的内置默认规则；`MATCH` 之后的规则会高亮提醒。
- 新添加的规则默认插在**局域网规则（`private` / `private_ip`）之后**（已有自定义规则末尾），不会插到 `MATCH` 之后；手动移到 `MATCH` 之后时页面给出提示，导出 YAML 时自动截断到 `MATCH` 为止（不写出死规则）。

### 配置导出与防泄漏

- 一键生成完整 mihomo / Clash YAML：全局、sniffing、TUN、DNS、策略组、规则集；本地节点与订阅（`proxy-providers`）合并成一份统一配置，可复制或下载 `.yaml` 导入 Clash Verge / mihomo 使用。
- **统一自适应工作台**（网页 / 桌面 / 移动共用同一套界面与逻辑，不再保留「快捷模式 / 高级模式」两套重复页面）：
  - **桌面与网页宽屏**：左侧为常驻实时预览（核心统计、分类筛选、分组卡片可展开与拖动排序、节点列表可拖动排序、可视化 / YAML 切换、底部「下载配置」「生成订阅链接」）；右侧工作区顶部为「生成 / 节点 / 路由 / 设置」四个分段页。
  - **手机与窄屏（≤1120px）**：自动切换为单列布局 + 底部固定导航（预览 / 生成 / 节点 / 路由 / 设置）；节点添加/编辑与订阅导入合并为底部抽屉式弹窗（「链接 / 手动填写」与「订阅内容 / 解析订阅」两个标签页）。
  - **外观**：全新设计系统（圆角卡片、轻阴影、蓝白配色、明暗主题一键切换并记忆），适配安全区、触控尺寸与移动端 16px 输入字号防缩放；Android 应用与移动浏览器支持 PWA 清单、返回键关闭弹窗、`maskable` 图标与减少动效偏好；应用图标为原创极简矢量小猫（白色猫头剪影、左耳粉色蝴蝶结、粉底白 `Y` 铃铛，蓝紫柔和渐变底，详见 `www/icon.svg`）。
- **DNS 设置**：
  - **Bettbox 方案**（默认）：按服务分家解析，国内域名直连解析，国外服务域名走各自代理组；DoH（`223.5.5.5`、`doh.pub` 等）、fake-ip 与 `nameserver-policy` / `fake-ip-filter`。
  - **经典方案**：国内主解析 + 国外兜底校验，并做了防泄漏加固——仅监听 `127.0.0.1:53`、`default-nameserver` 与国内 `nameserver` 使用 IP 型 DoH（无明文 UDP 引导）、`fallback` 全部为加密 DNS 且经「默认代理」查询、节点/直连域名由国内 DoH 直连解析；`fake-ip-filter` 与 `nameserver-policy` 同样包含 LAN/私有域名及内网域名例外。
  - **hosts 优化**开关：修复 Google Play 下载、钉死 DoH 服务器地址。
  - **内网域名**：每行一个（如 `hb.com` 自动规范为 `+.hb.com`，覆盖自身及子域名），写入 `nameserver-policy: system` 并加入 `fake-ip-filter`；格式不合法时整批拒绝、不保存并给出提示。
- **TUN 设置**：启用 TUN、自动路由（auto-route）、严格路由（strict-route）、排除局域网网段（route-exclude-address），默认全开并联动置灰。
  - 自动路由开启时写入 `route-exclude-address`，排除 RFC1918、CGNAT、回环、链路本地、组播/保留及 IPv6 本地网段（`10/8`、`100.64/10`、`127/8`、`169.254/16`、`172.16/12`、`192.168/16`、`224/4`、`240/4`、`::1/128`、`fc00::/7`、`fe80::/10`、`ff00::/8`），避免严格路由导致局域网、mDNS / SSDP 与内网 DNS 异常。
  - 关闭 TUN 时只输出 `tun.enable: false`，仅系统代理生效。

### 界面与数据

- 7 种界面语言：简体中文、繁體中文、English、Русский、فارسی、日本語、한국어。
- 所有操作结果以底部悬浮提示反馈；数据保存在浏览器 / 应用本地存储，可导出 JSON 备份并在新设备导入恢复。
- 本地存储损坏保护：读取失败时先把原始数据另存为 `.corrupt.<时间戳>` 备份并提示，不会静默清空覆盖；旧字段加载时自动迁移。

### 软件内更新与安装体验

- 桌面端应用内检查更新并下载安装包，**安装包保存到系统默认下载目录**（Windows 即「下载」文件夹，与浏览器下载一致），同一版本已下载且大小一致时跳过重复下载；更新日志保留在 `userData/updates/update.log`，不会往下载目录写日志；更新弹窗可直接打开安装包所在文件夹。
- **更新包强制 SHA-256 校验**：桌面端安装包下载/复用前都与 GitHub Release 附件 `asset.digest`（`sha256:…`）比对，先写入 `.part`，校验通过才重命名并启动安装程序；`digest` 缺失/格式非法/哈希不匹配时拒绝启动并回退到 Releases 下载页。
- **Windows 安装界面明细**：展开安装明细框；安装阶段先用旧版卸载程序移除旧版并在明细中列出被删除的旧版文件清单，随后**逐文件复制**新版程序，每写入一个文件立即输出 `[写入新版] 相对路径 [大小]`（不再等全部解压完成后集中输出），结束时给出删除/写入数量与体积汇总及安装收尾信息。
- 策略组默认选择：FCM 默认「默认代理」（避免 `mtalk.google.com` 直连被阻断导致通知不可用），Apple 默认「直连」，组内保留全部选项。

---

## 下载与安装

到 [Releases 页](https://github.com/Vardven/node-yml-config-tool/releases) 下载：

| 系统 | 文件 | 说明 |
| --- | --- | --- |
| Windows | `*-x64-setup.exe` / `*-arm64-setup.exe` | 安装版，按架构普通电脑选 x64 |
| Windows | `*-x64-portable.exe` / `*-arm64-portable.exe` | 免安装版，双击即用 |
| Android | `app-release.apk` | **通用正式签名包，推荐**，可覆盖升级 |
| Android | `app-arm64-v8a-release.apk` 等 | 按架构分包，功能一致 |
| macOS | `*-arm64.dmg` / `*-x64.dmg` | Apple Silicon / Intel，拖入「应用程序」 |

- **Windows**：exe 使用自签名证书签名（发布者 Vardven），首次运行若 SmartScreen 提示，点「更多信息 → 仍要运行」。
- **Android**：首次安装需允许「安装未知应用」；`app-release.apk` 与分架构包使用同一正式签名，可覆盖升级。
- **macOS**：未做苹果开发者签名，首次打开若提示无法验证开发者，在「访达 → 应用程序」中右键应用 → 打开；如仍被隔离，可执行 `xattr -dr com.apple.quarantine "/Applications/Clash YML 配置工具.app"`。

### 网页版

- **一键部署**：点 [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Vardven/node-yml-config-tool) 授权后按提示部署（Cloudflare 会把本仓库克隆到你的 GitHub 账号并自动创建 Worker），得到 `https://<Worker 名>.<子域>.workers.dev`，手机浏览器打开后可「添加到主屏幕」。
- **连接 GitHub 部署（Workers Builds）**：在 Cloudflare 控制台 **Workers & Pages → 创建 → 连接 GitHub** 选择本仓库，按下表填写后点「部署」：

  | 字段 | 填写值 |
  | --- | --- |
  | 项目名称 | `node-yml-config-tool`（必须与 `wrangler.jsonc` 的 `name` 一致，否则构建会报名称不匹配） |
  | 构建命令 | 留空（`www/` 是纯静态页面，无需构建） |
  | 部署命令 | `npx wrangler deploy`（或 `npm run deploy`） |
  | 预览命令 | `npx wrangler preview`（也可改为 `npx wrangler versions upload`） |

  > 依赖会由 Workers Builds 自动安装；本仓库的 Electron / Capacitor 依赖对网页版无用，若想跳过安装加快构建，可在 Worker 的 **Settings → Build → Build variables and secrets** 添加 `SKIP_DEPENDENCY_INSTALL=1`。
- **网页版工作台**（三端共用同一界面）：
  - **导入源**：**订阅链接**（导出为 `proxy-providers`，由 Clash 客户端拉取；每个订阅可填自定义名称，留空按域名自动命名，名称会作为 `proxy-providers` 键与预览中的订阅分组名，重名/保留名/特殊字符会提示并拒绝；卡片带「检测」按钮校验有效性与节点数，结果同步到节点管理「订阅节点」只读区）与**粘贴节点**（支持分享链接、Base64 订阅内容、Clash YAML 的 `proxies`，解析出的本地节点带 `粘贴源` 标记并落入节点管理；卡片内可直接选择/新建**目标分组**并一键「检测国家」，检测成功的节点名与分组即时更新），可折叠、删除、拖动排序；删除粘贴源会一并删除其本地节点，删除订阅源会同时清理检测缓存与从该订阅导入的本地节点。
  - **模板**：精简版（基础代理组 + 国内外分流，16 组 / 6 规则集）、标准版（常用代理组 + 常用规则，24 组 / 25 规则集）、完整版（全部分组 + 全部规则，30 组 / 36 规则集）；切换模板会按新模板重建内置默认规则（用户对内置规则的调整会被重置），目标有效的自定义规则保留，指向被裁掉服务组的规则自动丢弃。「我的模板」可把当前的自定义分组、规则与设置（DNS / TUN 等）保存为本机模板并一键应用或删除；模板只保存在当前设备，不包含节点与订阅，应用时会补回模板中记录的自定义分组。
  - **左侧预览**：核心统计（节点 / 代理组 / 规则集）、分类筛选标签、分组卡片（显示类型与默认项，点击展开成员，拖动卡片调整 `proxy-groups` 顺序）、节点列表（拖动调整 `proxies` 顺序）；可切换「YAML」实时查看并复制完整结果。
  - **下载配置**：下载 `clash-config.yaml` 导入 Clash Verge / mihomo。
  - **订阅拉取代理**：`GET /api/fetch-sub?url=…`（需带 `X-Requested-With: node-yml-config-tool`，仅同源页面）由 Worker 代拉订阅内容；纯静态托管（仅 `www/`）不可用该接口，订阅检测会回退浏览器直连（受 CORS 限制），建议使用 Cloudflare Workers 部署或桌面 / 安卓端。
  - **生成订阅链接**：优先调用 `POST /api/sub` 生成**短链接**（`/s/<随机ID>?k=<密钥>`，约 90 字符）：页面将 YAML 先 gzip 再 AES-GCM 加密，密文存入 Cloudflare Durable Object（90 天有效，到期自动清理），密钥只放在链接参数中；`GET /s/<id>?k=…` 在 `worker/index.mjs` 内解密并回传 YAML。短链接服务不可用（旧部署/纯静态托管/浏览器不支持）时自动回退为内嵌长链接 `/api/sub?c=…`（gzip + base64url 整个配置进 URL，服务器不保存数据，节点多时很长）。链接包含节点信息，请勿公开分享；节点变更后需重新生成。短链接依赖 Cloudflare Workers 部署（`wrangler.jsonc` 已配置 `main: worker/index.mjs`、Durable Object `SUB_DO` 绑定与 `new_sqlite_classes` 迁移，部署即自动创建，无需手动建资源）；若只把 `www/` 静态托管到 Pages/Vercel 等平台，请使用「下载配置」。
    - **订阅站点直连规则**：网页版首次加载会自动在当前规则里补一条 `DOMAIN,<当前站点域名>,DIRECT`（名称「订阅站点直连」、应用标签「订阅」，排在局域网规则之后、广告拦截等规则之前；规则页可见，可编辑或删除，每个站点只自动处理一次，删除后不再自动加回；桌面端与移动端本地加载不添加）。Bettbox 开启 VPN 时会把订阅拉取请求交给本机内核 `mixed-port` 转发，当前配置节点失效或规则拦截会导致导入/更新短链订阅报 `HandshakeException: Connection terminated during handshake`；这条规则让客户端更新订阅时直连本站点。短链弹窗同时提示：遇到 TLS / 握手错误时先关闭客户端代理 / VPN 再导入，或用浏览器打开链接下载配置后从本地导入。
  - 模板、导入源顺序、节点顺序、当前页面、路由子页与主题均保存在本机 `localStorage`；网页 / 桌面 / 安卓数据格式完全一致。
  - **节点弹窗**：节点管理页「添加节点」打开弹窗，可粘贴多条分享链接、解析单条链接自动填表；第二个标签页「订阅内容 / 解析订阅」：粘贴订阅链接只检测有效性与节点数量，可一键导入全部节点；粘贴 Base64、YAML 或节点链接则列出候选节点供勾选导入。
- **手动部署**：把 `www/` 目录发布到 Cloudflare Pages / Vercel / Netlify 等静态托管（页面可用，但 `/api/sub`、`/s/` 服务不可用，订阅链接会回退/失效）；完整功能请在 Cloudflare Workers 部署整个仓库。
- **本地运行**：

  ```bash
  npm install
  npm run serve     # 或直接打开 www/index.html
  ```

> 网页版数据保存在当前浏览器本地存储，换浏览器/设备不会同步，请定期在「导出配置」页导出 JSON 备份。

### 基本流程

1. **添加节点**：在「添加节点」页粘贴分享链接或手动填写，核对参数后选择分组添加。
2. **添加/解析订阅**：在「生成」页添加订阅链接；或在「节点」页的添加弹窗中粘贴订阅链接检测有效性后一键导入全部节点，也可以粘贴 Base64 / YAML / 节点链接解析后挑选导入。
3. **整理分组**：在「分组」页查看策略组成员，新建自定义分组并使用「移动节点」整理。
4. **调整规则**（可选）：在「分流规则」页追加或调整自定义规则。
5. **导出配置**：在「导出配置」页复制或下载 YAML，导入 Clash Verge / mihomo 使用。
6. **备份**：换设备前导出 JSON 备份。

---

## 隐私

- **默认完全为空**：不含任何预置节点、订阅或账号数据；首次打开时节点、订阅、自定义分组均为 0。
- 所有数据只保存在使用者本机（`localStorage` / 应用本地数据），不上传任何服务器。
- 软件内检查更新、拉取订阅时才访问对应 GitHub / 订阅地址；检测节点国家/地区时会访问 `dns.google`、`ipwho.is`（桌面端出口实测会经待测节点访问 `ip-api.com` / `ipwho.is`），节点凭据只交给本机内核临时使用，不上传任何第三方检测服务。

---

## 版本控制与发布流程

本项目自 **1.0.0** 起采用清晰的分支与发布规范：

### 版本号规范（SemVer）

版本号格式为 `MAJOR.MINOR.PATCH`：

- **MAJOR**：不兼容的重大变更（如数据格式或导出结构不兼容）；
- **MINOR**：向后兼容的新增功能；
- **PATCH**：向后兼容的问题修复与优化。

`1.0.0` 为整合基线：此前 `1.0.x` 的各次迭代（功能、审计修复、策略组默认值、更新下载目录、安装明细等）已全部并入 `1.0.0`，后续不再保留旧版本发布历史，按新版本号递增。版本号在 `package.json`、`www/js/app.js`（`APP_VERSION`）、`www/index.html` 三处同步，发布时以 `vX.Y.Z` 标签为准。

### 分支与 PR 审计

```text
main                 受保护的主线，始终保持可发布状态
└─ feature/<主题>    新功能
└─ fix/<主题>        缺陷修复
└─ release/<版本>    版本整合与文档更新
```

- **禁止直接向 `main` 推送**：所有改动（包括功能、修复、文档、依赖与配置）一律在独立分支完成。
- 分支完成后推送并创建 **Pull Request**，在 PR 中说明改动内容、影响范围与测试结果。
- **合并前必须完成代码审计**：至少核对逻辑正确性、边界情况、安全性（防泄漏/输入校验）、旧数据兼容性与测试覆盖，确认 `npm test` 全部通过。
- 审计通过后再合并到 `main`（建议 Squash Merge，保持主线提交清晰）；审计中发现问题的 PR 不予合并。

### 发布流程

1. 更新版本号（`package.json`、`www/js/app.js`、`www/index.html`）与 `CHANGELOG.md`；
2. 在分支提交、PR 描述中附测试结果，完成审计后合并到 `main`；
3. **询问确认后再发布**：确认发布后创建并推送 `vX.Y.Z` 标签；
4. GitHub Actions 自动构建 Windows（NSIS + Portable）、macOS（DMG）、Android（APK）并上传到对应 Release；
5. 发布说明（Release Notes）写清新增功能、修复项、升级注意事项与版本控制说明；
6. 常规改动的发布节奏与批量方式由维护者确认，避免逐条小改动频繁发版。

版本历史记录见 [CHANGELOG.md](CHANGELOG.md)；各版本发布说明见 [docs/release-notes-v1.1.2.md](docs/release-notes-v1.1.2.md)、[docs/release-notes-v1.1.1.md](docs/release-notes-v1.1.1.md)、[docs/release-notes-v1.1.0.md](docs/release-notes-v1.1.0.md)、[docs/release-notes-v1.0.0.md](docs/release-notes-v1.0.0.md)。

---

## 本地开发与构建

```bash
npm install
npm run serve       # 网页版本地调试
npm start           # Electron 桌面版调试
npm test            # 运行回归测试（tests/regression.test.js）
npm run build:win   # 本地打 Windows 安装包（需 Electron 构建环境）
```

- 运行环境：Node.js 20+；打包使用 `electron` 31 与 `electron-builder` 24（已锁定 `24.13.3` 以匹配 NSIS 补丁）。
- 回归测试覆盖 SNI、YAML 导入、名称校验、分享链接往返、存储保护、数据目录升级兼容、内网域名、DNS 方案、TUN 开关与局域网排除、策略组默认项、MATCH 死规则、订阅证书校验、更新包 SHA-256 校验、NSIS 逐文件明细、分流预览与拖动排序、Cloudflare 部署配置、模板裁剪、订阅 Worker 与订阅自定义名称、订阅链接检测与我的模板、订阅检测按钮与源↔节点同步、粘贴源分组与国家检测、订阅拉取修复与多格式订阅导入（Worker 代理 / UA 重试 / 导入为本地节点）、订阅导入按订阅名自动建同名分组并复用已有分组、预览地区/直连分组本地 SVG 国旗（不依赖 emoji 字体）、桌面端经本机 mihomo 内核的节点出口实测（Cloudflare/WARP 节点真实国家定位、无内核提示与六语翻译）、分流规则页名称/应用标签/规则/顺序展示与自定义规则插到局域网后、默认规则解除锁定可自由调整并在重载后保留、规则卡片应用标签固定列对齐与等宽胶囊、CDN 节点无法实测时地点记为 CF、统一界面结构（无重复模式、DOM 引用完整性、响应式/主题/安全区）、桌面端主进程（窗口记忆/单实例/菜单/导航安全）、移动端 PWA 清单/Capacitor 安全项/安全区触控/返回键弹窗、网页版自动补「订阅站点直连」规则（站点域名直连、已覆盖不重复、模板切换保留与导出顺序、删除后不再加回、短链导入提示六语翻译）、小猫应用图标设计（矢量 SVG 无内嵌位图、ICO 16/32/48 BMP + 256 PNG 与 `www/icon.png` 一致、maskable 满版 512 不透明 PNG、窗口图标与 Windows/macOS 打包图标配置）等 **70 项用例**，并对生成 YAML 执行 `mihomo -t` 校验（复用本机已有 GeoIP 数据；无内核时自动跳过）；订阅测试覆盖内嵌长链与短链（加密存储、错误密钥、过期、尺寸限制）。
- Windows 安装明细由 `build/installer-details.nsh`（`nsis.include`）提供；`npm install` 的 `postinstall` 会运行 `scripts/patch-nsis.js`，把 electron-builder 模板中的整目录 `CopyFiles /SILENT` 替换为逐文件复制函数 `YmlCopyExtractedTree`（幂等，仅作用于本机 `node_modules`，构建时生效）。

### 签名说明

- **Windows**：自签名证书（通过仓库 Secrets `WINDOWS_CSC_LINK` / `WINDOWS_CSC_KEY_PASSWORD` 注入）；fork 后无 Secrets 时产出未签名安装包，功能不受影响。
- **Android**：正式 keystore 通过 Secrets 注入；无 Secrets 时请只分发 debug 版，勿分发未签名 release 版。
- **macOS**：不做代码签名，DMG 未签名。

---

## 项目结构

```text
.
├── worker/
│   └── index.mjs               # Cloudflare Worker：/api/sub（长链/短链）、/s/<id> 解密订阅 YAML、SubStore Durable Object
├── www/                        # 网页应用本体（无构建步骤，多端共用）
│   ├── index.html
│   ├── assets/flags/           # 预览用地区/直连分组国旗 SVG（Qure 风格，随三端打包）
│   ├── css/style.css
│   ├── js/core.js              # 核心逻辑：解析 / 链接生成 / 订阅解析 / YAML 生成 / 校验
│   ├── js/app.js               # 界面与本地存储、更新检查
│   ├── js/i18n.js              # 7 种界面语言词典
│   ├── manifest.webmanifest
│   ├── icon.svg                # 应用图标（矢量：白猫剪影 + 左耳蝴蝶结 + Y 铃铛，蓝紫渐变底）
│   ├── icon-maskable.svg       # PWA maskable 矢量版（满版渐变背景）
│   ├── icon-maskable.png       # PWA maskable 512×512 不透明 PNG
│   └── icon.png                # 窗口图标 / PWA 图标（256×256，与 ICO 内 256 一致）
├── electron/
│   ├── main.js                 # Electron 主进程：原生拉取、出口实测 IPC、应用内更新下载/校验
│   ├── preload.js
│   ├── exit-probe.js           # 桌面端出口实测：调用本机 mihomo 内核经节点查询真实出口 IP/国家
│   └── update-verify.js        # 更新包 SHA-256 校验（digest 规范化与分块哈希）
├── plugins/
│   ├── capacitor-save-as/      # 安卓系统另存为对话框
│   └── capacitor-apptools/     # 安卓应用内更新（设备架构、安装器）
├── build/
│   ├── icon.ico                # Windows 应用图标（16/32/48 BMP + 256 PNG 多尺寸）
│   ├── icon.png                # macOS / Linux 打包图标（1024×1024）
│   └── installer-details.nsh   # Windows NSIS 安装/卸载明细与逐文件复制函数
├── scripts/
│   └── patch-nsis.js           # postinstall 补丁：把 NSIS 整目录复制替换为逐文件复制
├── tests/
│   └── regression.test.js      # 回归测试（76 项，含界面 / 桌面 / 移动端校验）
├── docs/
│   ├── release-notes-v1.0.0.md # 1.0.0 发布说明
│   ├── release-notes-v1.1.0.md # 1.1.0 发布说明
│   ├── release-notes-v1.1.1.md # 1.1.1 发布说明
│   ├── release-notes-v1.1.2.md # 1.1.2 发布说明
│   └── screenshots/            # 截图（演示数据）
├── .github/workflows/          # Windows / macOS / Android 云端构建发布
├── capacitor.config.json
├── package.json                # 依赖、脚本、electron-builder 配置
├── wrangler.jsonc              # Cloudflare Workers 部署配置（静态页面 + Worker + Durable Object 短链存储）
├── CHANGELOG.md
├── LICENSE
└── README.md
```

> 安卓 `android/` 目录不包含在源码中，由构建流程 `npx cap add android` 现场生成并已写入 `.gitignore`，属正常现象。

---

## 分组与规则来源

本工具导出配置的代理分组方式与分流规则来自 **[Bettbox](https://github.com/appshubcc/Bettbox) 托管模式**内置脚本，规则集来自 [appshubcc/bett-rules](https://github.com/appshubcc/bett-rules)，Bettbox 脚本源流为 [AIsouler/MyClash](https://github.com/AIsouler/MyClash)，分组图标为 Qure 风格 SVG 图标集（导出 YAML 引用其 CDN 地址；界面预览用的地区/直连分组国旗 SVG 已打包在 `www/assets/flags/`）。本工具仅将其静态化到导出的 YAML 与预览中，与 Bettbox 项目无隶属关系。DNS 方案同样基于该脚本思路，可在设置页切换/调整。

---

## 免责声明

- 本工具仅供**网络测试与学习研究**使用，禁止用于任何违反所在国家或地区法律法规的用途。
- 使用者下载本工具后，须在 **24 小时内删除**；继续使用即视为已充分了解并同意本声明全部内容。
- 本工具按「现状」提供，作者不对可用性、稳定性及适用性作任何明示或默示担保。
- 因使用或无法使用本工具造成的任何直接或间接损失，作者概不负责；使用者须自行承担全部风险与后果。
- 使用者应自行确保使用行为符合所在国家或地区法律法规，因违规产生的责任由使用者自行承担，与作者无关。

## 许可证

[CC BY-NC-SA 4.0](LICENSE)（署名-非商业性使用-相同方式共享）：可免费使用、查看与修改源码，但**不得用于商业用途**；使用或修改必须**注明原作者 Vardven 及本仓库地址**，修改后的版本须以**相同协议**公开发布。

作者：Vardven

## 社区

本项目在 [LINUX DO](https://linux.do) 社区推广，认同并感谢 LINUX DO 社区。
