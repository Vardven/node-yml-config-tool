# node-yml-config-tool v1.0.1 发布说明（待发布）

> 拟发布日期：2026-12-17 · 目标基线：v1.0.0（本次为修复版本，不改变数据存储格式）

本版本修复 v1.0.0「已知问题」中剩余的代码与配置缺陷：规则有效性、订阅证书校验、桌面端更新包完整性校验、经典 DNS 方案防泄漏。

---

## 修复内容

### 1. 分流规则：`MATCH` 之后不再存在/导出死规则

- 移除内置默认规则末尾排在 `MATCH` 之后、永不生效的 `NETWORK,UDP,REJECT`：默认规则由 40 条调整为 **39 条**，最后一条为 `MATCH,默认代理`。
- 旧数据升级时自动清理带内置标记的该条死规则；用户自己添加的规则（包括同名规则）原样保留。
- 新增自定义规则时自动插入到第一个 `MATCH` 之前；如果把规则手动移到 `MATCH` 之后，规则页会显示警告提示（7 种界面语言均已翻译）。
- 导出 YAML 时自动截断到第一个 `MATCH`（含）为止，不再把永远不会匹配的规则写进配置。

### 2. 订阅 `proxy-providers` 不再强制关闭证书校验

- 订阅的 `override` 段不再写入 `skip-cert-verify: true`，仅保留 `udp: true`。
- 订阅节点默认按客户端/节点的证书校验设置（默认校验）；单个节点自身设置的 `skipCertVerify` 仍按需导出，不影响手动添加节点的既有行为。

### 3. 桌面端软件内更新：强制 SHA-256 校验

- 新增 `electron/update-verify.js`：`normalizeDigest()` 只接受 `sha256:<64 位十六进制>`；`verifyFileDigest()` 分块计算文件 SHA-256 并比对。
- 页面把 GitHub Release 附件的 `asset.digest` 传给主进程；`download-update` 在 digest 缺失/格式非法时直接拒绝；下载先写入 `.part`，校验通过后才重命名为正式安装包并启动安装。
- 已存在的同名同大小安装包在复用前也会重新校验哈希；校验失败/缺失时不会启动安装程序，页面自动回退打开 Releases 下载页。
- `update.log` 记录期望/实际哈希与校验结果；`preload.js` 与 `www/js/app.js` 同步传递 digest。

### 4. 经典 DNS 方案防泄漏加固

- **`listen`**：由 `0.0.0.0:53` 改为 `127.0.0.1:53`，不再对局域网暴露 DNS 服务。
- **引导与主解析**：`default-nameserver` 与 `nameserver` 全部改为 IP 型 DoH（`https://223.5.5.5/dns-query#DIRECT`、`https://1.12.12.12/dns-query#DIRECT`），不再出现明文 UDP 引导；`223.5.5.5`/`1.12.12.12` 的 TLS/DoH 端点已在本机联网验证可用。
- **国外兜底**：`fallback` 仅保留加密 DNS（Cloudflare DoH、Google DoT，均经 `#默认代理` 查询），移除了明文 `8.8.8.8`、`8.8.4.4` 与直连的 `tls://1.0.0.1:853` / `tls://dns.google:853`。
- **节点与直连域名解析**：新增 `proxy-server-nameserver`、`direct-nameserver`（均为国内 IP 型 DoH 直连）与 `direct-nameserver-follow-policy: true`，避免节点域名与直连域名解析走国外 DNS 或产生回环。
- **隐私例外**：`nameserver-policy` 补齐 `"*": system`、`rule-set:private: system` 与用户填写的内网域名；`fake-ip-filter` 与 Bettbox 方案共用完整列表（含 LAN/私有域名、服务域名与用户内网域名）。
- 两种 DNS 方案均输出 `cn`、`fakeip_filter`、`connectcheck` 规则集供引用，保证经典方案配置可直接通过 `mihomo -t` 校验。

### 5. Windows 安装界面：逐文件实时明细

