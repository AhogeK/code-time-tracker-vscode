# ui — references

> 来源：P4 源码（`src/ui/**`、`src/webview/**`、`src/stats/view-snapshot.ts`、`src/common/duration.ts`）+ P8 可观测性（`src/common/{logger,diagnostics,redact}.ts`、`src/ui/{sync-status-model,observability-commands}.ts`）+ P10.3a 统计面板项目筛选（`src/webview/{protocol,render-model,render,main}.ts`、`src/ui/statistics-panel.ts`、`src/common/project-name.ts`）+ 测试文件
> 最后确认：2026-12-20 ｜ 适用范围：文件、常量、协议、命令与测试速查 ｜ 状态：**已核实**

## 文件映射

| 文件 | 职责 |
|---|---|
| `src/ui/status-bar.ts` | `StatusBarController`：`refresh`/`dispose`/generation/waiter、周期边界与 30 s timer、编辑器 debounce、`STATUS_REFRESH_INTERVAL_MS=30_000`、`MAX_TIMER_DELAY_MS=2_147_483_647`、`EDITOR_DEBOUNCE_MS=250` |
| `src/ui/status-bar-model.ts` | `STATUS_BAR_PERIOD_LABELS`、`buildStatusBarContent`、`buildUnavailableStatus`、`nextBoundaryEpochMs`、`settingsUpdateTarget`、loading/unavailable 固定文本 |
| `src/ui/commands.ts` | `CONTRIBUTED_COMMAND_IDS`（7 个）、`buildStatusBarMenuItems`、`resolveMenuAction`、`runStatusBarMenu`、`updateWindowSetting`、`openExtensionSettings`、`registerCommands` |
| `src/ui/data-transfer.ts` | 导出/导入命令流程、日期范围输入、单飞、固定错误与导入后刷新 |
| `src/ui/data-transfer-vscode.ts` | 保存/打开对话框、InputBox、Progress 与刷新适配 |
| `src/ui/current-project.ts` | `projectNameForDocument`、`resolveProjectNameForEditor`、`resolveCurrentProjectName` |
| `src/ui/stats-provider.ts` | `StatsProvider`/`createStatsProvider`：`initialize()` + `summary`/`viewSnapshot`，RPC 用 `toWallClockMs`，`generatedAtMs` 真实 epoch |
| `src/ui/statistics-html.ts` | `buildStatisticsHtml`、`escapeHtml`：严格 CSP/nonce 模板 |
| `src/ui/statistics-panel.ts` | `StatisticsPanelController`、`createVscodePanelSurface`、`STATISTICS_PANEL_VIEW_TYPE='codeTimeTracker.statistics'` |
| `src/ui/public-errors.ts` | `projectPublicFailure`、`publicMessageForCode`；`AppErrorCode` 固定文案表（≤160 字符） |
| `src/ui/observability-commands.ts` | `createObservabilityCommands`（`copyDiagnostics`/`showSyncStatus` 固定文案流程）、`buildSyncStatusInput`、`buildDiagnosticsSyncState` |
| `src/ui/sync-status-model.ts` | `describeSyncStatus`、`SyncStateKind`（disabled/unbound/ok/retrying/failed）、`SyncDeviceState`、固定 tooltip/status 文案 |
| `src/common/logger.ts` | `createLogger(channel,{buffer,now})`、`createLogBuffer`（默认 200 条、容量 1..1000）、`MAX_LOG_RECORD_CHARS=600`、`errorLogTag` |
| `src/common/diagnostics.ts` | `buildDiagnosticsReport`、`MAX_DIAGNOSTIC_LOG_LINES=100`、`MAX_DIAGNOSTICS_CHARS=16_000` |
| `src/common/redact.ts` | `redactSecrets` 全套遮蔽（key/Authorization/Bearer/email/家目录/URL/标签 ID/UUID，保留独立 `traceId=`） |
| `src/sync/error-classification.ts` | `isTerminalSyncError`（scheduler 复用并再导出；sync-status-model 共用） |
| `src/webview/main.ts` | `acquireVsCodeApi` 握手，`ready`/`refresh`/`filter` 发送与 loading/snapshot/error 应用（`renderSnapshot` 透传 `projectName`） |
| `src/webview/protocol.ts` | `WebviewRequestMessage`（含 `filter`）、`ExtensionToWebviewMessage`（snapshot 带 `projectName`）、`parseWebviewMessage`、`parseExtensionMessage`、`normalizeProjectFilter`（三态：字符串/null/undefined）、`MAX_ERROR_MESSAGE_LENGTH=300` |
| `src/webview/render.ts` | `ProjectFilterBar`（label/input/datalist/Apply/Clear/chip/校验提示，挂在持久 chrome）、`createApp`、`renderLoading`、`renderError`、`renderSnapshot`、八类视图 DOM/SVG 渲染（无 innerHTML） |
| `src/webview/render-model.ts` | 纯图表数据/标签/百分比/周小时与时段零填充辅助；`buildProjectFilterState`、`collectProjectOptions`（排除 `OTHER_AGGREGATE_LABEL`、上限 `MAX_DISTRIBUTION_ENTRIES-1`）、`buildEmptyStateCopy`（按筛选区分文案） |
| `src/webview/styles.css` | 主题变量、语义布局、折行与窄宽度规则（`@media (max-width: 420px)` 筛选栏换行、`.filter-actions` 保持同排）、reduced-motion |
| `src/stats/view-snapshot.ts` | `MAX_DISTRIBUTION_ENTRIES=12`、`OTHER_AGGREGATE_LABEL`（导出，聚合标签唯一来源）、`MAX_STREAK_DAYS`、`toViewSnapshot`、`parseSummaryStats`、`parseStatsSnapshot` |
| `src/common/duration.ts` | `formatClockDuration`、`formatCompactDuration`、`formatPercent`、`escapeMarkdownInline` |
| `src/common/project-name.ts` | `MAX_PROJECT_NAME_LENGTH=255`：webview 筛选输入/协议校验与 storage 项目名边界的唯一来源 |

