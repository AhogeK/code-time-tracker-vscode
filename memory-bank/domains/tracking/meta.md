# tracking — meta

> 来源：P2 实现（`src/tracking/**`、`src/common/platform.ts`）+ 本地设计记录（`.omp/design/p2-tracking/decisions.md`，不提交）+ 独立评审两轮
> 最后确认：2026-12-18 ｜ 适用范围：VS Code 活动采集、空闲检测、会话切分与持久化生命周期 ｜ 状态：**已核实**

## Boundary

本领域覆盖 **VS Code 窗口内的活动采集到 `coding_sessions` 行**：事件源与过滤、状态机
（空闲/切换/失焦/flush）、checkpoint 原语与会话身份、生命周期与测试隔离。

**In scope**：`src/tracking/**`（`tracker.ts` 纯状态机、`controller.ts` 宿主适配、
`activity.ts`/`project.ts` 纯辅助）、`src/common/platform.ts`、`src/extension.ts` 装配与生命周期、
`saveSessionCheckpoint` 的调用契约。

**Out of scope**：
- 共享 SQLite 原语/事务/owner 守卫 → [`local-storage`](../local-storage/meta.md)
- 本地统计聚合 → P3；同步推送/拉取 → [`sync-client`](../sync-client/meta.md)
- 服务端契约 → [`server-api`](../server-api/meta.md)

## Owned paths

| 路径 | 角色 |
|---|---|
| `src/tracking/tracker.ts` | 纯状态机，无 `vscode` import；时间戳由参数传入 |
| `src/tracking/controller.ts` | VS Code 宿主适配：事件监听、门控、队列、调度器、路径无关日志 |
| `src/tracking/activity.ts` / `project.ts` | 文档可追踪分类、有意义变更、项目归属与项目名清洗 |
| `src/extension.ts` | `onStartupFinished` 激活、模式感知的数据库路径解析、背景初始化、有界 deactivate |
| `src/common/platform.ts` | `darwin→macOS` / `win32→Windows` / `linux→Linux` |

## 元语

| 语 | 含义 | 易混 |
|---|---|---|
| **activity（活动）** | 聚焦窗口内、活动编辑器文档上的有内容编辑/保存/选区变化/活动编辑器切换 | 后台文档改动、自动保存、外部重载**不是**活动 |
| **idle threshold** | 设置 `codeTimeTracker.tracking.idleThresholdSeconds`，默认 60 s，每次使用实时读取 | 检查周期 5 s（常量）与 checkpoint 间隔 30 s（常量） |
| **单条收口规则** | 任何收口路径的 `end = min(now, lastActivity + threshold)`；空闲 tick 恰为 `lastActivity + threshold` | 失焦/flush/deactivate 都复用它，不额外给宽限 |
| **degenerate session** | 秒精度下 `startTime` 与 `endTime` 落在同一秒 | 存储层同样拒绝（`end > start` 按秒比较） |
| **checkpoint** | 活动会话周期（30 s）落盘，同一 `sessionUuid` 更新同一行 | 与"最终写入"同一 UUID，不是第二条会话 |
| **permanent / transient failure** | 永久（`SESSION_CONFLICT`/`CONFIG_INVALID` 等）丢弃该会话；瞬时（`DATABASE_LOCKED`/`DATABASE_ERROR`/`UNKNOWN`）重试 | 规则与 `local-storage` 的写路径守卫配套 |

## Where to start

| 要做什么 | 从哪看 |
|---|---|
| 修改活动定义/门控/事件源 | `principles.md` T1–T3、`controller.ts` |
| 修改空闲/切分/收口/checkpoint 行为 | `principles.md` T4–T6、`tracker.ts` |
| 排查"没记录/多记录/重复行" | `scenarios.md` |
| 宿主测试与注入点 | `practices.md`、`references.md` |
| 设计与评审证据（不提交） | `.omp/design/p2-tracking/decisions.md`、`.omp/acceptance/p2-tracking/acceptance.md` |
