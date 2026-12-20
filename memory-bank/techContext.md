# Tech Context

> 技术栈、项目结构、常用命令

## 技术栈

| 维度 | 选型 | 来源 |
|---|---|---|
| 语言 | TypeScript `6.0.3` | `package.json` |
| 宿主 | VS Code `^1.137.0` | `engines.vscode` |
| 类型定义 | `@types/vscode ^1.137.0`、`@types/node 24.x` | `package.json` |
| 运行时 | Node（开发机 v24.21.0） | `node --version` |
| 包管理 | pnpm `12.4.1`（`~/Library/pnpm/bin/pnpm`） | `pnpm --version` |
| 打包 | esbuild `^0.28.1`（`esbuild.js`，CJS，输出 `dist/extension.js`） | `esbuild.js` |
| 类型检查 | `tsc --noEmit`（`tsconfig.json`，host；`tsconfig.webview.json`，DOM/ES2022 + `types: []`） | `tsconfig.json` / `tsconfig.webview.json` |
| Lint | ESLint `^10.5.0` + `typescript-eslint ^8.61.1`（`eslint.config.mjs`，flat config） | `eslint.config.mjs` |
| 测试 | Mocha（由 `@vscode/test-cli` 提供，当前 11.8.0）+ `@vscode/test-cli ^0.0.15` + `@vscode/test-electron ^3`；类型声明 `@types/mocha ^10.0.10` | `package.json` / `pnpm-lock.yaml` |
| 本地数据库 | **SQLite**，文件 `~/.config/code-time-tracker/coding_data.db` —— 与 `../code-time-tracker` **同一个文件**；接入方式：宿主内置 `node:sqlite`（见「P0 已决」） | 用户决策 2026-09-14 + `PathUtils.kt` 核实 |

## 项目结构

```
src/
├── extension.ts          # activate/deactivate + 装配（状态栏/命令/面板/追踪）
├── common/               # paths/errors/redact/logger/settings/config/secrets/platform/duration/local-date-time
├── language/             # vocabulary.json（v2 逐字节副本）+ language-vocabulary.ts
├── ui/                   # status-bar/commands/current-project/statistics-panel/stats-provider/
│                         #   statistics-html/public-errors/status-bar-model
├── webview/              # main/protocol/render/render-model/styles.css（DOM 侧 IIFE）
├── tracking/             # activity/tracker/controller/project
├── stats/                # time-range/intervals/models/statistics/view-snapshot/vscode-language-display
├── storage/              # worker/client/protocol/params/repositories + schema-contract/database/time/models
├── sync/                 # server-url（同步引擎 P6/P7 后扩展）
├── test/                 # 同名 Mocha 测试 + 宿主集成测试
dist/                     # esbuild 产物（extension/worker/webview）（gitignore）
out/                      # 测试编译产物（gitignore）
scripts/                  # check-worktree.sh / preflight.sh（本地门）
```

新增业务代码时按职责建目录（如 `tracker/`、`storage/`、`sync/`、`stats/`、`ui/`），
命名遵循 AGENTS.md §4；**不要**把逻辑堆在 `extension.ts`。

## 常用命令

| 命令 | 说明 |
|---|---|
| `pnpm install` | 安装依赖 |
| `pnpm run compile` | 类型检查 + lint + esbuild 打包（提交前必跑） |
| `pnpm run check-types` | `tsc --noEmit`（host）+ `tsc -p tsconfig.webview.json --noEmit`（webview DOM） |
| `pnpm run lint` | 仅 `eslint src` |
| `pnpm run watch` | 并行 watch（esbuild + tsc），F5 调试用 |
| `pnpm run package` | 生产构建（`--production`，minify） |
| `pnpm run test` | `vscode-test`（下载并驱动 VS Code 运行测试；从链接 worktree 运行时改从主仓库 cwd 用 `--config .worktrees/<name>/.vscode-test.mjs`，避免 macOS socket 路径过长） |
| `pnpm run compile-tests` | 编译测试到 `out/` |
| `pnpm run check-worktree` | 主工作树必须留在 `develop`；链接 worktree 仅 `feature/fix/hotfix/release/*` |
| `pnpm run preflight` | worktree guard + `pnpm run compile` + 隐私扫描（文件/变更行/提交/PR）；`bash scripts/preflight.sh --test` 另跑宿主测试 |