## 命令与设置

- 命令（顺序与 `package.json` `contributes.commands` / `CONTRIBUTED_COMMAND_IDS` 一致）：
  `code-time-tracker-vscode.showLog`、`.showStatistics`、`.refreshStatistics`、`.openSettings`、
  `.statusBarMenu`、`.exportData`、`.importData`、`code-time-tracker-vscode.bindApiKey`（Bind API Key）、
  `.testConnection`、`.unbindApiKey`、`.syncNow`、`.showSyncStatus`、`.copyDiagnostics`。
- 设置键：`statusBarPeriod`（`total|today|thisWeek|thisMonth|thisYear`，默认 `today`）、
  `statusBarCurrentProjectOnly`（boolean，默认 `false`）；`updateWindowSetting` 仅允许这两个键，
  workspace 已有覆盖才写 Workspace，否则 Global。
- 菜单静态项 id（顺序）：`period:<period>`、`toggle:currentProjectOnly`、`separator`、`action:refresh`、
  `action:showStatistics`、`action:exportData`、`action:importData`、`action:syncNow`、
  `action:showSyncStatus`、`action:openSettings`、`action:showLog`、`action:copyDiagnostics`。

## 协议与常量

- Webview → 扩展：`{type:'ready'}` | `{type:'refresh'}`（精确键 `['type']`）|
  `{type:'filter', projectName: string | null}`（精确键 `['type','projectName']`；空输入发送 `null`；
  `normalizeProjectFilter` 裁剪后 1..255 字符、无控制字符，否则为无效）。
- 扩展 → Webview：`{type:'loading'}` |
  `{type:'snapshot', snapshot: StatsSnapshot, generatedAtMs: number, projectName: string | null}`（缺
  `projectName` 视为无效消息）| `{type:'error', code: AppErrorCode | 'UNKNOWN', message: string}`。
