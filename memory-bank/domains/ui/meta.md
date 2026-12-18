# ui — meta

> 来源：P4 实现（`src/ui/**`、`src/webview/**`、`src/common/duration.ts`、`src/stats/view-snapshot.ts`）+ P8 可观测性（`src/common/{logger,diagnostics,redact}.ts`、`src/ui/{sync-status-model,observability-commands}.ts`）+ 设计 `.omp/design/{p4-ui,p8-observability}/decisions.md` + 逻辑/标准/安全独立评审
> 最后确认：2026-12-19 ｜ 适用范围：状态栏、命令/菜单、统计 Webview、提示文本、同步状态、日志脱敏与诊断信息 ｜ 状态：**已核实**

## Boundary

本领域覆盖 **VS Code 宿主 UI 与 Webview**：状态栏统计与周期刷新、命令与状态栏快捷菜单、统计面板、
Webview CSP/nonce 与类型化协议、视图快照的有界传输/校验、公开错误投影和 Markdown tooltip 转义。

**In scope**：`src/ui/**`（status-bar/commands/current-project/statistics-panel/statistics-html/
stats-provider/public-errors/sync-status-model/observability-commands）、`src/webview/**`、
`src/stats/view-snapshot.ts`、`src/common/duration.ts` 的展示格式化与 `escapeMarkdownInline`、
`src/common/{logger,diagnostics,redact}.ts`（日志缓冲/脱敏/诊断报告）。

**Out of scope**：
- 统计聚合口径与语言展示归一 → [`stats`](../stats/meta.md)
- 活动采集与会话写入 → [`tracking`](../tracking/meta.md)
- 共享 SQLite/worker RPC 仓储 → [`local-storage`](../local-storage/meta.md)
- 服务端/同步 UI 扩展 → [`server-api`](../server-api/meta.md) / [`sync-client`](../sync-client/meta.md)

## Owned paths

| 路径 | 角色 |
|---|---|
| `src/ui/status-bar.ts` | 状态栏控制器：单飞合并、generation 丢弃 stale 结果、边界/周期定时器、设置/编辑器订阅、dispose |
| `src/ui/status-bar-model.ts` | 周期标签、tooltip 构造、下一真实 epoch 边界、设置写入目标 |
| `src/ui/commands.ts` | 命令 ID/注册、静态菜单、settings 更新白名单、打开设置查询 |
| `src/ui/current-project.ts` | 活动编辑器 → 项目名解析（仅 `file` 且非 untitled） |
| `src/ui/stats-provider.ts` | 状态栏/面板共享 gateway：每次读先 `initialize()` 再 RPC；墙钟 vs 真实 epoch |
| `src/ui/statistics-html.ts` | CSP/nonce/本地资源 HTML 模板 |
| `src/ui/statistics-panel.ts` | 单例 WebviewPanel 控制器、消息握手、单飞/排队、清理 |
| `src/ui/public-errors.ts` | `AppError` → 固定公开文案，永不转发原始 message/path/token |
| `src/webview/*` | 浏览器侧 IIFE：协议解析、render-model、DOM 渲染、主题/响应式 CSS |
| `src/stats/view-snapshot.ts` | 视图快照裁剪（分布 ≤12）、严格 fail-closed 校验器 |
| `src/common/duration.ts` | `00:00:00` / compact 时长、百分比、`escapeMarkdownInline` |
| `src/common/logger.ts` | `createLogger(channel,{buffer,now})`、`createLogBuffer`（默认 200 条/600 字符）、`errorLogTag` |
| `src/common/redact.ts` | `redactSecrets`：key/Authorization/Bearer/email/家目录/URL/标签 ID/UUID（保留 `traceId=`） |
| `src/common/diagnostics.ts` | `buildDiagnosticsReport`：允许列表字段 + 派生公开文案 + 100 行日志尾部 + 16k 上限 |
| `src/ui/sync-status-model.ts` | `describeSyncStatus`：disabled/unbound/ok/retrying/failed、deviceState、固定文案 |
| `src/ui/observability-commands.ts` | `copyDiagnostics`/`showSyncStatus` 流程 + `buildSyncStatusInput`/`buildDiagnosticsSyncState` |

## 元语

| 术语 | 含义 |
|---|---|
| wall-clock ms vs real epoch | RPC `nowMs` 是 naive 本地墙钟 ms（`toWallClockMs(new Date())`）；周期边界/定时器和面板 `generatedAtMs` 用真实 epoch（`Date.now()`），每处约定见 [`principles.md`](./principles.md) |
| view snapshot | 面板传输用的有界快照：原 P3 快照不变，语言/项目分布裁剪到 12 项并聚合 `Other`，总和守恒 |
| public failure | 由 `AppErrorCode` 映射的固定英文文案（≤160 字符），供 tooltip/webview/对话框使用 |
| generation | `StatusBarController` 的单调版本号；触发刷新即递增，旧在飞结果不得写 UI 或记录健康日志 |

## 相关

- 不变量：[`principles.md`](./principles.md)
- 故障排查：[`scenarios.md`](./scenarios.md)
- 实现与真实验收做法：[`practices.md`](./practices.md)
- 文件/常量/协议速查：[`references.md`](./references.md)
