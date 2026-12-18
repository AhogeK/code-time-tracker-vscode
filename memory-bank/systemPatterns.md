# System Patterns

> 横切规范与架构模式。**领域专属判断不放这里**——见 `domains/README.md`（AGENTS.md §1）。

## 当前状态

P0–P8 已落地并合并：工程底座（v0.2.0）、共享 SQLite 存储（v0.3.0）、活动采集追踪（v0.4.1）、
本地统计（v0.5.1）、状态栏/命令/统计 Webview（v0.6.0）、导入导出（v0.7.0）、同步基础设施（v0.8.0）、
云同步引擎（v0.9.0）与可观测性/诊断（v0.10.0）。`src/extension.ts` 为薄入口，`src/common/`
（配置/密钥/日志/脱敏/诊断/错误/路径/平台/共享日期时间语法）、`src/storage/`、`src/tracking/`、
`src/stats/`、`src/ui/` 与 `src/webview/`、`src/language/`、`src/sync/`、`src/import-export/`、
本地门脚本均已实现并有测试。**P9 质量/打包/发布与 P10 候选仍待完成**——
下方宿主 API 模式是本仓库确立的强制约定（AGENTS.md §4）；尚未落地的部分在 `domains/` 与
`techContext.md`「已决 / 尚需细化」中跟踪，不要在未实现前预写模式。

### P0 已落地的横切模式

- **配置**：`src/common/config.ts` 从 `vscode.workspace.getConfiguration('codeTimeTracker')` 取值，
  用 `src/common/settings.ts` 纯函数校验/兜底；`onDidChangeSettings` 订阅变更，返回的
  `Disposable` 必须进 `context.subscriptions`。同步设置是 `application` 作用域，避免工作区设置重定向 API Key。
- **密钥**：`ApiKeyStore` 只读写 `context.secrets`，键 `codeTimeTracker.apiKey`；
  `globalState` 只放非密钥元数据（serverUserId/keyPrefix/静态错误码+traceId）。展示前缀 12 字符，
  不等于服务端 14 字符 `keyPrefix`。
- **日志与错误**：`createLogger(channel, { buffer?, now? })` 包装 `LogOutputChannel`（`{ log: true }`），
  所有行过 `redactSecrets` 并按需写入有界日志缓冲；`AppError` 带稳定 code、用户 hint、traceId；禁止
  `console.log` 作长期日志。新日志调用只写固定文本 + 计数/枚举/`errorLogTag(error)`（见 P8 模式）。
- **共享库**：`src/storage/database.ts` 只打开既有文件（缺库报 `DATABASE_NOT_FOUND`），不建表/迁移；
  默认忙等待 2000 ms，`isSqliteBusyError` 分类 `SQLITE_BUSY/LOCKED`；同步阻塞的 `DatabaseSync`
  由 P1 的 storage worker 独占（见下）。
- **本地门**：`pnpm run preflight` = worktree guard + compile + 隐私扫描（失败只报位置，不回显内容）；
  `pnpm run check-worktree` 单独检查主工作树分支；`--test` 在链接 worktree 内自动从主工作树 cwd 启动宿主测试。

### P4 已落地的 UI 模式

- **UI 分两层**：纯模型/协议（`status-bar-model`、`stats-provider`、`statistics-html`、`public-errors`、
  `webview/protocol`、`webview/render-model`、`stats/view-snapshot`）不 import `vscode` 可直接单测；
  宿主适配（`status-bar`、`commands`、`statistics-panel`、`current-project`、`extension`）负责 API/生命周期。
- **状态栏状态机**：`StatsProvider` 每次读先 `initialize()` 再 RPC；`StatusBarController` 以
  `generation` 丢弃被新触发取代的在飞结果，`refresh()` 的单飞队列只在非 stale run 应用后向所有
  waiters 返回该 run 的公开 failure；周期边界用真实 epoch 本地 `Date`，统计 RPC `nowMs` 用
  `toWallClockMs`；定时器 `unref()` + `dispose()` 清理。
