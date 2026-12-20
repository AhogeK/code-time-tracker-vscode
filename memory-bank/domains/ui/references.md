# ui — references

> 来源：P4 源码（`src/ui/**`、`src/webview/**`、`src/stats/view-snapshot.ts`、`src/common/duration.ts`）+ P8 可观测性（`src/common/{logger,diagnostics,redact}.ts`、`src/ui/{sync-status-model,observability-commands}.ts`）+ P10.3a 统计面板项目筛选（`src/webview/{protocol,render-model,render,main}.ts`、`src/ui/statistics-panel.ts`、`src/common/project-name.ts`）+ P10.4 设置面板（`src/ui/{settings-panel,settings-html,settings-actions,webview-surface}.ts`、`src/webview/{settings-protocol,settings-render-model,settings,settings.css}`、`src/sync/{api,http}.ts`）+ 测试文件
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
| `src/ui/statistics-panel.ts` | `StatisticsPanelController`；surface 适配已抽到 `webview-surface.ts` |
| `src/ui/webview-surface.ts` | 泛型 `PanelSurface<TMessage>` 与 VS Code 适配（统计/设置共用） |
| `src/ui/settings-panel.ts` | `SettingsPanelController`：单飞动作 + `busy`、`formRevision`、`performSave`/`performTestConnection`/`performBind`/`performUnbind`/`performSyncNow`、`SETTINGS_PANEL_VIEW_TYPE='codeTimeTracker.settings'` |
| `src/ui/settings-html.ts` | `buildSettingsHtml`：与统计同款严格 CSP/nonce 模板（`#app`/`#status`/`#settings-root`） |
| `src/ui/settings-actions.ts` | 草稿校验、保存目标选择、`SETTINGS_LABELS` 与固定文案、`SettingsActionUnavailableError` |
| `src/sync/api.ts` / `src/sync/http.ts` | `probePublicConfig` + `SyncHttpClient.getPublic`（无 Authorization 的 `GET /api/v1/config/public`，同源/代理/超时/重定向/重试/信封规则） |
| `src/webview/settings-protocol.ts` | 设置面板双向严格协议、`parseSettingsWebviewMessage`/`parseSettingsExtensionMessage`、`formRevision`、`pendingCount: number\|null`、state 方向不做输入文本长度/控制字符限制 |
| `src/webview/settings-render-model.ts` | `SETTINGS_LABELS`、`formatApiKeyStatus`、`buildDevicePill`、`buildSyncStatusRow`、`shouldPopulateForm`、`reconcilePersistedSyncEnabled`、`TransientStatusTimer`（5 s） |
| `src/webview/settings.ts` | 设置面板 DOM（无 innerHTML；busy 仅禁用单飞按钮 + Reset；复选框随持久化 reconcile） |
| `src/webview/settings.css` | 设置面板样式（`color-scheme` 跟随 `vscode-*`、API key 状态 pill、420px 堆叠、reduced-motion） |
| `src/ui/public-errors.ts` | `projectPublicFailure`、`publicMessageForCode`；`AppErrorCode` 固定文案表（≤160 字符） |
| `src/ui/observability-commands.ts` | `createObservabilityCommands`（`copyDiagnostics`/`showSyncStatus` 固定文案流程）、`buildSyncStatusInput`、`buildDiagnosticsSyncState` |
| `src/ui/sync-status-model.ts` | `describeSyncStatus`、`SyncStateKind`（disabled/unbound/ok/retrying/failed）、`SyncDeviceState`、固定 tooltip/status 文案 |
| `src/common/logger.ts` | `createLogger(channel,{buffer,now})`、`createLogBuffer`（默认 200 条、容量 1..1000）、`MAX_LOG_RECORD_CHARS=600`、`errorLogTag` |
| `src/common/diagnostics.ts` | `buildDiagnosticsReport`、`MAX_DIAGNOSTIC_LOG_LINES=100`、`MAX_DIAGNOSTICS_CHARS=16_000` |
| `src/common/redact.ts` | `redactSecrets` 全套遮蔽（key/Authorization/Bearer/email/家目录/URL/标签 ID/UUID，保留独立 `traceId=`） |
| `src/sync/error-classification.ts` | `isTerminalSyncError`（scheduler 复用并再导出；sync-status-model 共用） |
| `src/webview/main.ts` | `acquireVsCodeApi` 握手，`ready`/`refresh`/`filter` 发送与 loading/snapshot/error 应用（`renderSnapshot` 透传 `projectName`） |
| `src/webview/protocol.ts` | `WebviewRequestMessage`（含 `filter`）、`ExtensionToWebviewMessage`（snapshot 带 `projectName`）、`parseWebviewMessage`、`parseExtensionMessage`、`normalizeProjectFilter`（三态：字符串/null/undefined）、`MAX_ERROR_MESSAGE_LENGTH=300` |
| `src/webview/render.ts` | `ProjectFilterBar`、`createApp`、`renderLoading`、`renderError`、`renderSnapshot`、摘要/分布 DOM/SVG；图表只输出 `.chart-host[data-chart]` 宿主；`appendVisuallyHiddenTable` 与 `appendWeekHourAccessibilityLayer` 生成无障碍文本替代 |
| `src/webview/chart-model.ts` | 纯图表逻辑：`parseColor`/`mixColor`/`withAlpha`/`buildHeatScale`/`heatColorFor`（连续色阶）、`buildWeekHourGeometry`/`buildYearGeometry`（方形几何与标签步长）、`expandWeekHourCells`（168 格零填充）、`buildWeekCells`/`buildYearCells`/`buildRecentBarPoints`/`buildHourlyBarPoints`（tooltip 文本，`escapeHtml` 来自 `ui/statistics-html`） |
| `src/webview/charts.ts` | ECharts 按需注册、`readChartTheme`（解析 `--vscode-*`）、`renderCharts`、`disposeCharts`、ResizeObserver 重建、tooltip 表面、reduced-motion、custom series 渲染（年/周热力图）与柱图 option |
| `src/webview/render-model.ts` | 纯辅助：`buildYearCalendar`、`buildYearlySummaryText`、`buildTimeOfDayBars`（`percent` 精确整日占比 + 自适应 `percentLabel`）、`buildDistributionBars`（最长行缩放、0.1% 尾部折叠为 `Others` 且保留 `folded` 明细）、`buildProjectFilterState`/`collectProjectOptions`、`buildEmptyStateCopy`、`WEEKDAY_LABELS`/`MONTH_LABELS` |
| `src/webview/styles.css` | 主题变量、语义布局与响应式；两列 `.distributions-grid` + `@container` 单行/双行排名行（实心渐变条，无刻度）、滚动 mask 淡出、`.distribution-footer`、`.time-strip`/`.time-legend` 堆叠胶囊、`.visually-hidden`、reduced-motion |
| `src/stats/view-snapshot.ts` | `MAX_STREAK_DAYS`、`toViewSnapshot`（完整保留无上限分布）、`parseSummaryStats`、`parseStatsSnapshot` |
| `src/common/duration.ts` | `formatClockDuration`、`formatCompactDuration`、`formatPercent`（精度自适应、尾零裁剪、正值不出现 `0.0%`）、`escapeMarkdownInline` |
| `src/common/project-name.ts` | `MAX_PROJECT_NAME_LENGTH=255`：webview 筛选输入/协议校验与 storage 项目名边界的唯一来源 |