- CSP：`default-src 'none'; base-uri 'none'; form-action 'none'; style-src ${cspSource}; script-src 'nonce-${nonce}';`
- 快照：`toViewSnapshot` 只裁剪 `languages`/`projects` 至 12 项（`Other` 聚合剩余秒数）；严格 parser 拒绝
  未知/原型键、非 plain object、非法数字/数组长度/日期/名称；`MIN_WALL_CLOCK_MS`=0 时允许 1969 年日期。
- 边界：状态栏周期边界用真实 epoch；统计 RPC `nowMs` 用 `toWallClockMs(new Date())`；`generatedAtMs`
  用真实 `Date.now()`。

## 测试文件

| 文件 | 覆盖 |
|---|---|
| `src/test/duration.test.ts` | 时长/百分比/`escapeMarkdownInline` 转义与 80 code point 截断 |
| `src/test/status-bar-model.test.ts` | 标签/tooltip/零值/no-project/public failure、周期边界与 DST 子进程、settings target |
| `src/test/status-bar.test.ts` | 初始 loading→值、菜单触发/设置重订阅、editor debounce、单飞/rerun、generation stale、applied failure waiter、unavailable/恢复/日志节流、长边界分块、dispose |
| `src/test/commands.test.ts` | 命令表与 package.json 对齐、静态菜单/未知选择、settings 白名单/target、打开设置查询、命令注册与参数忽略 |
| `src/test/current-project.test.ts` | 非 file/untitled 拒绝、workspace/目录项目名、无 editor |
| `src/test/stats-provider.test.ts` | initialize 先行、墙钟 nowMs、真实 epoch generatedAt、初始化失败传播 |
| `src/test/statistics-html.test.ts` | CSP 精确指令、nonce 唯一、无远程/inline/unsafe、属性转义 |
| `src/test/statistics-panel.test.ts` | 单例/reveal/handshake、generation/stale、单飞队列、错误公开文案、dispose/用户关闭重开、随机 nonce；项目筛选经 provider 传递（未筛选传 `undefined`）、`ready`/`refresh` 保留筛选、关闭重置、在途切换只发布最新筛选的快照 |
| `src/test/protocol.test.ts` | webview/extension 消息精确键、原型键、错误长度/控制字符、快照解析拒绝；`filter` 请求与 `snapshot.projectName` 必需、`normalizeProjectFilter` 三态与 255/256 边界、非 plain object 拒绝 |
| `src/test/view-snapshot.test.ts` | 分布裁剪/Other 合并/总和守恒、严格 parser、最小墙钟边界往返、≤48 KiB |
| `src/test/extension.test.ts` | 注册命令、隔离 DB、`refreshStatisticsSurfaces` 双 surface/disabled 路径 |
| `src/test/render-model.test.ts` | 图表建模/零填充/标签/百分比；筛选标签文案、建议列表排除 `Other` 聚合并按当前未筛选分布替换、按筛选区分的空状态文案 |
| `src/test/logger.test.ts` | 日志脱敏、缓冲环形/容量/600 截断、注入时钟、`errorLogTag` |
| `src/test/redact.test.ts` | key/headers/email/家目录/查询/JSON/URL/标签 ID/UUID（保留 `traceId=`） |
| `src/test/diagnostics.test.ts` | 诊断格式、允许列表、派生文案、时间戳校验、脱敏与 16k 上限、哨兵排除 |
| `src/test/sync-status-model.test.ts` | 五态派生、deviceState、lastSyncAt/error 校验、固定文案 |
| `src/test/observability-commands.test.ts` | Copy Diagnostics/Show Sync Status 流程 + 状态/诊断纯映射 helpers |
| `src/test/status-bar-model.test.ts` / `status-bar.test.ts` | `syncLine` 净化/追加、`getSyncStatus` 并行与抛错降级 |
| `src/test/commands.test.ts` / `extension.test.ts` | 命令/菜单顺序、宿主注册、无 DB 时 Copy Diagnostics 剪贴板断言 |

## 设计/验收（本地不提交）

- `.omp/design/p4-ui/decisions.md`（D1–D8）
- `.omp/acceptance/p4-ui/acceptance.md` + `shots/`
