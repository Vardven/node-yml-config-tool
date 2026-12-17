# Changelog

本文件记录 **node-yml-config-tool** 的版本变更，格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/)，版本号遵循[语义化版本（SemVer）](https://semver.org/lang/zh-CN/)。

> **版本整合说明**：自 `1.0.0` 起，此前 `1.0.x` 的逐项迭代版本统一整合为 `1.0.0` 正式基线，旧版本号与历史发布不再单独维护；后续所有变更均通过分支 + Pull Request 审计后合并，并只在发布时打新标签。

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