- **Webview 安全模式**：单例 panel、每面板 nonce + 严格 CSP（`default-src 'none'`、仅本地
  `dist/webview` 资源）；扩展↔webview 仅精确键类型化消息，解析器 fail-closed；`toViewSnapshot`
  裁剪分布并严格校验（快照有界）；渲染只用 DOM API，eslint 禁止注入/导航危险 API；错误仅经
  `projectPublicFailure` 固定文案，tooltip 项目名走 `escapeMarkdownInline`。
- **命令/菜单**：静态 id/action 查表；settings 更新仅允许两键且按已有 workspace 覆盖决定写入目标；
  命令与菜单 Refresh 共用 `refreshStatisticsSurfaces`；`export/import/syncNow` 延后到 P5/P7，不占位。
- 细节与验收配方见 [`domains/ui/`](domains/ui/meta.md)。

### P8 已落地的可观测性模式

- **单一日志入口**：`createLogger` 脱敏后同时写 Output channel 与 `createLogBuffer`（默认 200 条、
  单条 ≤600 字符）；禁止记录项目名、路径、URL、key、邮箱、ID/UUID、请求/响应体；新调用点用
  `errorLogTag(error)`（仅校验后的 code + 安全 `traceId`/Error.name），不传原始错误对象。
- **脱敏边界**：`redactSecrets` 遮蔽 key/Authorization/Bearer/email/家目录/URL/标签化 ID/裸 UUID
  （独立 `traceId=<uuid>` 保留）；诊断与日志都再过一遍该函数。
- **诊断允许列表**：`buildDiagnosticsReport` 只输出版本/OS platform+release、存储与同步状态、校验后的
  本地时间、由 `publicMessageForCode` 派生的错误文案、最近 ≤100 条日志；16k 上限在脱敏后按（含截断
  标记）重渲染执行。
- **同步状态派生**：`describeSyncStatus` 从 `syncEnabled/bound/lastError` 派生五态，终态判定共用
  `src/sync/error-classification.ts`；状态栏 tooltip 的 `getSyncStatus` 与统计并行等待、异常降级、由
  generation/dispose 守卫；显式命令才弹错误通知，后台失败只进状态/日志。
- 细节与验收配方见 [`domains/ui/`](domains/ui/meta.md)。

### P3 已落地的统计模式

- **纯统计域无宿主依赖**：`src/stats/**`、`src/language/language-vocabulary.ts`、
  `src/common/local-date-time.ts` 不 import `vscode`；宿主值只在边界转墙钟 ms
  （`toWallClockMs(date)`），计算全部是纯函数。
- **共享日期时间语法**：存储写入的规范化与统计读取的解析共用 `parseLocalDateTimeParts`，
  接受同一批行（1–9 位小数截到 ms、日历校验）；不要另写第二个正则/校验。
- **worker 内快照**：`StorageClient.computeStatsSnapshot(owner, nowMs)` 在 storage worker 内执行
  紧凑投影查询 + 8 类视图；宿主不克隆全量行、不跑重计算；参数严格校验（`nowMs` 限制 1970..9999）。
- **三族口径**：merge 视图（summary/daily/streaks/weekHour/timeOfDay）先并集；accumulate 视图
  （language/project/hourly）按会话原始时长累加；average 分母按各视图定义（day/activeDays/
  weekday occurrences）；分布类 apportion 保证桶和等于截断 total。
- **有界计算**：weekHour 整周算术（整周块各格 +3600 s，尾部 ≤169 切片）、timeOfDay 整日批量、
  daily 零填充 ≤366 天；合并长区间不生成无界切片数组。
- **语言展示隔离**：服务端词表镜像不引用 VS Code 映射；展示映射只作用于 `lookup().kind === 'unknown'`
  且仅本地统计读取期生效，写入/同步保持原值。

### P2 已落地的追踪模式

- **纯状态机与宿主适配分离**：`src/tracking/tracker.ts` 不 import `vscode`（时间戳由调用方传入）；
  `src/tracking/controller.ts` 才注册宿主事件/定时器。业务状态机可被 fake-clock 直接单测。