调试：VS Code 中按 `F5` → 启动 Extension Development Host（`launch.json` 已配好
`preLaunchTask: ${defaultBuildTask}`，即 `watch`）。

## 版本信息

- `version`：`0.6.0`（`package.json` 单一来源）
- `CHANGELOG.md` 同步维护（`0.6.0` 已登记）
- `README.md` 的版本标识在 Status 段（当前 `v0.6.0`）——**变更版本号时同步此处**（§6）
- 版本规则见 AGENTS.md §6

## 关键事实（验证过的）

- `esbuild.js` 把 `vscode` 标为 `external`，`platform: node`，输出 CJS——
  与该扩展宿主加载方式一致，改动需谨慎
- `tsconfig.json` 的 `rootDir: src`；测试编译走 `tsc -p . --outDir out`
- `esbuild.js` 三类入口：node CJS `dist/extension.js` + `dist/storage-worker.js`；browser IIFE
  `dist/webview/main.js`（CSS 同步输出 `dist/webview/main.css`）；worker/webview 不 import `vscode`
- 宿主测试前需同时 `pnpm run compile`（worker 包）与 `pnpm run compile-tests`（测试 out）
- 链接 worktree 跑 `bash scripts/preflight.sh --test` 时会从主工作树 cwd 启动 `vscode-test`（macOS socket 路径上限）
- `.vscodeignore` 已排除 `src/**`、`**/*.ts`、`**/*.map`、`.omp/**`、`scripts/**` 与 AI 文档——发布包只含 `dist/` 与元数据
- `.npmrc` 有 `enable-pre-post-scripts = true`；`pnpm-workspace.yaml` 有 `allowBuilds: esbuild: true`

## 已决

> 来源：用户确认（2026-09-14）+ ctt-server 后端方向转达（2026-09-15）
> ｜ 最后确认：2026-09-15 ｜ 适用范围：本地存储与数据边界 ｜ 状态：**已核实**

| 议题 | 决定 | 依据 |
|---|---|---|
| **本地存储** | 与 `../code-time-tracker` **同一个 SQLite 文件**，数据共通；**schema 由插件端独占管理** | 用户指示 + 后端方向 |
| **语言字段** | **发送 VS Code 原生 `document.languageId` 原值**（如 `typescript`），不做大小写转换、不做命名美化；归一化由 ctt-server 统一承担 | 后端方向 + **源码已核实**（见下） |
| **本地统计** | 插件端**也做**与 JetBrains 插件类似的 IDE 端独立统计 | 用户指示 |

### 语言字段：已由服务端源码核实（v0.74.2）

**本插件不做任何语言归一化。** 服务端已实现，实现位置
`../ctt-server/src/main/java/com/ahogek/cttserver/language/`（`LanguageVocabulary` +
`CanonicalLanguage` + `LanguageType`，词表为资源文件 `resources/language/vocabulary.json`）。

**跑通服务端真实算法后的对照**（`key()` = `strip().toLowerCase()`）：

| 送进去 | 归一为 | 类型 |
|---|---|---|
| `typescript` / `TypeScript` / `TYPESCRIPT` | `TypeScript` | programming |
| `java` / `JAVA` | `Java` | programming |
| `kotlin` / `Kotlin` / `KOTLIN` | `Kotlin` | programming |
| **`ignore`（VS Code）与 `GitIgnore file`（JetBrains）** | 都 → `Ignore List` | data |
| `shellscript` | `Shell` | programming |
| `textmate` / `ARCHIVE` | `Other`（已知非语言，合并） | OTHER |

**三种归一路径**（`LanguageVocabulary.normalize`）：

