# local-storage — meta

> 来源：P1 实现（`src/storage/`）+ 本地设计记录（`.omp/design/p1-storage/decisions.md`，不提交）+ `../code-time-tracker` schema 源码
> 最后确认：2026-12-18 ｜ 适用范围：共享 SQLite 的 worker 连接、仓储、事务、游标与导入导出原语 ｜ 状态：**已核实**

## Boundary

本领域覆盖 **共享 SQLite 存储层**：worker 线程连接、RPC 协议、仓储原语、事务/锁重试、
owner 隔离、游标、导入/导出原语。

**In scope**：`src/storage/**`（worker/client/protocol/params/repositories/time/models）；
schema 只读契约检查（`schema-contract.ts`）；跨进程锁与性能基线。

**Out of scope**：
- 活动采集与空闲切分 → P2 另立领域
- 本地统计聚合 → P3 另立领域
- 同步协议循环/应用算法 → [`sync-client`](../sync-client/meta.md)
- 共享库 schema 的迁移与定义 → `../code-time-tracker`（只读）

## Owned paths

| 路径 | 角色 |
|---|---|
| `src/storage/worker.ts` | 唯一持有 `DatabaseSync` 的 worker 入口（esbuild 第二入口 `dist/storage-worker.js`） |
| `src/storage/client.ts` | 主线程 RPC 门面（状态机、pending 清理、有界 shutdown） |
| `src/storage/protocol.ts` / `params.ts` | 请求信封、方法白名单、参数运行时校验、错误序列化/反序列化 |
| `src/storage/repositories.ts` | 会话/游标/app_user/导入导出/账号切换原语 |
| `src/storage/time.ts` / `models.ts` | 本地时间规范化与记录/owner 作用域类型 |

## 元语

| 语 | 含义 | 易混 |
|---|---|---|
| **OwnerScope** | 显式账号作用域 `{kind:'bound',userId}` / `{kind:'unbound'}`；读/写 owner 谓词按它决定 | 可选参数省略 ≠ unbound（编译期必须传） |
| **BoundOwnerScope** | 只允许 bound 的作用域：`markSynced`/`markDeleted` 与 pull 写入强制 bound | unbound 调用在 RPC 层被拒绝 |
| **installationId** | 共享 `app_user.user_id`（安装级 UUID） | `serverUserId`（账号 id）；`deviceId`（安装级 = installationId） |
| **applied / skipped** | `upsertSyncedSessions` 的返回值：applied=实际写入行数，skipped=无效记录+守卫跳过 | 不是错误；P7 可推进游标 |
| **imported / skipped** | `importSessions` 的返回值：INSERT OR IGNORE 结果；**任一无效记录整批拒绝** | 与 sync upsert 的逐条跳过不同 |
| **cursor overwrite** | `setPullCursor(..., overwrite:true)` 删除同 device 其他 user 行后写入精确值 | 普通写入是 `MAX` 守卫 |
| **normalized seconds** | 所有写库本地时间截断到 `YYYY-MM-DDTHH:mm:ss`；比较在存储秒精度 | 不是 UTC 转换（保持本地墙钟） |

## Where to start

| 要做什么 | 从哪看 |
|---|---|
| 新增/修改仓储原语 | `principles.md` P1–P10、`practices.md`「新增方法步骤」、`references.md` |
| 排查锁/事务/worker 失败 | `scenarios.md` |
| 查 RPC 方法/参数/错误映射 | `references.md` |
| 看性能与并发证据 | `.omp/acceptance/p1-storage/`（本地不提交） |
