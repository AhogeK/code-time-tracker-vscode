# local-storage — references

> 来源：P1 源码（`src/storage/**`）+ 共享 schema 源码（`../code-time-tracker/.../MigrationManager.kt`）
> 最后确认：2026-12-18 ｜ 适用范围：文件、RPC 方法、错误与数据表速查 ｜ 状态：**已核实**

## 文件映射

| 文件 | 职责 |
|---|---|
| `src/storage/worker.ts` | worker 入口；单连接状态（`isOpen` 检查）、穷尽方法分发 |
| `src/storage/client.ts` | `StorageClient(workerScript, databasePath)`：`initialize()`、类型化方法、`dispose()` |
| `src/storage/protocol.ts` | 方法白名单、请求信封校验、`serializeError`/`deserializeError`、响应校验 |
| `src/storage/params.ts` | 每方法参数 validator（own 键/原型键拒绝/边界/UUID） |
| `src/storage/repositories.ts` | 仓储原语、事务/重试、owner 谓词、查询构建器 |
| `src/storage/time.ts` | `normalizeLocalDateTime` / `formatLocalDateTime` / `isValidSessionInterval` |
| `src/storage/models.ts` | `CodingSessionRecord`、`NewSessionInput`、`SyncedSessionInput`、`ImportSessionInput`、`OwnerScope`/`BoundOwnerScope` |
| `src/storage/database.ts` | 既有文件打开、schema 检查包装、`isSqliteBusyError`（P0 起） |
| `src/storage/schema-contract.ts` | 只读 schema 契约（P0 起） |

## StorageClient 方法（RPC）

| 方法 | 返回 |
|---|---|
| `initialize()` / `dispose()` | `void` |
| `getOrCreateInstallationId()` | `string`（UUID） |
| `insertSession(input, owner)` | `CodingSessionRecord` |
| `saveSessionCheckpoint(input, owner)` | `CodingSessionRecord`（P2 会话 checkpoint，同 UUID 更新） |
| `findBySessionUuid(uuid)` / `findBySessionUuidForOwner(uuid, owner)` | `CodingSessionRecord \| null` |
| `findBySessionUuids(uuids)` | `CodingSessionRecord[]` |
| `listByTimeRange(start, end, owner)` | `CodingSessionRecord[]`（半开重叠，active） |
| `listSessionsForExport(start?, end?, limit?)` | `CodingSessionRecord[]`（未过滤，active，重叠半开区间，可选 limit） |
| `listDirty(owner)` | `CodingSessionRecord[]`（active unsynced） |
| `markSynced(uuids, owner, syncedAt)` | `number`（变更行数） |
| `markDeleted(uuid, owner)` | `boolean`（仅 clean 行） |
| `upsertSyncedSessions(records, ownerUserId)` | `{applied, skipped}` |
| `importSessions(records, owner)` | `{inserted, skipped}`（任一非法→整批拒绝；UUID 大小写不敏感去重，保留原文本） |
| `switchAccount(previousUserId, installationId, deviceId, syncedAt)` | `{claimed, markedSynced, cursorRowsDeleted}` |
| `getPullCursor(deviceId)` / `setPullCursor(installationId, deviceId, changeId, updatedAt, overwrite?)` / `clearCursor(deviceId)` | `number` / `void` / `void` |
| `getLastPushAt` / `setPushAt` / `getLastSyncAt` / `setLastSyncAt` | `string \| null` / `void` |

## 约束与边界（参数）

- 批次上限 `MAX_BATCH_SIZE = 1000`；string 有各自长度上限（projectName 255、language 50、platform 50、
  ideName 100、ideVersion 50、owner/userId 255、databasePath 4096、timestamps 64）。
- sessionUuid/installationId/deviceId 在 RPC 层要求 UUID；owner userId 与 import userId 为非空有界字符串
  （兼容 legacy 非 UUID userId）；synced/import 的文本内容字段允许空串（插件 `orEmpty` 语义）。
- 时间戳接受 `YYYY-MM-DDTHH:mm[:ss[.fraction]]` 并规范化为秒精度。

## 错误映射

| 场景 | AppError code |
|---|---|
| 缺库 | `DATABASE_NOT_FOUND` |
| 缺表/缺列/类型不符 | `DATABASE_SCHEMA_UNSUPPORTED` |
| 锁重试耗尽 / 序列化时 SQLite errcode 5/6 | `DATABASE_LOCKED` |
| SQLite 8/10/11/13/14/26（只读/IO/损坏/满/打不开/非DB） | `DATABASE_ERROR`（静态文案） |
| 参数校验/未初始化/已释放 | `CONFIG_INVALID` |
| 其他非 AppError | `UNKNOWN`（静态文案） |

## 表与索引（插件拥有，测试 fixture 镜像）

- `coding_sessions`：id, session_uuid UNIQUE, user_id, project_name, language, platform, ide_name,
  ide_version, start_time, end_time, last_modified, is_deleted, is_synced, synced_at, sync_version,
  owner_user_id。索引 `idx_session_uuid`、`idx_sessions_time_range`、`idx_sessions_min_time`、
  `idx_sessions_sync_state`。
- `app_user(user_id PK, created_at)`；`sync_cursor(user_id, device_id, last_pulled_change_id,
  last_push_at, last_sync_at, updated_at, PK(user_id, device_id))`。

## 参考

- 插件 SQL 对齐：`../code-time-tracker/.../SessionRepository.kt`、`SyncCursorRepository.kt`、`DatabaseManager.kt`、`MigrationManager.kt`
- 设计决策（本地不提交）：`.omp/design/p1-storage/decisions.md`、性能与验收：`.omp/acceptance/p1-storage/`
