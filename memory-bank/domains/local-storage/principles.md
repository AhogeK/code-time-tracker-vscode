# local-storage — principles

> 来源：P1 实现与独立评审决策（`src/storage/**`、`.omp/design/p1-storage/decisions.md`）
> 最后确认：2026-12-18 ｜ 适用范围：共享 SQLite 存储层不变量 ｜ 状态：**已核实**

## P1. 不拥有 schema：只打开、不创建、不迁移

- 只通过 `openCompatibleDatabase` 打开已存在文件；缺库报 `DATABASE_NOT_FOUND`，旧 schema 报
  `DATABASE_SCHEMA_UNSUPPORTED`，错误消息不嵌入绝对路径。
- 禁止任何 `CREATE/ALTER/DROP` 写路径（测试 fixture 除外）；`journal_mode` 维持 `delete`，不切 WAL。

## P2. 单 worker 连接，主线程不被同步 SQLite 阻塞

- 所有 `DatabaseSync` 操作只在 `src/storage/worker.ts` 中执行；主线程只用 `StorageClient` RPC。
- 单连接读写共用（`BEGIN IMMEDIATE` 与读需共享连接状态；P0「查询用只读连接」的措辞在 worker 内被此取舍取代）。
- `StorageClient` 状态机：`new → initializing → ready → disposed`；未 ready 或已 disposed 的请求立即拒绝；
  并发 `initialize()` 共享同一 promise；`dispose()` 幂等且有界（1s shutdown 竞速后 terminate）；
  worker error/exit 只影响其自身（陈旧 worker 事件不得误杀新 worker 的 pending）。

## P3. RPC 边界是运行时校验，不是类型幻觉

- 信封只允许 own 键 `{id, method, params}`；拒绝数组、原型键（`__proto__`/`constructor`/`prototype`）、
  未知方法、超长字符串/超大批次（≤1000，串行值长度有界）。
- 方法分发是穷尽 `switch`（`never` 兜底）；每方法 validator 把 `unknown` 收窄为类型化参数，不使用 `as`。
- 错误序列化只发送白名单字段（code/message/hint/traceId/retryAfterMs），经 `redactSecrets` 并截断；
  不含 cause/stack/SQL/绝对路径；非 `AppError` 按 SQLite errcode 映射为静态 `DATABASE_LOCKED`/
  `DATABASE_ERROR`/`UNKNOWN`。反序列化绝不抛异常（未知 code 回落 `UNKNOWN`）。
- 收到匹配 pending id 但形状非法的响应立即拒绝该请求；不匹配 id 的消息忽略。

## P4. 事务与锁重试有确定的边界

- `BEGIN IMMEDIATE` 在 try 之前；`BEGIN` 失败不尝试 ROLLBACK。事务体内无 `await`、不嵌套。
- `ROLLBACK` 失败且消息为 `no transaction is active`（SQLite 已自动回滚，如 `RAISE(ROLLBACK)` 触发器）
  时忽略并保留连接可用；其他回滚失败关闭连接；**原始错误永远重新抛出**。
- 写事务总尝试 3 次（退避 0/50/100 ms，仅在 worker 内 `Atomics.wait`）；只重试
  `isSqliteBusyError`（errcode 5/6 或 locked 消息）；耗尽抛 `AppError('DATABASE_LOCKED', hint)`；
  非 busy 错误首次即抛。UUID/时间戳等重试不变量在重试循环外预先生成。

## P5. Owner 作用域显式且不可省略

- `OwnerScope` 必须显式传入；bound 谓词 `(owner_user_id = ? OR owner_user_id IS NULL)`，unbound 不过滤。
- `markSynced`/`markDeleted` 只接受 `BoundOwnerScope`；`upsertSyncedSessions` 要求 bound `ownerUserId`。
- 查询：`findBySessionUuid` 未过滤（仅 P7 applier）；`findBySessionUuidForOwner` 给 UI/统计；
  `findBySessionUuids` 批量未过滤（P7 分页）；`listSessionsForExport` 独立未过滤（P5 专用）；
  导出支持重叠范围与可选 limit，导入先按 `lower(session_uuid)` 候选集大小写不敏感去重，保留既有行。