- **门控即活动定义**：事件源只在「窗口聚焦 + 文档是活动编辑器文档 + `uri.scheme === 'file'` +
  非 untitled/closed + 文件可写」时计为活动；所有时间戳在事件回调顶部同步捕获，异步探测与写入
  进单一串行队列。
- **单条收口规则**：空闲 tick、失焦、flush、deactivate 都按 `end = min(now, lastActivity + threshold)`
  收口；30 s checkpoint 与最终写入共用 `sessionUuid`；秒精度退化会话直接丢弃。
- **持久化失败分类**：瞬时（`DATABASE_LOCKED`/`DATABASE_ERROR`/`UNKNOWN`）重试，永久（`SESSION_CONFLICT`/
  `CONFIG_INVALID`/`IMPORT_INVALID`）丢弃；待写队列有界（64）并计数溢出。
- **测试隔离 fail-closed**：`ExtensionMode.Test` 无专用 `CTT_TEST_DATABASE_PATH`（或规范化后等于共享库）
  时不创建 `StorageClient`；`Production` 忽略环境变量；`Development` 可显式覆盖。
- 细节见 [`domains/tracking/`](domains/tracking/meta.md)；持久化契约见 `domains/local-storage/`。

### P1 已落地的存储模式

- **worker 独占连接**：所有 `DatabaseSync` 访问在 `src/storage/worker.ts`（`dist/storage-worker.js`）；
  主线程只经 `StorageClient.initialize()` 与类型化 RPC 方法调用；禁止在扩展宿主主线程直接 new DatabaseSync。
- **单写事务**：仓储写操作走 `withWriteTransaction`（`BEGIN IMMEDIATE`、同步体、3 次 busy 重试、
  耗尽 `DATABASE_LOCKED`、原始错误不被掩盖）；不嵌套事务、不在事务体内 await。
- **owner 与守卫**：读方法显式 `OwnerScope`；同步写入 `BoundOwnerScope` 且带 clean/owner 守卫；
  `switchAccount` 原子完成认领/标记/清游标；导出用独立的 `listSessionsForExport`。
- **时间**：写库统一本地秒精度字符串；范围查询复用 `buildTimeRangeStatement`/`buildDirtyStatement`。
- 细节与故障处理见 [`domains/local-storage/`](domains/local-storage/meta.md)；该领域是存储层唯一权威。

## 扩展生命周期

```
activate(context)   → 注册命令/监听器，全部 Disposable 进 context.subscriptions
deactivate()        → 快速落盘已积累数据，立即返回（不等待网络、不做长任务）
```

- 入口 `src/extension.ts`（`main: ./dist/extension.js`）保持**精简**：只做装配，业务逻辑进独立模块
- 应用级状态由模块级单例持有；**禁止**把逻辑堆在 `activate()` 里
- 命令 ID 与 `package.json` 的 `contributes.commands` **必须逐字一致**（当前 5 个：
  `showLog` / `showStatistics` / `refreshStatistics` / `openSettings` / `statusBarMenu`；
  新增命令沿用 `code-time-tracker-vscode.<verb>` 并同步 `CONTRIBUTED_COMMAND_IDS`）

## Disposable 所有权

- 每一个 `Disposable`（命令、监听器、事件订阅、输出通道）都必须进 `context.subscriptions`，
  或用 `vscode.Disposable.from(...)` 把一组合并成单个可释放对象后再入 `subscriptions`
  （注意：`DisposableStore` 是 VS Code 内部实现，**不在**公开 API 中，`@types/vscode` 里搜不到）
- **禁止**裸注册：扩展停用/重载后残留的监听器会持续触发并持有闭包，是扩展拖慢宿主的主因
- 事件订阅必须可退订：`vscode.workspace.onDidChangeTextDocument(...)` 返回的 Disposable 不可丢弃

## 凭据存储

| 数据 | 位置 | 理由 |
|---|---|---|
| API Key、令牌 | `context.secrets`（`SecretStorage`） | 加密存储，不进 settings 文件 |
| 非敏感配置（服务器地址、同步间隔） | `workspace.getConfiguration()` / `contributes.configuration` | 用户可见可改 |

