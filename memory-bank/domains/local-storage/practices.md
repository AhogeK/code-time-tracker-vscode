# local-storage — practices

> 来源：P1 实现、测试与评审修复（`src/storage/**`、`src/test/storage-*.test.ts`）
> 最后确认：2026-12-18 ｜ 适用范围：扩展存储层的具体做法 ｜ 状态：**已核实**

## 新增/修改一个仓储方法（顺序固定）

1. **原则先行**：是否需要新 owner 规则/守卫/事务？先更新 `principles.md` 或对应领域，再改代码。
2. **TDD**：在 `src/test/repositories.test.ts`（或 `cursor-repository.test.ts` / `storage-concurrency.test.ts`）
   写能失败的测试（真实 fixture DB），先看它因行为缺失失败。
3. **repository**：`src/storage/repositories.ts` 用参数化 SQL；写操作走 `withWriteTransaction`；
   重试不变量（UUID/时间）在事务外预生成；不要拼接用户输入到 SQL 标识符。
4. **validator**：`src/storage/params.ts` 加/改 `parseXxxParams`，只用 own 键、拒绝原型键、边界限制。
5. **protocol/client/worker**：`STORAGE_METHODS` 添加方法名（union 自动扩展）；`client.ts` 加类型化方法；
   `worker.ts` 的穷尽 `switch` 加分支调用 validator + repository。
6. **RPC 测试**：`src/test/storage-rpc.test.ts` 经真实 worker 往返一次；错误路径（非法参数/unbound/缺库）
   走原始 worker 消息验证。
7. **门禁**：`bash scripts/preflight.sh --test`（在 worktree 内会自动用主工作树 cwd 跑宿主测试，规避 macOS socket 路径上限）。

## 事务与重试写法

- 事务体必须同步（无 `await`）、不嵌套；需要多个语句的原子性放同一 `withWriteTransaction`。
- `BEGIN IMMEDIATE` 在 try 之外；回滚只在事务可能已开始时尝试；`no transaction is active` 可忽略；
  其他回滚失败关闭连接并仍重新抛原始错误。
- 不要捕获 `database is locked` 后吞掉：交给 `isSqliteBusyError` + 3 次上限，耗尽由调用方看到
  `AppError('DATABASE_LOCKED')`。

## 时间与区间

- 写库前统一 `normalizeLocalDateTime` / `requireTimestamp`；`formatLocalDateTime(new Date())` 生成当前时间。
- 区间查询复用 `buildTimeRangeStatement` / `buildDirtyStatement`（性能测试的 EXPLAIN 也复用同一 SQL）。
- 不要用 SQLite `julianday()` 做微秒级边界比较（浮点精度不足）。

## Owner 规则速查

| 操作 | 必须传 | SQL 守卫 |
|---|---|---|
| `listByTimeRange` / `listDirty` / `insertSession` | `OwnerScope` | bound: `(owner_user_id = ? OR owner_user_id IS NULL)` |
| `markSynced` / `markDeleted` | `BoundOwnerScope` | bound 谓词 + `is_deleted=0`（delete 还需 `is_synced=1`） |
| `upsertSyncedSessions` | `ownerUserId: string` | 冲突更新仅当既有行 clean 且 owner 为 NULL 或相同 |
| `listSessionsForExport(start?, end?, limit?)` | 无 scope | active、重叠区间、按 `start_time, session_uuid` 排序，`limit` 1..`MAX_EXPORT_QUERY_LIMIT` |
| `importSessions(records, owner)` | `OwnerScope` | 整批校验；1,000 行事务分块；按 `lower(session_uuid)` 候选键大小写不敏感去重，跳过已有/软删行 |
| `findBySessionUuid` / `findBySessionUuids` | 无 scope | 未过滤（P7 applier 专用） |

## 测试与基准

- 夹具 `src/test/fixtures.ts` 的 DDL 是插件 schema 的测试镜像，只用于测试临时库；**绝不**用作生产迁移。
- 并发测试用子进程持锁（真实跨进程锁），阻塞在 worker/后台线程；100k 性能测试记忆基线在
  `.omp/acceptance/p1-storage/performance.md`（不提交）。
- 性能测试用 `this.timeout(15_000)`，不要加固定 `sleep`；跨进程锁测试显式说明为何需要真实计时器。

## 构建

- `esbuild.js` 使用入口对象 `{ extension, 'storage-worker' }` + `outdir: 'dist'` + `entryNames: '[name]'`，
  产出 `dist/extension.js` 与 `dist/storage-worker.js`。worker 不得 import `vscode`。
- 测试前必须同时跑 `pnpm run compile`（生成 worker 包）与 `pnpm run compile-tests`（生成 `out/`）。
