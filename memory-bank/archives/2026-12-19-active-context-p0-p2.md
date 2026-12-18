# Active Context 归档：P0–P2 已完成条目（2026-12-19）

> 从 [`../../activeContext.md`](../../activeContext.md) 移出的 2026-12-18 已完成里程碑原文；保留事实与提交记录，供回溯。

## [2026-12-18] P2 活动采集与追踪完成（v0.4.1，PR #3）

- 设计经逻辑 + 安全两轮 CHANGES REQUESTED 后修完；实现经同两名 reviewer 复评 APPROVE（第二轮少数 minor 已闭环）。
- 落地 `src/tracking/{tracker,controller,activity,project}.ts`、`src/common/platform.ts`；存储层新增
  `saveSessionCheckpoint` 原语（RPC 校验/协议/client/worker/仓储全链路）；`extension.ts` 接
  `onStartupFinished` 激活、模式感知数据库路径、背景初始化与有界 deactivate；新增错误码
  `SESSION_CONFLICT` 与 `describeError` 去栈脱敏。
- 关键语义：单条收口规则 `end = min(now, lastActivity + threshold)`；秒精度退化会话丢弃；30 s checkpoint
  共用同一 `sessionUuid`；瞬时失败（`DATABASE_LOCKED`/`DATABASE_ERROR`/`UNKNOWN`）重试、永久冲突丢弃；
  待写队列上限 64 并计数溢出；锁库时提前结束重试回合；空闲 tick 合并。
- 验证：真实宿主 153 passing；`bash scripts/preflight.sh --test` exit 0；隐私扫描通过。
- 边界：硬崩溃最多丢最后一个 checkpoint 间隔（30 s）尾部；无窗口级鼠标事件（选区变化近似滚动/点击）；
  远端/虚拟工作区不追踪；owner 作用域在 P2 为 unbound（fail-closed 只能改本安装创建且无主的行）。
- 提交：`b9ec2f3`（代码）→ `0ed391a`（0.4.0）→ `3eec352`（复评修复）→ `b5758af`（0.4.1）→ 本记忆提交；
  PR #3 rebase 合并，worktree/branch 已清理。新领域 `domains/tracking/` 五件套 + `index.yaml` 路由。

## [2026-12-18] P0 工程底座完成（v0.2.0，PR #1）

- **决策与证据**：两轮独立评审（逻辑 + 安全）后 APPROVE。`node:sqlite` 在 VS Code 1.137.0 / 1.138.0 /
  1.151.0 宿主实测可用（SQLite 3.53/3.54）；删除日志模式下跨进程锁等待由真实 host 测试验证；
  缺库不创建、旧 schema 报 `DATABASE_SCHEMA_UNSUPPORTED`。
- **落地代码**（`src/common/`、`src/sync/server-url.ts`、`src/storage/`、`scripts/`）：
  配置契约与变更事件、`SecretStorage` API Key 存储、脱敏日志与 `AppError` 模型、跨平台共享库路径、
  只读 schema 契约与既有文件打开 helper（busy_timeout 2000、`isSqliteBusyError`）、服务端 URL 规范化、
  `check-worktree.sh` / `preflight.sh`（compile + 文件/变更行/提交/PR 隐私扫描，失败只报位置不泄内容）。
- **命令变更**：移除脚手架 `helloWorld`，改为 `code-time-tracker-vscode.showLog`。
- **验证**：`pnpm run compile` 通过；真实宿主测试 45 passing；`bash scripts/preflight.sh` exit 0；
  隐私门负向探针（临时文件含禁用路径）exit 1 且不回显匹配内容。
- **边界**：数据库 worker 线程、仓储、追踪、统计、UI、同步均在 P1+；master 未同步（develop-only PR）；
  跨账号设备重绑定受 ctt-server 限制，已起草需求报告。
- **提交**：`74c0875`（代码）→ `6b3470d`（版本 0.2.0）→ 本记忆提交；PR #1 已 rebase 合并。

## [2026-12-18] P1 共享 SQLite 存储层完成（v0.3.0，PR #2）

- 设计与实现经独立评审：逻辑设计 APPROVE（4 轮收敛）+ 安全设计 APPROVE + 实现 review APPROVE（2 轮）。
- 落地 `src/storage/`：worker 独占连接（`dist/storage-worker.js`）、`StorageClient` 状态机 RPC 与参数校验、
  脱敏错误序列化/errcode 映射、单写事务与 3 次锁重试、owner/clean 守卫、原子 `switchAccount`、
  `app_user` 竞态安全初始化、游标 MAX/overwrite/last-push 回退、upsert 逐条跳过与 import 整批拒绝、
  秒精度规范化重叠查询（无 julianday）。
- 验证：真实宿主 98 passing；跨进程锁等待/耗尽（`DATABASE_LOCKED`）、双进程 app_user 竞态、
  `RAISE(ROLLBACK)` 连接可用性、schema/journal_mode 不变均有测试；100k 行基准（range ~3.7ms，
  dirty ~565ms）与 EXPLAIN 查询计划记录在 `.omp/acceptance/p1-storage/performance.md`。
- 边界：P7 pull/push 应用算法、P3 统计、P5 服务层与 UI 未实现；`markDeleted` 仅 P7 pull DELETE
  clean 行；`journal_mode` 保持 `delete`。
- 提交：`d8349b8`（代码）→ `6a1603b`（版本 0.3.0）→ 本记忆提交；PR #2 rebase 合并，worktree/branch 已清理。
- 新领域：[`domains/local-storage/`](../domains/local-storage/meta.md) 五件套 + `index.yaml` 路由。
