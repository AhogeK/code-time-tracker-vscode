# stats — practices

> 来源：P3 实现与宿主测试（`src/test/{time-range,intervals,statistics,language-vocabulary,vscode-language-display,stats-performance}.test.ts`）
> 最后确认：2026-12-18 ｜ 适用范围：实现/调试本地统计层时的具体做法 ｜ 状态：**已核实**

## 代码结构

- 纯模块（禁止 `vscode` import）：`src/stats/*`、`src/language/language-vocabulary.ts`、
  `src/common/local-date-time.ts`。宿主值转换在边界做：`toWallClockMs(new Date())`。
- 新视图：在 `models.ts` 加类型 → `statistics.ts` 实现（先用 `parseSessionFacts` 的输出）→
  决定 merge/accumulate 口径（回源 `StatsCalculator`）→ 选择截断点/是否 apportion →
  加入 `computeStatsSnapshot` → golden fixture 测试。
- 复杂视图保持有界：weekHour 用整周算术（满 7 天块各格 +3600 s），timeOfDay 整日批加；
  不要对长合并区间直接 `splitByHour` 生成大数组。
- 排序确定性：纯层对 facts 按 `(start, end, projectName, language, sessionUuid)` 排序；
  SQL 不加 `ORDER BY`（避免临时 B-tree），测试也不要断言 SQL 返回顺序。

## 语言层

- 服务端词表 `src/language/vocabulary.json` 是逐字节副本（sha256 测试钉源文件）；不得本地改写；
  缺口写成需求报告。
- 新增 VS Code ID 差异只能加在 `vscode-language-display.ts`，且仅作用于 `lookup().kind === 'unknown'`；
  添加后同步固定审计矩阵 `src/test/vscode-language-matrix.ts`。

## 存储与 RPC 接线步骤

1. `src/storage/params.ts`：严格校验（未知键/原型键拒绝；`nowMs` 用 `isSupportedWallClockMs`）。
2. `protocol.ts` 的 `STORAGE_METHODS` 加方法名；`client.ts` 加类型化方法（import 类型仅用 `import type`）。
3. `worker.ts`：`requireDatabase()` + 仓储投影 + 纯函数计算。
4. 修改 `src/stats/**` 或 `worker.ts` 后必须 `pnpm run compile`（`dist/storage-worker.js` 才会更新），
   再 `pnpm run compile-tests` 跑宿主测试。

## 测试写法（真实 Extension Host）

- 固定 `NOW = '2025-12-10T12:00:00'`（统计 fixture）或 `2025-06-01T12:00:00`（性能 fixture）；
  用 `parseLocalDateTime` 构造 `at(...)`，不要用 `Date.now()`。
- 时间跨度 fixture 注意单行上限 7 天：更长并集用重叠行（如 7 天 + 7 天重叠 1 天 = 13 天并集）。
- 性能测试 `src/test/stats-performance.test.ts`：100k 合成行、bound owner 66,667 行，
  EXPLAIN 用导出的 `buildSessionFactsForStatsStatement`，断言精确 total、50 projects、24 小时、
  timeOfDay 和 = total、语言桶与 5000 ms 上限；输出在 `pnpm run test` 日志里，记录到
  `.omp/acceptance/p3-stats/performance.md`（不提交）。
- 宿主窗口可能不聚焦等宿主限制与统计无关；统计测试只用临时库 `withTempDatabase` + fixture 建库。

## 常用命令

```bash
pnpm run check-types && pnpm run lint        # 静态
pnpm run compile                            # tsc --noEmit + eslint + esbuild（含 worker）
pnpm run compile-tests && pnpm run test     # 编译测试 + 真实宿主
bash scripts/preflight.sh --test            # worktree guard + compile + 隐私 + 宿主测试
```
