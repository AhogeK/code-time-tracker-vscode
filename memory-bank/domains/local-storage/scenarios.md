# local-storage — scenarios

> 来源：P1 实现与测试（`src/storage/**`、`src/test/storage-*.test.ts`）
> 最后确认：2026-12-18 ｜ 适用范围：存储层故障诊断 ｜ 状态：**已核实**

触发 → 判断 → 动作。

## 连接与 worker

| 触发 | 判断 | 动作 |
|---|---|---|
| `Storage client is not initialized` | 请求在 `initialize()` 完成前或 `dispose()` 后到达 | 先 await `initialize()`；dispose 后重建 client，不要复用 |
| `Storage worker was disposed` / `worker exited` | dispose、崩溃或退出事件拒绝了 pending | 检查日志中的 AppError cause；重新创建 client 并 `initialize()`（陈旧 worker 事件不会误杀新 worker） |
| `DATABASE_NOT_FOUND` | 共享库文件不存在 | 提示用户在 JetBrains IDE 打开插件一次初始化共享库；本扩展绝不建库 |
| `DATABASE_SCHEMA_UNSUPPORTED` | 缺表/缺列/类型不兼容 | 提示升级 JetBrains 插件；绝不执行 DDL |
| `Invalid storage parameter` | RPC 参数校验失败 | 对照 `references.md` 方法参数；不要绕过 validator |
| `Database is busy / DATABASE_LOCKED` | 跨进程锁等待超过 3 次重试（0/50/100ms + 2000ms timeout） | 关闭其他写入程序；不要改 journal_mode 或无限重试 |

## 事务与数据

| 触发 | 判断 | 动作 |
|---|---|---|
| 写操作抛原始错误（如触发器 `blocked`） | ROLLBACK 报 `no transaction is active` 属于 SQLite 已自动回滚 | 连接仍可用；修正调用方/数据后重试 |
| `DATABASE_ERROR: could not roll back` | 真实回滚失败导致连接被关闭 | 重建 worker/client；检查磁盘/IO 错误 |
| 拉取 upsert 的 `skipped > 0` | 无效 interval 或既有行 dirty/属于其他 owner（守卫跳过） | 正常现象；P7 记录计数并推进游标 |
| 导入抛 `end time must be after start time` | 批量中任一记录非法 | 整批未写入；由 P5 预校验并报告坏行 |
| 统计结果混入其他账号 | 查询忘传 `OwnerScope` 或传了 unbound | 所有 owner 相关读必须显式传 scope；导出专用 `listSessionsForExport` |
| 删除/标记同步无效 | `markDeleted` 只处理 clean 行；`markSynced`/`markDeleted` 要求 bound | 检查 `is_synced`、owner 与 scope；unbound 被 RPC 拒绝 |
| 账号切换后旧脏数据被推送 | `switchAccount` 未在事务后正确更新 serverUserId/统计 owner | 确认在切换提交后才写新状态；未绑定或 409 失败时不得清本地 |

## 时间与范围

| 触发 | 判断 | 动作 |
|---|---|---|
| 区间边界多/漏一行 | 存储秒精度规范化 + 半开区间 `[start,end)` | 用 `listByTimeRange(start,end,scope)`；ending at start 与 starting at end 都不算重叠 |
| 分钟/微秒级旧行比较异常 | 旧行由插件写入非固定格式 | 不要手工字符串比较；查询用仓储规范化 SQL |
| 亚秒会话被拒 | 规范化后 start==end | 预期行为：退化行会被所有统计跳过 |