1. **已知非语言**（`textmate`、`archive`）→ 合并进 `Other`
2. **已知语言**（canonical 或 aliases，大小写与首尾空白不敏感）→ 返回规范名 + 类型
3. **未识别** → **原样保留**并标 `recognized=false`，服务端记 WARN 日志等待分类
   —— **不会**被并进 `Other`，以免新语言被埋进没人看的桶

**归一化发生在读取时**（`StatsCalculator.languageDistribution` 在查询期调用
`vocabulary.normalize(...)`），**不是写入时**。这正是「历史数据无需回填」的实现方式：
存量行里的原始值在查询期同样被归一化。

**词表快照**：`VocabularyFile(version, canonical, aliases, nonLanguages)`。
**不是 HTTP 接口，而是各客户端内置的逐字节副本**（先例：插件端
`src/main/resources/language/vocabulary.json` + `util/LanguageVocabulary.kt`）。
当前 **v2**：canonical 842 / aliases 489 / nonLanguages 76，
sha256 `be7de60211d7604b68a70bcb399b8252f5d4a51576a88100f995fb9a43a8ea04`。
完整规格（版本沿革、核对方式、v1→v2 的方向性错误）见
[`domains/server-api/references.md`](domains/server-api/references.md)「语言词表」。

**用途只有一处**：本地统计查询期合桶（与插件端一致），**不用于上报**。
未识别的值由服务端保留并记 WARN，不会丢。

**已接入**（2026-09-17，用户选定「内联进 bundle」）：

| 项 | 值 |
|---|---|
| 位置 | `src/language/vocabulary.json` |
| 接入方式 | `tsconfig.json` 开 `resolveJsonModule`，import 后由 esbuild 内置 JSON loader 内联 |
| 一致性 | `src/test/vocabulary.test.ts` 钉住 sha256 + 大小 + 计数 + v2 新增语言 + 分类合法性 |
| 打包 | `.vscodeignore` 已含 `src/**` 与 `out/**`，词表不会作为独立文件进 VSIX |