**红线**：密钥**禁止**写入 `settings.json`、`globalState`、日志或遥测。

## 日志与用户可见输出

- 长期日志：`vscode.window.createOutputChannel(name, { log: true })`（`LogOutputChannel`）,
  随 `context.subscriptions` 释放；分级用 `trace/debug/info/warn/error`
- 需用户立即知晓：`vscode.window.showInformationMessage` / `showWarningMessage` / `showErrorMessage`
- **禁止** `console.log` 作为长期日志——扩展宿主的 console 用户看不到，且无分级无时间戳
- 错误**不得静默吞掉**：至少记录到 OutputChannel；面向用户的失败要给可操作的提示

## 扩展宿主线程模型

宿主主线程负责 UI 与 API 调用，**阻塞它会让整个编辑器卡顿**。

- 禁止：同步文件 IO 循环（`fs.readFileSync` 遍历）、长 CPU 循环、`while` 轮询占满主线程
- 允许：`fs/promises` 异步 IO、`setTimeout` 分片处理、必要时 `worker_threads`（重活）
- 定期任务用 `setInterval` 时必须保存 handle 并在停用时 `clearInterval`

## 构建与模块形态

```
src/**.ts  --esbuild(node entries, cjs, external:vscode)-->  dist/extension.js + dist/storage-worker.js
src/webview/**.ts --esbuild(browser iife)------------------>  dist/webview/main.js + main.css
src/**.ts  --tsc -p . --outDir out-->                       out/**      (测试)
```
- `pnpm run check-types` 同时检查 host `tsconfig.json` 与 DOM 隔离的 `tsconfig.webview.json` 与
  `eslint src`；`pnpm run compile` 再跑双 esbuild。

- `vscode` 是 `external`，运行时由宿主注入，**不得**打包
- 源码用 ESM 语法（`import`/`export`）；产物为 CJS，由 esbuild 转换——两者不要混写 `require`
- **相对导入不要带 `.js` 后缀**：`package.json` 没有 `"type": "module"`，本项目在 `module: Node16`
  下按 CommonJS 解析，带后缀与不带后缀都能编译（已实测）。约定统一用**不带后缀**的形式，
  与脚手架现有写法（`src/test/extension.test.ts` 的 `'../../extension'`）一致
- 生产构建走 `pnpm run package`（`--production` → minify、无 sourcemap）

## 命名与文件组织

| 类别 | 约定 | 示例 |
|---|---|---|
| 文件 | `kebab-case.ts` | `session-tracker.ts` |
| 类型 / 类 / 接口 | `PascalCase` | `CodingSession` |
| 函数 / 变量 | `camelCase` | `startTracking` |
| 常量 | `UPPER_SNAKE_CASE` | `DEFAULT_IDLE_TIMEOUT_MS` |
| 测试 | 与被测文件同名 | `session-tracker.test.ts` |
| 测试描述 | `shouldX whenY` | `should split session when idle exceeds timeout` |

类型优先 `interface`（可扩展对象）/ `type`（联合、映射、工具类型）；
禁止 `any`（用 `unknown` + 收窄）；`switch` 对联合类型必须穷尽，用 `never` 兜底。

## 测试分层

| 层 | 工具 | 适用范围 |
|---|---|---|
| 纯逻辑单元 | Mocha 直接跑（不启宿主） | 会话切分、时长计算、序列化、mapper |
| 宿主集成 | `@vscode/test-cli` + `@vscode/test-electron` | 命令注册、配置读取、SecretStorage、事件订阅 |

纯逻辑必须与 `vscode` 模块**解耦**（不 import `vscode`），否则被迫走重量级宿主测试。
当前已有大量纯逻辑单测与真实宿主测试（`src/test/*.test.ts`，285 passing；含 100k 行统计基准）。

## 架构层：体系与链路

**四个系统，一个后端。** 本仓库是体系中的**第三个客户端**。

