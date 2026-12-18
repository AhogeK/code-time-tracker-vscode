# stats — references

> 来源：P3 源码（`src/stats/**`、`src/language/**`、`src/storage/**`、`src/common/local-date-time.ts`）+ 测试文件
> 最后确认：2026-12-18 ｜ 适用范围：文件、方法、常量与测试速查 ｜ 状态：**已核实**

## 文件映射

| 文件 | 职责 |
|---|---|
| `src/common/local-date-time.ts` | `parseLocalDateTimeParts`：共享语法（1–9 位小数截到 ms、日历校验） |
| `src/stats/time-range.ts` | `parseLocalDateTime`、`toWallClockMs`、`formatWallClock`、`localDateKey`、`startOfLocalDay/Week/Month/Year`、`periodRange`、`MIN_WALL_CLOCK_MS`/`MAX_WALL_CLOCK_MS`/`isSupportedWallClockMs` |
| `src/stats/intervals.ts` | `mergeIntervals`、`calculateMergedDurationMs`、`clipIntervals`、`splitByLocalDay`、`splitByHour`、`DaySegment`/`HourSegment` |
| `src/stats/models.ts` | `StatsRow`、`SessionFact`、`SummaryStats`、`DailyPoint`、`YearlyActivityStats`、`RecentActivityStats`、`StreakStats`、`WeekHourStats`、`HourlyStats`、`DistributionEntry`、`StatsSnapshot` |
| `src/stats/statistics.ts` | `parseSessionFacts`、`computeSummary`、`computeDailyActivity`、`computeStreaks`、`computeYearlyActivity`、`computeRecentActivity`、`computeWeekHourDistribution`、`computeHourlyDistribution`、`computeLanguageDistribution`、`computeProjectDistribution`、`computeTimeOfDayDistribution`、`computeStatsSnapshot` |
| `src/stats/view-snapshot.ts` | `MAX_DISTRIBUTION_ENTRIES=12`、`toViewSnapshot`、`parseSummaryStats`、`parseStatsSnapshot`（严格 fail-closed） |
| `src/stats/vscode-language-display.ts` | `VSCODE_LANGUAGE_DISPLAY_MAP`、`normalizeDisplayLanguage`（仅 unknown 生效） |
| `src/language/language-vocabulary.ts` | `LanguageVocabularyNormalizer`：`lookup`/`normalize`/`danglingAliases`/`loadVocabulary` |
| `src/storage/repositories.ts` | `buildSessionFactsForStatsStatement(owner, projectName?)`、`listSessionFactsForStats(db, owner, projectName?)` |
| `src/storage/params.ts` | `parseComputeStatsSnapshotParams`（`{owner, nowMs}`）、`parseComputeStatsViewParams`（`{owner, nowMs, projectName?}`，projectName 1..255 非控制字符） |
| `src/storage/client.ts` | `computeStatsSnapshot(owner, nowMs): StatsSnapshot`；P4：`computeStatsSummary(...): SummaryStats`、`computeStatsViewSnapshot(...): StatsSnapshot`（响应经严格 parser 校验） |

## 常量

| 名称 | 值 | 含义 |
|---|---|---|
| `DAY_MS` / `HOUR_MS` | 86_400_000 / 3_600_000 | wall-clock ms 的日/小时（无 DST） |
| `MIN_SUPPORTED_YEAR` | 1970 | 行起始年下限（`parseSessionFacts`） |
| `MAX_SESSION_SPAN_MS` | 7 天 | 单行跨度上限，超出视为损坏跳过 |
| `MAX_DAILY_RANGE_DAYS` | 366 | 日序列零填充上限 |
| `YEARLY_ACTIVITY_DAYS` | 366 | 年度活动日点数（含今天） |
| `MIN_WALL_CLOCK_MS` / `MAX_WALL_CLOCK_MS` | 1970-01-01T00:00:00 / 9999-12-31T23:59:59 | 入口 `nowMs` 支持范围 |
| `TIME_OF_DAY_BUCKETS` | Night 0–5 / Morning 6–11 / Daytime 12–17 / Evening 18–23 | 时段分桶 |
| `VSCODE_LANGUAGE_DISPLAY_MAP` | `plaintext→Text`、`notebook→Other`、`scminput→Other` | 隔离展示映射 |
| 词表计数 | canonical 842 / aliases 489 / nonLanguages 76（v2，sha256 `be7de602…a8ea04`） | `src/test/vocabulary.test.ts` 钉住 |

## RPC 契约

- 方法：`computeStatsSnapshot`（P3 raw，参数 `{ owner, nowMs }`，返回完整 `StatsSnapshot`）；
  P4 新增 `computeStatsSummary`（返回 `SummaryStats` 6 字段）与 `computeStatsViewSnapshot`
  （返回 `toViewSnapshot(StatsSnapshot)` 有界视图），二者参数 `{ owner, nowMs, projectName? }`。
- 校验：仅允许上述键；`owner` 走 `parseOwnerScope`；`nowMs` 整数且在
  `MIN_WALL_CLOCK_MS..MAX_WALL_CLOCK_MS`；`projectName` 可选，字符串 1..255、trim 后非空、无 C0/DEL
  控制字符，精确相等匹配。
- worker 内：`listSessionFactsForStats(requireDatabase(), owner, projectName)` →
  `computeStatsSnapshot(rows, nowMs)`（summary 复用 `computeSummary`；view 经 `toViewSnapshot`）。

## 参考实现（只读）

- `../ctt-server/src/main/java/com/ahogek/cttserver/stats/service/StatsCalculator.java`（merge/accumulate/average、apportion、weekHour、heatmap、streaks）
- `../ctt-server/src/main/java/com/ahogek/cttserver/language/LanguageVocabulary.java`（词表加载与 normalize）
- `../code-time-tracker/.../database/StatsRepository.kt`（插件参考，非权威）

## 测试文件

| 文件 | 覆盖 |
|---|---|
| `src/test/time-range.test.ts` | 解析（小数/月/非法）、墙钟转换、边界（日/ISO 周一/月/年/闰年/12 月跨年）、周期、`isSupportedWallClockMs` |
| `src/test/intervals.test.ts` | 并集/相邻分离、clip、按天/小时切片、退化 |
| `src/test/statistics.test.ts` | 8 类视图黄金用例、截断/apportion、精确区间裁剪、366 天/400 天 streak、13 天整周算术、相邻亚秒合并、nowMs 越界 |
| `src/test/language-vocabulary.test.ts` | 空白剥离、大小写、非语言、悬空别名、未知原样 |
| `src/test/vscode-language-display.test.ts` | 展示映射隔离（仅 unknown） |
| `src/test/vscode-language-matrix.ts` | 78 个 VS Code 1.151.0 内置 ID 固定审计矩阵（63 hit / 12 non-language / 3 unmapped） |
| `src/test/stats-performance.test.ts` | 100k 合成行、EXPLAIN（`buildSessionFactsForStatsStatement`）、snapshot RPC 断言与 5 s 上限 |
| `src/test/repositories.test.ts` | `listSessionFactsForStats` owner 矩阵（顺序无关）+ deleted 排除 |
| `src/test/storage-rpc.test.ts` | `computeStatsSnapshot` 与 filtered `computeStatsSummary`/`computeStatsViewSnapshot` RPC 往返、owner 隔离、非法/越界/projectName 参数拒绝 |
| `src/test/view-snapshot.test.ts` | 分布裁剪/Other 合并/总和守恒、严格 parser 拒绝矩阵、`MIN_WALL_CLOCK_MS` 1969 日期往返、最大基数 <48 KiB |
