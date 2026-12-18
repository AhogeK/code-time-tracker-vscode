# stats — scenarios

> 来源：P3 实现与两轮评审修复（`src/stats/**`、`src/storage/**`、`src/test/statistics.test.ts` 等）
> 最后确认：2026-12-18 ｜ 适用范围：统计结果与预期不一致时的诊断 ｜ 状态：**已核实**

触发 → 判断 → 动作。

## 数值与服务端/插件对不上

| 触发 | 判断 | 动作 |
|---|---|---|
| 本地某桶秒数与服务端有 ±1 s 差 | 每个视图截断点不同（merge 一次、按天、按小时、apportion）；并行窗口在 accumulate 视图会大于 total | 对照 S3 表；确认不是把 accumulate 当 merge |
| `timeOfDay` 与插件不一致 | 服务端为 merge-first，插件不 merge；本仓库按服务端 tie-breaker | 预期；跨端对账以服务端为准 |
| 语言桶 `plaintext` 显示 `Text` 而服务端词表无此别名 | 展示映射只作用于 unknown；服务端 v2 未收录 `plaintext`/`notebook`/`scminput` | 等待/推进服务端词表 v3；本地不写回 DB；见需求报告 |
| 自定义语言显示为原样或 `Other` 混淆 | 未知非空白自定义语言应原样；只有 `notebook`/`scminput` 映射到 `Other` | 检查 `lookup().kind` 是否 `unknown` 与展示映射表 |
| `dailyAverage` 为 0 或异常大 | 分母是自最早会话日到今天的日历天数（min 1）；NaN 不会来自合法 `nowMs`（越界会直接拒绝） | 确认 `nowMs` 来自 `toWallClockMs` 且行年份在支持范围 |

## 日期/周/边界

| 触发 | 判断 | 动作 |
|---|---|---|
| `yearlyActivity.daily` 与 `streaks` 不一致 | daily/activeDays 按窗口裁剪到 `nowMs`；`streaks` 用**全部会话**（服务端一致） | 设计如此；分别验证两个数据源 |
| 今天 00:00 时 daily 最后一点为 0 但仍有 366 点 | `endMs = max(nowMs, todayStart+1)` 保留今天 0 点，区间裁剪在午夜 | 预期；稍后今天的会话不计入快照 |
| 今天晚些的会话没进 recent/yearly | 日区间按 `nowMs` 精确裁剪（防时钟偏斜/未来行） | 预期；数据行本身保留 |
| 周一/周日归周错位 | ISO 周一：`startOfLocalWeek` 用 `(getUTCDay()+6)%7` | 用 `time-range.test.ts` 的周一/跨年用例核对 |
| schema 里年份 0100/9999 时间戳 | 解析合法，但超出 `[1970, year(nowMs)+1]` 的行被跳过 | 预期输入硬化；只有测试直接调用解析器才接受 |
| 相邻亚秒会话 weekHour 丢了整秒 | 普通 `mergeIntervals` 保持相邻分离；weekHour 必须走 `mergeAdjacentIntervals`，否则两段 600 ms 各自截 0 | 已修复并有测试；不要改回直接 `mergeIntervals` |

## 性能与 RPC

| 触发 | 判断 | 动作 |
|---|---|---|
| 统计调用卡顿/宿主卡死 | 计算必须在 storage worker；宿主只发 RPC | 确认走了 `StorageClient.computeStatsSnapshot` 而不是在 UI 线程 import `statistics` |
| 100k 行快照耗时基线 | 当前基线：bound owner 66,667 可见行，RPC median ~297 ms / p95 ~327 ms（`.omp/acceptance/p3-stats/performance.md`） | 显著偏离先看 `EXPLAIN QUERY PLAN` 是否仍用 `idx_sessions_min_time` 且无临时 B-tree |
| RPC 返回 `CONFIG_INVALID` | 参数未知键/类型错、`owner` 非法、`nowMs` 越出 1970..9999 | 检查调用方是否误用 `Date.now()` 而非 `toWallClockMs` |
| 查询计划出现 `SCAN coding_sessions` | 可能索引/谓词变了；共享 schema 只读不可加索引 | 回源 schema；不要改 DB，先修复查询结构 |
| 看到他人账号的行 | `listSessionFactsForStats` 只用 `ownerPredicate`；bound 应见本人+NULL，unbound 见全部（设计） | 核对调用传入的 owner scope；不要加第二套过滤逻辑 |