- 新增 `scripts/patch-nsis.js`（npm `postinstall` 自动执行，幂等；`electron-builder` 在 `package.json` 中锁定 `24.13.3`），把 electron-builder NSIS 模板中「7z 解压到临时目录后整目录 `CopyFiles /SILENT`」替换为 `YmlCopyExtractedTree` 逐文件复制。
- 安装阶段每个文件复制完成即向明细框输出 `[写入新版] 相对路径 [大小]`，不再等全部释放完成后集中输出；旧版文件删除清单在同一阶段列出，复制完成后输出数量/体积汇总。
- 复制失败保留 NSIS 错误标志，沿用模板的重试/回退机制；旧数据迁移与安装路径逻辑不变。
- 实机验证：本地构建安装包后静默安装到临时目录（75 个文件、259.7MB，与 `win-unpacked` 文件逐一比对 74 项一致）、再次运行覆盖升级、静默卸载后无残留快捷方式/注册表项/安装目录。

### 6. 新增「分流预览」页：全部分流组实时预览 + 拖动排序

- 实时展示导出配置中的全部 32 个策略组（默认代理、手动选择、自定义分组、订阅分组、14 个服务组、AdBlock、直连、11 个地区组、其他节点）及其成员/可选成员/默认项；节点增删改、分组移动、订阅变化、地区组类型切换后即时刷新。
- 拖动分组卡片左侧 ⋮⋮ 手柄调整 `proxy-groups` 顺序，保存到 `settings.groupOrder`，导出 YAML 顺序同步变化；分组改名保持原位置，无效/过期顺序项自动忽略。
- 拖动节点前 ⋮⋮ 手柄调整组内节点顺序：只重排这些成员在 `state.nodes` 中占用的槽位，写入导出 `proxies` 顺序，联动影响所有按节点筛选的分组（地区组/自定义组/其他节点/手动选择）及 `url-test`/`fallback` 的节点顺序；其他节点位置不变。
- 服务组定义抽为共享常量 `SERVICE_GROUP_DEFS`，导出与预览使用同一份数据，避免后续漂移；7 种界面语言补齐新增文案。

### 7. Cloudflare 网页版部署修复

- `wrangler.jsonc`：Worker `name` 由 `clash-yml-config-tool` 改为 `node-yml-config-tool`，与仓库名及 Cloudflare 连接 GitHub 时默认的项目名称一致（Workers Builds 要求 Dashboard 中的 Worker 名称与 Wrangler 配置 `name` 相同，否则构建失败）。
- `package.json`：新增 `wrangler` devDependency（固定 `npx wrangler deploy` 使用的版本）与 `deploy` 脚本。
- `README.md`：修正「Deploy to Cloudflare」按钮链接为正确的一键部署地址（带 `?url=` 仓库参数）；补充「连接 GitHub 部署（Workers Builds）」各项字段填写表，以及无需构建、可选 `SKIP_DEPENDENCY_INSTALL=1` 的说明。

### 8. 网页版快捷模式：配置生成器与可视化预览

- **单页布局**：网页版默认进入「快捷模式」（桌面/安卓原生默认仍为高级模式，顶部可随时切换）。左侧为可视化预览 + 下载配置 / 生成订阅链接；右侧为节点源卡片 + 模板选择 + 「生成配置」。
- **节点源**：订阅链接（同步为 `subscriptions` / `proxy-providers`；每条可自定义「订阅名称」，留空按域名自动命名，名称用于 `proxy-providers` 键与订阅分组名，重名/保留名/YAML 特殊字符提示「名称无效」且不覆盖上一个有效名称；修改链接时自动命名的名称跟随新域名）与粘贴节点（分享链接、Base64 订阅内容、Clash YAML 的 `proxies`）；支持折叠、删除、拖动排序，输入后自动解析并显示「N 节点」与「N 个节点已解析」；粘贴含 `proxy-providers` 的配置时提示浏览器无法自动拉取、请直接粘贴节点内容。
- **三档模板**（`Core.applyTemplate` / `Core.templateStats`）：精简版（16 组 / 6 规则集）、标准版（24 组 / 25 规则集）、完整版（30 组 / 36 规则集）；切换模板重建对应默认规则，保留目标仍有效的自定义规则、丢弃指向被裁服务组的规则，并清空分组顺序；另提供「模板广场」弹窗，可查看内置模板并把当前规则/设置保存为本机自定义模板后应用。
- **可视化预览**：核心统计（节点 / 代理组 / 规则集）、分组卡片（类型与默认项、展开成员、拖动调整 `proxy-groups` 顺序）、节点列表（拖动调整 `proxies` 顺序，保存到 `quickNodeOrder`）、YAML 实时切换。
- **订阅链接（短链接优先）**：页面把 YAML gzip 后 AES-GCM 加密，`POST /api/sub` 将密文存入 Durable Object `SUB_DO` 并返回随机 ID，生成短链接 `/s/<id>?k=<密钥>`（约 90 字符，90 天有效、到期闹钟清理，密钥只在链接参数中、服务器不保存明文）；`GET/HEAD /s/<id>` 在 Worker 内解密回传 YAML；保留旧内嵌长链接 `GET /api/sub?c=…`，短链服务不可用时前端自动回退内嵌长链接并提示。`wrangler.jsonc` 增加 `durable_objects` 绑定与 `new_sqlite_classes` 迁移，`run_worker_first` 覆盖 `/api/*` 与 `/s/*`。链接包含节点信息请勿公开分享，节点变更后需重新生成；纯静态托管（仅 `www/`）不可用该功能。
- 7 种界面语言补齐快捷模式、模板、模板广场与订阅链接文案；快捷模式相关状态自动迁移（旧数据无 `quickSources` 时由现有订阅生成）。