**关键细节：`逐字节一致」指仓库里的源文件，不是构建产物。** `tsc` 会**重新序列化** JSON
（39845 → 45488 字节），esbuild 内联时同样会重新生成。因此哈希测试钉的是
`src/language/vocabulary.json` 本身，而运行时拿到的对象是等价但非逐字节相同的表示。

**当前状态**：`dist/extension.js` **尚未包含**词表——没有任何代码 import 它。
esbuild 的 JSON loader 是内置的，本地统计层一旦 import 即自动内联，**无需改 esbuild 配置**。

### 由「同一个库」推出的强制后果

1. **数据库路径已核实**（`../code-time-tracker` 的 `util/PathUtils.kt`）：
   本机为 `~/.config/code-time-tracker/coding_data.db`（macOS/Linux 用 `~/.config/code-time-tracker/`，
   Windows 用 `%APPDATA%\code-time-tracker\`）。**共享文件已存在且含历史数据**。
   本仓库必须指向**同一个文件**，不得自建或迁移

2. **schema 变更权归插件端所有** —— 本插件**不得迁移、不得新增列、不得改约束**。
   现有表：`coding_sessions`（唯一索引 `idx_session_uuid` + 3 索引 `idx_sessions_time_range` /
   `idx_sessions_min_time` / `idx_sessions_sync_state`）、`app_user`、`sync_cursor`。
   定义见 `../code-time-tracker/src/main/kotlin/com/ahogek/codetimetracker/database/MigrationManager.kt`

   **需要新列时**：走需求报告给插件端（§3），**不自行加**。两端各自迁移 = schema 漂移，
   而漂移的代价是**两个 IDE 读到对方的库时崩溃或静默丢数据**。

   **语言归一化不涉及 schema 变更**（后端已确认）：`coding_sessions.language` 保持
   `VARCHAR(50) NOT NULL` **存原样值**，归一化在读取时进行。本插件无需协调迁移。

3. **本地库只存原生值** —— **语言名**归一化一律推到展示时进行。写入时归一化会使原始事实
   不可恢复，且与服务端的归一化结果打架（服务端在**读取时**归一化，不依赖列里存的是规范名）

4. **并发写入**：两个 IDE 可能同时打开同一 SQLite 文件。实测共享库 `journal_mode` 为 `delete`
   （插件未设置 WAL），**本扩展不切换 journal_mode**；按 `timeout` 忙等待（默认 2000 ms）、短事务、
   `SQLITE_BUSY`/`SQLITE_LOCKED` 分类重试处理。`DatabaseSync` 同步阻塞，P1 必须把存储工作放到
   扩展宿主主线程之外（worker/串行后台任务）

5. **`sessionUuid` 是跨端会话身份**：两端生成的会话必须用同一套 UUID 规则，
   否则同步时同一会话会被当成两条

6. **本地统计与服务端统计是两套实现**：服务端为权威（plugin parity），本地是近似 ——
   本地实现必须复刻 JetBrains 的桶边界（见 `domains/server-api/principles.md` P4/P7）

**尚需细化（P2+）**：

- P2–P9 均已落地：追踪（`domains/tracking/`）、统计（`domains/stats/`）、UI/状态栏/Webview（`domains/ui/`）、
  导入导出、同步（`domains/sync-client/`）、诊断与 P9 打包发布；后续候选见主计划 P10。

## P0 已决（2026-12-18，实测 + 独立评审 APPROVE）

> 来源：宿主实测（VS Code 1.137/1.138/1.151）+ `../code-time-tracker` / `../ctt-server` 源码 ｜
> 最后确认：2026-12-18 ｜ 适用范围：P0 工程底座与后续阶段约束 ｜ 状态：**已核实**

| 议题 | 决定 |
|---|---|
| SQLite 接入 | 宿主内置 `node:sqlite`（Node 24.18/24.22 均可用，SQLite 3.53/3.54）；**零新增依赖**；不切 WAL；`timeout` + 锁分类；P1 必须 off-main-thread |
| HTTP/JSON | 全局 `fetch` + `AbortSignal.timeout` + `JSON.parse` 运行时收窄；`redirect: 'error'`；429 头→体→退避（最多 2 次，>60 s 失败）；401/403 终态（403 `AUTH_004` 例外）；404 `COMMON_002` 仅限同步端点自愈且只重试一次；代理在 P6 决策 |
| 图表 | **Apache ECharts 6.1.0**（`echarts/core` 按需注册并打进 `dist/webview/main.js`，离线/CSP 兼容；Apache-2.0 通知随 `THIRD-PARTY-NOTICES.txt` 入 VSIX；2026-12-20 P10.5 用户要求与 ctt-web/JetBrains 同等的动效与交互，取代此前零依赖 DOM/SVG）；分布/摘要仍为原生 DOM/SVG；`chart-model.ts` 纯函数（几何/连续色阶/tooltip 文本）+ `charts.ts` 渲染 |
| 配置/密钥 | 命名空间 `codeTimeTracker`；同步设置 `application` 作用域；`serverUrl` 规范化（HTTPS 除 loopback；无凭据/查询/片段）；API Key 只存 `context.secrets`；服务端 `keyPrefix`（14 字符）与展示前缀（12 字符）分离 |
| 日志/错误 | `LogOutputChannel` + `AppError`（code/hint/traceId）+ 脱敏（密钥/头/邮箱/家目录/查询参数）；`traceId` 仅在 `[A-Za-z0-9-]{1,64}` 时保留 |
| 设备/账号 | `deviceId` = 共享 `app_user.user_id`；`platform` 映射 `macOS`/`Windows`/`Linux`；会话级 `ideName=VSCode`/`ideVersion`；owner 谓词 `(owner_user_id = ? OR owner_user_id IS NULL)`；跨账号绑定受服务端 `DEVICE_001` 限制（撤销不删除，需求报告已起草）；v1 无本地删除（push `deleted=false`） |
| 本地门 | `pnpm run preflight` = worktree guard + compile + 隐私扫描（文件/变更行/提交/PR，失败只报位置）；`pnpm run test` 真实宿主；无 CI |

完整证据与已否决方案见本地 `.omp/design/p0-foundation/decisions.md`、`.omp/acceptance/p0-foundation/acceptance.md`（不提交）。

## P1 已决（2026-12-18，实测 + 独立评审 APPROVE）

> 来源：`src/storage/**` 实现与测试 + 独立逻辑/安全/实现评审 ｜ 最后确认：2026-12-18 ｜
> 详细领域文件见 [`domains/local-storage/`](domains/local-storage/meta.md)。

| 议题 | 决定 |
|---|---|
| 线程模型 | 单个 worker 线程持有唯一读写 `DatabaseSync`；`StorageClient` 状态机 RPC（new→initializing→ready→disposed；有界 1s shutdown；陈旧 worker 事件不影响新 worker） |
| RPC 安全 | 方法白名单 + 穷尽 switch；每方法运行时校验（own 键、拒绝原型键/数组、批次 ≤1000、长度/格式有界）；错误只序列化白名单字段（脱敏/截断、无 cause/stack/路径、SQLite errcode 静态映射）；反序列化不抛异常 |
| 事务/锁 | `BEGIN IMMEDIATE` 在 try 外；回滚错误只在非「no transaction is active」时关闭连接；原始错误始终重抛；写事务 3 次尝试（0/50/100ms worker 内等待）；耗尽 → `DATABASE_LOCKED`；UUID/时间在重试外生成 |
| Owner 隔离 | 读/写显式 `OwnerScope`（bound 谓词 `owner_user_id=? OR IS NULL`）；`markSynced`/`markDeleted` 仅 `BoundOwnerScope`；`markDeleted` 仅 clean 行；upsert 冲突仅 clean 且 owner 匹配；`listSessionsForExport` 专用未过滤；`findBySessionUuid` 未过滤仅 P7 |
| 账号切换 | `switchAccount` 单事务：NULL owner 归旧账号、dirty（含软删）标记 synced 并盖旧 owner、按 device 删游标；失败整体回滚 |
| 时间/范围 | 时间戳变体规范化为本地秒精度 `YYYY-MM-DDTHH:mm:ss`；亚秒折叠拒绝；重叠 `end_time>start AND start_time<end` 用索引前置 + 规范化字符串精确比较（无 julianday） |
| 游标 | 读写键 `(installationId, deviceId)`、读取/清理按 `device_id`；默认 MAX 单调；`overwrite` 删除同 device 其他行；`getLastSyncAt` 回退 `last_push_at` |
| 导入/同步原语 | `upsertSyncedSessions` 逐条跳过无效/守卫冲突并返回 `{applied,skipped}`；`importSessions` 任一非法整批拒绝（`{inserted,skipped}`）；`app_user` 单事务 + 重读杜绝并发竞态 |

## P2 已决（2026-12-18，两轮评审 + 真实宿主验证）

> 来源：`src/tracking/**`、`src/extension.ts` 实现与测试 ｜ 最后确认：2026-12-18 ｜ 详细领域文件见
> [`domains/tracking/`](domains/tracking/meta.md)。

| 议题 | 决定 |
|---|---|
| 激活 | `activationEvents` 增加 `onStartupFinished`；`activate()` 不 await 存储初始化，初始化失败只记一次 actionable 日志并禁用追踪 |
| 事件源 | 文档编辑（非空变化）、保存、活动编辑器切换、选区变化、窗口焦点变化；全部门控于聚焦窗口 + 活动编辑器文档 + `file` scheme + 可写 |
| 收口规则 | 空闲 tick / 失焦 / flush / deactivate 统一 `end = min(now, lastActivity + threshold)`；默认阈值 60 s 实时读设置；检查周期 5 s |
| 退化会话 | 秒精度下 start==end 直接丢弃（不写不重试）；存储层同样拒绝 |
| checkpoint | 30 s 周期；调用方持有 `sessionUuid`，存储按 UUID 更新同一行；时间传 epoch 毫秒由存储层转本地秒文本；`last_modified` 写为写入时刻；end 单调 |
| 失败处理 | 瞬时（`DATABASE_LOCKED`/`DATABASE_ERROR`/`UNKNOWN`）重试并限流日志；永久（`SESSION_CONFLICT`/`CONFIG_INVALID`/`IMPORT_INVALID`）丢弃；队列上限 64 并计数溢出；锁库提前结束重试回合 |
| 测试隔离 | Test 模式仅在 `CTT_TEST_DATABASE_PATH` 且规范化路径 != 共享库时创建 client；Production 忽略环境变量；Development 可 `CTT_DATABASE_PATH` |
| 生命周期 | 控制器与所有 Disposable 入 `context.subscriptions`；`deactivate()` 对初始化/收口/dispose 各 4 s 预算；`dispose()` 幂等 |
| 平台名 | `darwin→macOS` / `win32→Windows` / `linux→Linux`；`ideName=VSCode`，`ideVersion=vscode.version` |

## P4 已决（2026-12-18，三路独立评审 + 真实宿主验收）

> 来源：`src/ui/**`、`src/webview/**`、`src/stats/view-snapshot.ts` 实现与测试 ｜ 最后确认：2026-12-18 ｜
> 详细领域文件见 [`domains/ui/`](domains/ui/meta.md)。

| 议题 | 决定 |
|---|---|
| 状态栏 | 五个周期 + Current Project Only；单飞 + waiter 合同 + generation 丢弃 stale；周期边界用真实 epoch、RPC `nowMs` 用墙钟 ms；启动/设置/编辑器 debounce/边界/30 s/命令/菜单触发；dispose 清理 item/timers/listeners |
| 统计读取 | 新 RPC `computeStatsSummary(owner, nowMs, projectName?)` 与 `computeStatsViewSnapshot(...)`；`projectName` 严格 1..255 非控制字符、SQL 绑定精确过滤；面板经 `toViewSnapshot` 裁剪（分布 ≤12、`Other` 合并、总和守恒）并用严格 parser 校验 |
| Webview | 单例 `WebviewPanel`、每面板 128-bit base64url nonce、严格 CSP（`default-src 'none'`、仅本地 `dist/webview`）、精确键 fail-closed 消息；DOM API-only 渲染 + eslint 守卫；loading/empty/error/Retry 状态与键盘焦点 |
| 命令/菜单 | 5 个命令与 manifest 逐字对齐；静态菜单 id/action；settings 更新只允许 `statusBarPeriod`/`statusBarCurrentProjectOnly`，仅已有 workspace 覆盖时写 workspace，否则 Global；test 模式无数据库仅固定 disabled 文案 |
| 公开错误/tooltip | UI 永不转发原始 error/path/token；`projectPublicFailure` 固定英文文案（≤160）；tooltip 项目名走 `escapeMarkdownInline`（80 code point 上限），`MarkdownString.supportHtml=false/isTrusted=false` |
| 可访问性/布局 | 来源仅 `--vscode-*` 主题色；table `th scope=col/row`、周小时 cell `role=img`+`aria-label`、details 数据表、reduced-motion；grid `minmax(min(Xrem,100%),1fr)`、bar row 可换行、局部 overflow-x |
| 延后项 | `export` / `import` / `syncNow` 命令与状态栏同步入口延后到 P5/P7（不注册占位命令，主计划 P10 记录） |

## P9 已决（2026-12-19，独立评审 + 安装验收 APPROVE）

> 来源：`package.json`、`scripts/verify-vsix.sh`、`.omp/acceptance/p9-release/`、`.omp/design/p9-release/decisions.md` ｜
> 最后确认：2026-12-19 ｜ 详细验收见 `.omp/acceptance/p9-release/`（本地不提交）。

| 议题 | 决定 |
|---|---|
| VSIX 打包 | dev-only `@vscode/vsce` 4.1.1（锁定版本 + `pnpm-workspace.yaml` 放行 `@vscode/vsce-sign` postinstall）；`package:vsix = vsce package --no-dependencies`；VSIX 11 entries（`extension.vsixmanifest`、README/CHANGELOG/LICENSE、`dist/` 3 worker/extension + `dist/webview/{main.js,main.css}`），85,659 bytes |
| 内容/隐私门 | `verify:vsix` 脚本：文件名/版本匹配、unzip 清单白名单（无 src/out/node_modules/AI/日志）、PEM/令牌/家目录/IP/邮箱扫描（只报位置不回显） |
| 兼容性 | `engines.vscode ^1.137.0`；宿主套件 1.137.0 / 1.151.0 均 542 passing；扩展宿主零运行时 npm 依赖；webview 只见内联的 echarts（无原生模块）；Linux/Windows 未实机，VSIX 未签名 |
| 统计面板布局 | 年热力图 = 7 行（周一-first）+ 53 列 + 月/周标签 + 横向滚动；柱图 = 固定高度 HTML 柱 + 25% 网格线 + 节奏刻度（日 5 格/小时 3 格）；周热力图响应式单元（`clamp`）；图表/分布分区网格与主题 surface 卡片；发布证据 `.omp/acceptance/p9-release/screenshots/` |
| 发布门 | `master` 仅非 AI 提交（PR #22 rebase）；annotated tag `v0.11.0` 指向 `96420c1`；GitHub Release 附 master 提交构建的 VSIX（SHA-256 `a65ad9d0…3e437`） |
| 已知限制 | 隔离 `HOME` 验收环境无 macOS Keychain → API Key 不跨重启持久化（生产依赖 OS Keychain，单测覆盖 SecretStorage）；Marketplace/Open VSX 不发布 |

## 依赖变更记录

- P0：**零新增运行时依赖**。使用宿主内置 `node:sqlite` 与 `fetch`；`better-sqlite3`（Electron ABI/打包风险）、
  WASM SQLite（无文件锁协调）、ECharts 6.1.0 / Chart.js 4.6.3（体积/许可面）均被否决并记录理由。
- 用户偏好（2026-12-18）：依赖优先采用当前 LTS/稳定版本，避免陈旧依赖。
- **P10.5（2026-12-20）：新增 1 个运行时依赖 `echarts@^6.1.0`**（仅 webview 使用，esbuild 按需注册内联进 `dist/webview/main.js`，生产 546 KB / gzip 186 KB；离线无网络请求）。候选：echarts 6.1.0（与 ctt-web 同大版本、JetBrains 插件同为 ECharts；Apache-2.0；custom series 方形热力格 + 连续色阶 + tooltip + 动画）、Chart.js 4.x（无等价自定义系列/连续色阶）、手写 DOM（现方案，被用户否决为动效不足）。证据：`pnpm run compile`、`pnpm run compile-tests`、远端真实宿主套件 614 passing、`pnpm run package:vsix`（14 entries，≈277 KB）+ `pnpm run verify:vsix`（含 `THIRD-PARTY-NOTICES.txt` 校验）；决策见 `.omp/design/p10-stats-charts/decisions.md`（本地不提交）。
- P1：**零新增依赖**；`worker_threads`、`node:sqlite`、内置 esbuild 第二入口。
- 证据：`bash scripts/preflight.sh --test`（真实宿主 98 passing）、`.omp/acceptance/p1-storage/`（本地不提交）。
- P2：**零新增依赖**（`randomUUID`、`fs/promises`、`worker_threads` 均为内置）；证据 `bash scripts/preflight.sh --test`（真实宿主 153 passing）、`.omp/acceptance/p2-tracking/`。
- P4：**零新增依赖**（图表用原生 DOM/SVG/CSS，webview 用 esbuild browser IIFE）；证据 `pnpm run compile`、`bash scripts/preflight.sh --test`（真实宿主 285 passing，隐私扫描通过）、`.omp/acceptance/p4-ui/`。
- P9：**仅新增 devDependency `@vscode/vsce` 4.1.1**（打包工具，不进 VSIX；运行时依赖仍为零）；证据 `pnpm run verify:vsix`、`.omp/acceptance/p9-release/`。