- 写入：新本地会话 owner=bound userId 或 NULL；pull upsert/import 盖对应 owner；`markSynced` 盖 owner。
- **写路径 owner 谓词与读路径不同（fail-closed）**：`saveSessionCheckpoint` 更新行时，bound 只许
  `owner_user_id IS NULL OR = userId`，unbound 只许 `owner_user_id IS NULL`（unbound 不得改写已被账号占有的行）；
  同时要求 `user_id = installationId`（异安装 id 的导入行不可被覆盖）。读路径 unbound 不过滤，写路径 unbound 限无主。

## P6. 同步写入有 clean/owner 守卫

- `saveSessionCheckpoint` 供 P2 活跃会话使用：按调用方 `sessionUuid`（小写归一）更新或插入；时间以
  epoch 毫秒传入并由存储层 `formatLocalDateTime` 转本地秒文本；`last_modified` 取写入时刻；
  `end_time` 单调不回退；内容未变不递增 `sync_version`；重标脏清 `synced_at`；bound 作用域无主行会被认领。

- `markDeleted` 只作用于 `is_deleted = 0 AND is_synced = 1`（+ bound owner 谓词）；dirty 或他人行保留。
- `markSynced` 只作用于 `is_deleted = 0` + bound owner 谓词（NULL 或当前账号）。
- `upsertSyncedSessions` 冲突更新仅当既有行 `is_synced = 1` 且
  `(owner_user_id IS NULL OR owner_user_id = excluded.owner_user_id)`；不覆盖 `user_id/platform/ide_name/ide_version`；
  新行使用记录携带的 `platform/ideName/ideVersion` 与 installationId，`is_synced=1`。
- 无效 interval 记录在 upsert 中逐条跳过并计入 `skipped`（P7 可推进游标）；`importSessions`
  任一无效记录整批拒绝、不插入任何行（校验在事务前）。

## P7. 账号切换是单个原子事务

`switchAccount` 在一个 `BEGIN IMMEDIATE` 内：(1) `owner_user_id IS NULL` 行归给旧账号；
(2) 所有 `is_synced = 0`（含软删）且 owner 为 NULL 或旧账号的行标记 synced 并盖旧 owner；
(3) 按 `device_id` 删除游标行。失败整体回滚；提交后调用方才持久化新 `serverUserId`/统计 owner。

## P8. 本地时间是存储秒精度且精确比较

- 接受插件变体 `YYYY-MM-DDTHH:mm[:ss[.fraction]]`，写库统一规范化为 `YYYY-MM-DDTHH:mm:ss`。
- 区间校验先规范化再比较：`normalizedEnd > normalizedStart`；亚秒折叠为同秒的区间被拒绝。
- 重叠查询语义 `end_time > start AND start_time < end`（半开）：
  `is_deleted = 0 AND start_time < ?end AND norm(start_time) < ?end AND norm(end_time) > ?start`，
  其中 `norm` 为 `CASE length=16 → col||':00' ELSE substr(col,1,19) END`，保持
  `idx_sessions_time_range`/`idx_sessions_min_time` 可用且无浮点 `julianday` 精度误差。
- `start >= end` 直接返回空；`listByTimeRange` 永远排除 `is_deleted = 1`。

## P9. 游标语义

- 写入键 `(installationId, deviceId)`；读取/清理按 `device_id`：`ORDER BY last_pulled_change_id DESC, user_id LIMIT 1`。
- 默认 `MAX` 单调（不报错、保留较大值）；`overwrite: true` 删除该 device 全部其他行后写精确值，
  防止旧账号较高游标复活。`updated_at` 每次写入。
- `getLastSyncAt` 在 `last_sync_at` 为空时回退 `last_push_at`（插件对齐）。

## P10. app_user 初始化无竞态

单事务内：`ORDER BY created_at, user_id LIMIT 1` 读已存在；否则按 `start_time, session_uuid`
扫描 legacy `coding_sessions.user_id` 取第一个规范 8-4-4-4-12 UUID；否则用预生成 UUID；
`INSERT OR IGNORE` 后**重新读取**持久化值，缺行即 `DATABASE_ERROR`。legacy 选择不得受排序不确定影响。