---

## 升级与兼容性

- 旧数据自动迁移：无需手动清理；本地存储键名、节点/订阅/分组/备份格式不变。
- **行为变化**：
  - 之前把自定义规则放在 `MATCH` 之后的用户，导出时会自动忽略这些规则（页面有明确警告，可手动上移到 `MATCH` 之前恢复生效）；
  - 订阅节点不再被强制跳过证书校验；若某订阅节点使用自签证书导致连接失败，请单独调整该节点/订阅配置，而不是全局强制跳过校验；
  - 软件内更新需要 GitHub Release 附件带 `digest` 字段（当前 GitHub API 已返回 `sha256:…`）；若缺失则回退浏览器下载安装包；
  - 经典 DNS 方案生成的配置结构变化较大，如使用自定义防火墙/脚本依赖旧字段（`listen: 0.0.0.0:53` 等）需留意。

## 回归测试

`npm test`：**43 项全部通过**（含 `mihomo -t` 综合校验 5 项）：
- 新增 10.1–10.4：SHA-256 校验模块、digest 传递与强制校验链路、MATCH 死规则（默认 39 条/生成截断/计数/旧数据清理）、订阅不再强制 `skip-cert-verify`；
- 新增 11.1：NSIS 逐文件实时明细（模板补丁脚本、复制函数、版本锁定与 postinstall 配置）；
- 新增 12.1–12.3：分流预览全部分组实时成员/选项、分组顺序拖动并同步导出 `proxy-groups`、节点顺序拖动并同步导出 `proxies` 且不影响其他节点；
- 新增 13.1：Cloudflare 部署配置（wrangler `name` 与项目名一致、`wrangler` 依赖与 `deploy` 脚本、Worker 入口、README 一键部署链接带仓库 URL）；
- 新增 14.1–14.4：三档模板规则/服务组/统计、`applyTemplate` 保留与丢弃规则、订阅 Worker（内嵌长链 + 加密短链存储、错误密钥、过期、超限、非法输入）、订阅自定义名称与重名/保留名校验；
- 新增 综合.4：精简版 / 标准版模板生成的配置通过 `mihomo -t` 校验；
- 重写 6.3：经典 DNS 防泄漏结构与无明文服务器检查；
- 综合.3（关闭 TUN + 关闭 hosts + 经典方案 + 内网域名）通过 `mihomo -t` 校验。

## 版本控制

- 本修复通过独立分支 `fix/remaining-audit-issues` 提交，经 Pull Request 代码审计后合并至 `main`；`v1.0.1` 标签仅在确认发布后创建并自动触发三端构建。
- 版本号遵循 SemVer，本版本为 `PATCH` 级修复（不改变对外数据格式与主要交互，除上述明确列出的行为修正）。

[1.0.1]: https://github.com/Vardven/node-yml-config-tool/releases/tag/v1.0.1
