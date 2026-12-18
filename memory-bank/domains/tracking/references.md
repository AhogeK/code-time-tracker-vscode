# tracking — references

> 来源：P2 源码（`src/tracking/**`、`src/extension.ts`）+ 测试文件
> 最后确认：2026-12-18 ｜ 适用范围：文件、接口、事件与测试速查 ｜ 状态：**已核实**

## 文件映射

| 文件 | 职责 |
|---|---|
| `src/tracking/tracker.ts` | `SessionTracker`：`recordActivity` / `tickIdle` / `handleWindowBlur` / `flush`；`isDegenerateInterval`；`pendingWriteCount` / `droppedPendingWriteCount` |
| `src/tracking/controller.ts` | `TrackingController`：`start` / `tickIdle` / `flush` / `dispose` / `hasActiveSession`；`TrackingScheduler`；`TrackingStorage` |
| `src/tracking/activity.ts` | `isMeaningfulChange`、`classifyDocument`（`trackable`/`untitled`/`non-local`/`closed`/`read-only`） |
| `src/tracking/project.ts` | `resolveProject`、`sanitizeProjectName` |
| `src/common/platform.ts` | `mapPlatform`（`darwin→macOS`、`win32→Windows`、`linux→Linux`，其余原样） |
| `src/extension.ts` | `resolveDatabasePathForMode`、`isSeparateFromSharedDatabase`、`isTrackingActive`、`selectedDatabasePath`、`activate`/`deactivate` |

## 事件 → 活动映射

| VS Code 事件 | 触发活动的条件 |
|---|---|
| `workspace.onDidChangeTextDocument` | 至少一条 `text.length > 0 \|\| rangeLength > 0`，且通过全部门控 |
| `workspace.onDidSaveTextDocument` | 文档 == 活动编辑器文档且通过全部门控 |
| `window.onDidChangeActiveTextEditor` | 新编辑器存在且通过全部门控 |
| `window.onDidChangeTextEditorSelection` | 编辑器文档 == 活动编辑器文档且通过全部门控 |
| `window.onDidChangeWindowState` | `focused === false` → 收口（不计活动） |

门控：`isWindowFocused()`（默认真实 `window.state.focused`）、活动编辑器文档同一性、
`scheme === 'file'`、`!isUntitled`、`!isClosed`、`isWritable(fsPath)`。

## 设置与常量

| 名称 | 值 | 说明 |
|---|---|---|
| `codeTimeTracker.tracking.idleThresholdSeconds` | 默认 60（10–3600） | 每次使用实时读取 `getSettings()` |
| `CHECK_INTERVAL_MS` | 5_000 | 空闲 tick 周期（extension.ts） |
| `CHECKPOINT_INTERVAL_MS` | 30_000 | checkpoint 周期 |
| `DEACTIVATE_BUDGET_MS` | 4_000 | 初始化/收口/dispose 各自预算 |
| `MAX_PENDING_WRITES` | 64 | 待写队列上限（丢最旧并计数） |
| `WRITABLE_CACHE_TTL_MS` / `_MAX_ENTRIES` | 2_000 / 256 | 可写性探测缓存（`ENOENT` 不缓存） |
| 数据路径环境变量 | Test: `CTT_TEST_DATABASE_PATH`；Development: `CTT_DATABASE_PATH`；Production 均忽略 | 见 `resolveDatabasePathForMode` |

## 错误码

| 码 | 语义（追踪路径） |
|---|---|
| `SESSION_CONFLICT` | 永久：行属于他账号/墓碑/异安装 id、写入读回失败 → 丢弃会话 |
| `CONFIG_INVALID` / `IMPORT_INVALID` | 永久：输入/区间非法 |
| `DATABASE_LOCKED` | 瞬时：锁重试耗尽 → 重试下一个 tick，本轮重试提前结束 |
| `DATABASE_ERROR` | 瞬时（worker 失败/通用 DB 错误）→ 重试；若来自存储层永久冲突则已改为 `SESSION_CONFLICT` |
| `UNKNOWN` | 瞬时：未知 worker 异常 |

## 测试文件

| 文件 | 覆盖 |
|---|---|
| `src/test/tracker.test.ts` | 状态机：空闲/切换/失焦/flush/退化/checkpoint/失败分类/队列上限/阈值实时更新 |
| `src/test/controller.test.ts` | 真实宿主：编辑/untitled/只读/语言切换/项目切换/空闲 tick/checkpoint+最终同 UUID/dispose 幂等 |
| `src/test/activity.test.ts` / `project.test.ts` / `platform.test.ts` | 纯辅助 |
| `src/test/extension.test.ts` | 模式感知数据库路径、规范化/符号链接守卫、测试模式未启动追踪 |