## 命令与设置

- 命令（顺序与 `package.json` `contributes.commands` / `CONTRIBUTED_COMMAND_IDS` 一致）：
  `code-time-tracker-vscode.showLog`、`.showStatistics`、`.refreshStatistics`、`.openSettings`、
  `.statusBarMenu`、`.exportData`、`.importData`、`code-time-tracker-vscode.bindApiKey`（Bind API Key）、
  `.testConnection`、`.unbindApiKey`、`.syncNow`、`.showSyncStatus`、`.copyDiagnostics`。
- 设置键：`statusBarPeriod`（`total|today|thisWeek|thisMonth|thisYear`，默认 `today`）、
  `statusBarCurrentProjectOnly`（boolean，默认 `false`）、`idleThresholdSeconds`（10–3600，默认 60）；
  `updateWindowSetting` 仅允许这三个 window 键，workspace 已有覆盖才写 Workspace，否则 Global。
  同步 scope 键（`sync.enabled`、`sync.serverUrl` 默认 `https://ctt.ahogek.com/ctt-server`、
  `sync.intervalMinutes` 0–1440）由设置面板校验后写 Global；`API_KEYS_PAGE_URL` 固定为
  `https://ctt.ahogek.com/settings/api-keys`。
- 设置面板消息：webview→扩展 `ready`/`refresh`/`saveSettings`/`testConnection`/`bindApiKey`/
  `unbindApiKey`/`syncNow`/`openApiKeysPage`/`openNativeSettings`；扩展→webview `state`（settings/sync/
  pendingCount/limits/formRevision）、`result`（action/ok/message）、`busy`（action/active）。单飞动作
  为 save/testConnection/bind/unbind/syncNow；`openApiKeysPage`/`openNativeSettings` 不受 busy 限制。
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
- 快照：`toViewSnapshot` 完整保留无上限的 `languages`/`projects`（不截断、不合成 `Other`）；严格 parser
  拒绝未知/原型键、非 plain object、非法数字/固定视图数组长度/日期/名称；`MIN_WALL_CLOCK_MS`=0 时
  允许 1969 年日期。分布列表用 `.distributions-grid .bar-list` 有界高度内部滚动（可见滚动条）。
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
| `src/test/view-snapshot.test.ts` | 无上限分布完整保留（不合成 Other）、严格 parser、最小墙钟边界往返、600 项分布往返 |
| `src/test/extension.test.ts` | 注册命令、隔离 DB、`refreshStatisticsSurfaces` 双 surface/disabled 路径 |
| `src/test/settings-panel.test.ts` | 设置面板单飞/busy/result 顺序、`formRevision`（ready/save/Reset 递增；bind/unbind 不递增）、校验先于持久化、probe 原因映射、dispose/迟到丢弃、stale state 丢弃 |
| `src/test/settings-protocol.test.ts` | 双向精确键/原型键/控制字符/整数边界；state 方向长 URL 可解析、输入方向拒绝；result/busy 形状 |
| `src/test/settings-render-model.test.ts` | 标签文案、key 前缀/设备 pill、同步状态行、transient timer、`shouldPopulateForm`、`reconcilePersistedSyncEnabled` |
| `src/test/settings-actions.test.ts` | 草稿校验（URL/间隔/空闲阈值/周期）、保存 patch 与目标 |
| `src/test/settings-html.test.ts` | 设置页 CSP 精确指令、nonce、无远程/inline/unsafe、转义 |
| `src/test/render-model.test.ts` | 时段四段零填充与精确占比、分布条最长行缩放与 0.1% 尾部折叠（`Others` 保留全部 folded 明细）、筛选标签文案、全部项目建议（不设上限）、按筛选区分的空状态文案 |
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
