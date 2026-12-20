# stats — meta

> 来源：P3 实现（`src/stats/**`、`src/language/language-vocabulary.ts`、`src/common/local-date-time.ts`）+ 设计 `.omp/design/p3-stats/decisions.md` + 逻辑/标准/安全三路独立评审两轮
> 最后确认：2026-12-18 ｜ 适用范围：本地统计的时间语义、视图口径、语言展示归一与快照 RPC ｜ 状态：**已核实**

## Boundary

本领域覆盖 **本地统计聚合**：从共享 `coding_sessions` 读取紧凑事实并在 storage worker 内计算 8 类视图，
以及展示期语言归一（服务端词表镜像 + 隔离的 VS Code 展示映射）。

**In scope**：`src/stats/**`（`time-range`、`intervals`、`models`、`statistics`、`vscode-language-display`）、
`src/language/language-vocabulary.ts`、`src/common/local-date-time.ts`、`listSessionFactsForStats` /
`buildSessionFactsForStatsStatement` 与 `computeStatsSnapshot` RPC。

**Out of scope**：
- 共享库 schema 与仓储写路径 → [`local-storage`](../local-storage/meta.md)
- 服务端接口与统计源口径 → [`server-api`](../server-api/meta.md)
- 活动采集 → [`tracking`](../tracking/meta.md)；状态栏/Webview/命令 → [`ui`](../ui/meta.md)

## Owned paths

| 路径 | 角色 |
|---|---|
| `src/stats/time-range.ts` | naive 本地墙钟 ms、周期边界（ISO 周一）、`toWallClockMs`、解析、`isSupportedWallClockMs` |
| `src/stats/intervals.ts` | 唯一 `mergeIntervals`/`calculateMergedDurationMs`、clip、按天/小时切片（相邻区间保持分离，严格 `<`） |
| `src/stats/models.ts` | `StatsRow`/`SessionFact` 与 8 类视图类型、`StatsSnapshot` |
| `src/stats/statistics.ts` | 输入硬化、8 类视图、`computeStatsSnapshot` |
| `src/stats/view-snapshot.ts` | UI 传输快照 `toViewSnapshot`（完整保留无上限的语言/项目分布）+ 严格 `parseSummaryStats`/`parseStatsSnapshot`（固定视图数组边界、四位日历年份 1..9999） |
| `src/stats/vscode-language-display.ts` | 仅展示的 VS Code 语言映射（`plaintext→Text`、`notebook/scminput→Other`） |
| `src/language/language-vocabulary.ts` | 服务端词表 v2 镜像：`normalize`/`lookup`/`danglingAliases` |
| `src/common/local-date-time.ts` | 存储与统计共用的本地日期时间语法解析 |
| `src/storage/repositories.ts` | `listSessionFactsForStats` / `buildSessionFactsForStatsStatement`（可选精确 `projectName` 参数绑定过滤） |
| `src/storage/{client,params,protocol,worker}.ts` | `computeStatsSnapshot(owner, nowMs)` 与消费接口 `computeStatsSummary`/`computeStatsViewSnapshot`（含可选 `projectName`） |

## 元语

| 术语 | 含义 |
|---|---|
| wall-clock ms | 用 `Date.UTC(本地年月日时分秒)` 表示的 naive 本地时间毫秒；无时区、无 DST，边界在任何机器一致 |
| merge 视图 | 先并集再统计：summary、daily、streaks、weekHour、timeOfDay |
| accumulate 视图 | 按会话原始时长累加：language、project、hourly（不 merge） |
| 展示归一 | 读取期把原始 `languageId` 映射到 canonical 桶；仅本地展示/统计，写入与同步始终保留原样值 |
| 本地近似 vs 服务端权威 | 本地统计独立计算供离线展示；跨端对账以 ctt-server 为裁决者 |

## 相关

- 视图口径与边界：[`principles.md`](./principles.md)
- 故障排查：[`scenarios.md`](./scenarios.md)
- 实现与测试做法：[`practices.md`](./practices.md)
- 文件/接口/常量：[`references.md`](./references.md)
