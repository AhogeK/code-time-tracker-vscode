# stats — principles

> 来源：P3 实现 + 两轮三路独立评审 + 对照 `../ctt-server/.../StatsCalculator.java`、`LanguageVocabulary.java`
> 最后确认：2026-12-18 ｜ 适用范围：本地统计不变量与口径 ｜ 状态：**已核实**

## S1. 时间语义是 naive 本地墙钟毫秒

- 存储值是 `YYYY-MM-DDTHH:mm[:ss[.fraction]]` 本地时间文本；统计层一律转为
  `Date.UTC(本地 components)` 的墙钟 ms：无时区换算、无 DST（每个本地日恰为 `DAY_MS`）。
- 语法只有一个来源 `src/common/local-date-time.ts`（1–9 位小数、前三位的 ms、日历合法性校验）；
  `storage/time.ts` 与 `stats/time-range.ts` 都委托它，接受同一批行。
- `nowMs` 由调用方注入（宿主侧用 `toWallClockMs(new Date())`，禁止在纯模块内 `Date.now()`）；
  RPC 与 `computeStatsSnapshot` 只接受 `1970-01-01T00:00:00 .. 9999-12-31T23:59:59` 墙钟范围，
  越界拒绝（`CONFIG_INVALID` / `RangeError`）。
- 周期边界：日 = 本地 00:00 起半天；周 = ISO 周一 00:00；月/年 = 日历边界（闰年）；区间一律半开 `[start, end)`。

## S2. 唯一并集实现与切片规则

- 只有 `src/stats/intervals.ts` 的 `mergeIntervals` / `calculateMergedDurationMs`；重叠先并集，
  相邻区间按插件严格条件（`next.start < currentEnd`）**保持分离**。
  `weekHour` 是例外：切片逐小时截断，先合并相邻区间（对齐服务端 `mergeOverlapping`），避免相邻
  亚秒会话各自截为 0。
- clip 语义：`max(start, range.start)` / `min(end, range.end)`；退化（`end <= start`）忽略。
- 所有 SQL 读取排除 `is_deleted = 1`；owner 过滤只在仓储（复用 `ownerPredicate`：bound = 本人或 NULL，
  unbound = 全量），纯统计层不实现 owner 逻辑。导出不受 owner 过滤。

## S3. 8 类视图口径（服务端为裁决者，本地近似）

| 视图 | 语义 | 关键点 |
|---|---|---|
| summary | merge | `today/thisWeek/thisMonth/thisYear/total` 各自截断一次；`dailyAverage = floor(total / daysSinceFirst)`，min 1 |
| yearlyActivity | merge | 末尾 366 个本地日期零填充；区间裁剪到 `max(nowMs, todayStart+1)`（午夜仍保留今天 0 点）；`activeDays` = 日点秒 > 0；`streaks` 用**全部会话**（与服务端一致，不按年窗截断） |
| recentActivity | merge | 末尾 30 个本地日期零填充；区间裁剪到 `max(nowMs, todayStart+1)`；`totalSeconds` 为日点和 |
| streaks | merge | 任一日内有正毫秒重叠即活跃；`current` 自今天/昨天回溯；`max` 为最长连续 |
| weekHour | merge + average | 相邻合并后的并集按窗口裁剪；每格 = 整小时切片分别截整秒累加；`average = floor(格秒数 / 窗口内该星期出现次数)`；默认窗 = 数据自身最早/最晚日期（无 366 上限），显式窗同样不设上限；显式窗无事实仍返回 weekdayCounts；格秒数 > 0 即输出（平均为 0 也保留） |
| hourly | accumulate + average | 逐会话（不 merge）按小时切片截整秒累加；`activeDays` = 当日整秒和 > 0 的本地日期数；`average = floor(hourSeconds / activeDays)` |
| languages | accumulate | 逐会话时长加到 `normalizeDisplayLanguage` 桶；最大余数分配，使桶和 = 单次截断 total；按秒数降序（稳定） |
| projects | accumulate | 逐会话时长加到原始 `project_name` 桶；同样 apportion 与排序 |
| timeOfDay | merge | 先并集，在 00/06/12/18 切片：Night/Morning/Daytime/Evening；整日以一步批量累加；apportion 后降序 |

- 截断点：merge 视图每周期/每桶截断一次；daily 按天截断；hourly/weekHour 按小时切片截断；
  分布类用 apportion 保证桶和等于一次截断总值。
- 并行窗口在 accumulate 视图（language/project/hourly）可能大于 total —— 服务端口径如此，不"修正"。
- `timeOfDay` 按服务端 merge-first（插件当前未 merge，记录为已知 tie-breaker 差）。

## S4. 输入硬化

- 坏行永不抛出：解析失败、退化、跨度 > 7 天（`MAX_SESSION_SPAN_MS`）、年份在
  `[1970, year(nowMs)+1]` 之外的行静默跳过（不记日志）。
- 日序列/年度活动最多 `MAX_DAILY_RANGE_DAYS = 366` 个日期点；weekHour 用整周算术（每满 7 天块向
  168 个单元格各加 3600 s，尾部 ≤169 个切片），timeOfDay 整日批处理，合并后的长区间不产生无界数组。

## S5. 语言展示归一（只影响本地统计/展示）

- 服务端词表 v2 镜像：Java `Character.isWhitespace` 精确剥离空白（NBSP/U+2007 不剥）→
  `nonLanguages` → canonical/aliases → 未知原样保留；`lookup(raw)` 返回 `{name, kind}`，
  `danglingAliases` 暴露悬空别名（加载时跳过）。
- VS Code 展示映射仅对 `kind === 'unknown'` 生效：`plaintext → Text`、`notebook/scminput → Other`，
  独立模块 `vscode-language-display.ts`，词表镜像不引用它。
- 未知自定义语言不强行归 `Other`，原样显示。写入 DB / 同步永远保留 `document.languageId` 原值。
- 服务端词表补齐前，本地展示桶不等于服务端权威；缺口记录于
  `.omp/requirements/language-vocabulary-vscode/requirement.md`（不提交）。

## S6. 快照 RPC 在 worker 内计算

- 宿主只调用 `computeStatsSnapshot(owner, nowMs)`，worker 内执行
  `listSessionFactsForStats`（紧凑 5 列投影、无 SQL `ORDER BY`、按 `(startMs, endMs, projectName,
  language, sessionUuid)` 纯层确定性排序）并计算全部视图；宿主不克隆全量行、不跑重计算。
- 校验：未知键/原型键拒绝，`owner` 走 `parseOwnerScope`，`nowMs` 必须为支持范围内的整数；
  worker 错误经脱敏/有界序列化，不泄漏内部细节。
- P4 消费接口：`computeStatsSummary(owner, nowMs, projectName?)` 只为状态栏返回 summary（不序列化分布）；
  `computeStatsViewSnapshot` 返回 `toViewSnapshot(...)` 有界视图（languages/projects 裁剪到 12 项并合并
  `Other`，总和守恒）；`projectName` 经 1..255 非控制字符校验并参数绑定为 SQL `AND project_name = ?`。
  raw `computeStatsSnapshot` 契约保持不变。
- 严格响应校验：`parseSummaryStats`/`parseStatsSnapshot` 逐层重建 fresh DTO，拒绝原型键/未知键/额外键/
  非安全整数/错长度；日期校验接受合法 4 位公历年（1..9999，含 `MIN_WALL_CLOCK_MS` 产生的 1969 年
  溢出日期），使最小 `nowMs` 的 yearly 视图可往返。