```
                    ┌──────────────────────────┐
   JetBrains ──────▶│                          │
   (code-time-tracker)   ctt-server            │
                    │  · 唯一后端              │
   VS Code ────────▶│  · 唯一会话写入方        │
   (本仓库)         │  · 统计口径裁决者        │
                    │                          │
   Web ────────────▶│                          │      读
   (ctt-web)        └──────────────────────────┘ ◀──────
```

### 数据流：读写分离（这是本仓库最重要的一张图）

| 方向 | 路径 | 谁主导 | 本仓库对应 |
|---|---|---|---|
| **写** | 本地采集 → `POST /sync/push` → ctt-server | 客户端推送，**服务端裁决冲突** | [`sync-client`](domains/sync-client/meta.md) |
| **读** | ctt-server `/api/v1/stats/**` → 展示 | **服务端拥有语义** | [`server-api`](domains/server-api/meta.md) |
| 本地 | 本地 SQLite → 本地统计视图 | 本仓库自己算（P3 已落地，worker 内计算） | 与插件端**同一份库**；本地近似、服务端权威 |

**关键推论**：写入路径（`sync-client`）只负责把事实送达；**任何聚合值的语义都不由客户端决定**。
在客户端「重算一遍再显示」是与服务端漂移的稳定来源。

### 归属与影响面

| 问题 | 答案 |
|---|---|
| 谁拥有 `coding_sessions`？ | ctt-server 是**唯一写入方**；本地库是副本 + 离线缓冲 |
| 谁决定「时长」怎么算？ | 服务端 `StatsCalculator`；插件端定义显示语义，服务端为 tie-breaker |
| 谁决定本地库 schema？ | **`../code-time-tracker` 独占**——本插件不迁移、不加列、不改约束 |
| 本地库存什么？ | **原生值**；**语言名**归一化一律推到展示时，写入时不做转换 |
| 改本仓库会影响谁？ | 只影响本扩展与本地库；跨端影响必须走需求报告（§3） |
| 哪些系统本仓库**只读**？ | `../ctt-server`、`../ctt-web`、`../code-time-tracker` 全部 |

### 本地库的三条纪律（共用同一个文件带来的）

1. **schema 变更权归插件端独占。** 本插件**不得**执行迁移、新增列或改约束。
   需要新列 → 走需求报告给插件端（§3）。**两端各自迁移 = schema 漂移**，
   代价是两个 IDE 读到对方的库时**崩溃或静默丢数据**。
2. **只存原生值，语言名归一化在展示时做。** 写入时归一化会让原始事实不可恢复，
   并与服务端的归一化结果打架（例：`language` 存 `document.languageId` 原值，
   展示时才映射成可读名）。
   **本地统计查询需要一份内置词表**才能合桶（否则本地与网页数字对不上）——
   已置于 `src/language/vocabulary.json`，规格见
   [`domains/server-api/references.md`](domains/server-api/references.md)「语言词表」。
   先例：插件端在 `StatsRepository` 查询期调用 `LanguageVocabulary.normalize()`。

   **该 JSON 是「金标准副本」**：哈希测试钉的是源文件本身。`tsc` / esbuild 都会**重新
   序列化**它，所以构建产物与源文件**不等长**——「逐字节一致」只对仓库内的文件成立。
3. **按 SQLite 锁语义设计并发。** 两个 IDE 可能同时打开同一文件。实测共享库为 `delete`
   journal 模式，**不切换 WAL**；用 `timeout` 忙等待 + 短事务 + `SQLITE_BUSY/LOCKED` 分类重试，
   P1 把同步数据库操作放到扩展宿主主线程之外。

### 三条不可越界的约束

1. **契约以 ctt-server 源码为准**，不以文档措辞为准（文档已发现 8 处与源码不一致）
2. **统计语义由服务端裁决**（plugin parity）；本仓库**不定义**口径，分歧时服务端正确
3. **关联项目只读**（§3）；需要契约变更时写需求报告，**不跨仓库改动**

事实回源规则见 [`domains/README.md`](domains/README.md)「事实回源」；此处不重复（§1）。
