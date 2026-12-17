# code-time-tracker-vscode 开发计划

> **本文件的分工**（与 ctt-server 计划一致，避免日后混用）：
>
> - `.plans/` —— 规划、阶段计划、交付记录、归档；**人机共读，中文**（本文件）
> - `docs/` —— 面向使用者的项目文档，英文（本项目尚未建立 `docs/`，功能稳定后按需建立）
> - `memory-bank/` —— AI 自用的记忆、领域知识与事实来源
> - `README.md` / `CHANGELOG.md` —— 面向开源用户的英文文档
>
> 本计划以 `ctt-server` 的 `.plans/ctt-server-development-plan.md` 的结构为模板，以
> `../code-time-tracker`（JetBrains 插件，当前基线 v0.22.2）的已实现能力为功能参照，
> 并结合本仓库已有的 `memory-bank/` 契约与 VS Code 宿主约束定制。
>
> **怎么读**：
>
> - 阶段部分按 P0 → P9 组织：**目标 → 前置与边界 → 任务 → 交付物 → 验收**；完成一个阶段后在
>   标题与任务框回填，写清交付物、验证证据、边界/未执行项与重访触发，不把「配置已写」当作「已经验证」。
> - 行序表达默认推进顺序，不是强制串行：写集不重叠且验收不依赖尚未完成行的任务可以并行；
>   验收只引用该行**真实前置**已经产出的证据，不能用下游产物自证。
> - 当前仓库没有 CI；本地门是 `pnpm run compile`（tsc + eslint + esbuild）与相关测试，
>   宿主测试使用 `pnpm run test`。不要写「develop PR CI 全绿」；若将来接入 CI，只在 master/手动触发，
>   不拖慢 develop。
> - 版本号以 `package.json` 的 `version` 为唯一来源；本文件只记录到版本，不复述发布流程。
> - `.plans/` 只在 `develop` 提交，禁止进入 `master`；`.omp/` 仍是 AI 工作产物目录且不提交。
>
> | 能力面 | 计划节 | 状态 | 最近一次变更 |
> |---|---|---|---|
> | 工程底座、依赖选型与扩展契约 | P0 | 🚧 脚手架/构建/词表/知识库已落地；依赖与身份决策待完成 | 2026-12-18 |
> | 共享 SQLite 存储层 | P1 | ⬜ 未开始 | — |
> | 活动采集、空闲检测与会话切分 | P2 | ⬜ 未开始 | — |
> | 本地统计聚合 | P3 | ⬜ 未开始 | — |
> | 状态栏、命令与统计视图 | P4 | ⬜ 未开始 | — |
> | 导入/导出与数据保全 | P5 | ⬜ 未开始 | — |
> | 同步基础设施（配置/凭据/HTTP/设备） | P6 | ⬜ 未开始 | — |
> | 云同步主流程与调度 | P7 | ⬜ 未开始 | — |
> | 可观测性、隐私与诊断 | P8 | ⬜ 未开始 | — |
> | 质量矩阵、打包发布与兼容性收口 | P9 | ⬜ 未开始 | — |
> | 候选后续（单独评估） | P10 | ⬜ 未开始 | — |

## 🗺️ 计划总览

```plantuml
@startmindmap
* code-time-tracker-vscode 开发计划
** P0 工程底座 🚧
*** 脚手架与构建链
*** 依赖选型与宿主验证
*** 配置/日志/错误模型
*** 路径、设备身份与契约
** P1 共享 SQLite 存储 ⬜
*** schema 只读契约与兼容检查
*** 连接/事务/并发
*** 会话与游标仓储
** P2 活动采集与追踪 ⬜
*** VS Code 事件采集
*** 空闲与会话切分
*** 生命周期与崩溃恢复
** P3 本地统计聚合 ⬜
*** 并集语义与时间边界
*** 8 类视图数据
*** 语言词表展示归一
*** 性能与黄金 fixture
** P4 UI 与命令 ⬜
*** 状态栏 Today/Week/Month/Year
*** 统计视图 webview
*** 主题/无障碍/安全
** P5 导入导出 ⬜
*** 插件兼容 JSON
*** 去重与事务
*** 文件对话框与错误报告
** P6 同步基础设施 ⬜
*** API Key 与 SecretStorage
*** HTTP/错误/退避
*** 设备注册与自愈
** P7 云同步引擎 ⬜
*** pull/push/游标/LWW
*** 分页/批量/重放/gzip
*** 调度/账号隔离/生命周期
** P8 可观测性与隐私 ⬜
*** OutputChannel 与脱敏
*** 同步状态与诊断
*** 隐私边界验证
** P9 质量与发布 ⬜
*** 测试矩阵与性能基线
*** 宿主实机验收
*** VSIX 打包与兼容性
*** 文档/版本/发布记录
** P10 候选后续 ⬜
*** 多窗口/远程工作区
*** 备份与恢复增强
*** 可选统计增强
@endmindmap
```

## 🎯 项目定位

`code-time-tracker-vscode` 是 Code Time Tracker (CTT) 体系的**第三个客户端**：

- **本仓库**：VS Code 扩展，自动记录 VS Code 内的编码活动，提供本地统计、状态栏和可选云同步。
- **共享后端**：`../ctt-server` —— 唯一会话写入方、统计口径裁决者、设备与账号注册中心。
- **共享看板**：`../ctt-web` —— 账号、统计展示、API Key 创建入口。
- **参考客户端**：`../code-time-tracker` —— JetBrains 插件，功能与统计口径参照；本地 SQLite schema
  的唯一管理员；其 `memory-bank/` 与源码只读参考。

### 产品范围与边界

**交付目标**：用户安装 VS Code 扩展后无需手动操作即可记录编码时长；本地有完整统计视图与状态栏；
可选择性地连接自托管 ctt-server，与 JetBrains 插件、Web 看板共享同一账号下的数据。

**本仓库负责**：

- VS Code 宿主内的活动采集、空闲检测、会话切分与本地持久化；
- 共享 SQLite 的**读写客户端**（不拥有 schema）；
- 本地统计查询与展示（显式标为本地近似）；
- 导入/导出与 JetBrains 插件兼容的 JSON；
- 可选云同步（API Key 认证、设备注册、pull/push、游标、失败重试）；
- VS Code 扩展生命周期、设置、命令、状态栏、Webview 与用户诊断。

**本仓库不负责 / 不做**：

- 不修改 `ctt-server`、`ctt-web`、`code-time-tracker` 的任何文件；契约缺口写需求报告；
- 不迁移、不改列、不改约束、不建新表；本地 SQLite schema 由 `../code-time-tracker` 独占管理；
- 不在本地定义统计业务规则；本地统计是近似实现，服务端统计是权威（plugin parity）；
- 不实现用户注册/登录/OAuth；同步使用用户在 ctt-web 或服务端创建的 API Key；
- 不采集 OS 级全局键鼠，不采集 VS Code 窗口外的活动，不做遥测或静默上传；
- 不把本地库中的原始语言值改写为规范名；上报始终发送 `document.languageId` 原值。

### 关键项目约束（详见 `memory-bank/`）

| 约束 | 事实与依据 |
|---|---|
| 共享 SQLite | 与 JetBrains 插件共用 `~/.config/code-time-tracker/coding_data.db`（Windows 为 `%APPDATA%\code-time-tracker\`）；schema 归插件独占 |
| 会话身份 | `session_uuid` 是跨端身份；`origin_device_id` 永不重写；`clientVersion` 每次本地修改递增 |
| 语言字段 | 存储/上报原样 `document.languageId`；本地统计展示时才用内置 v2 词表归一；词表是服务端逐字节副本 |
| 统计语义 | 重叠区间必须并集（`mergeIntervals`），先合并再按天/小时切片；merge/accumulate/average 不可互比 |
| 同步协议 | pull → push → pull；游标只由 pull 响应推进；push 响应的 `nextCursor` 不得当 pull 起点 |
| 设备 | 未注册/被吊销的 `404 COMMON_002` 通过重注册同一 `deviceId` 自愈；`ideName` 用 `VSCode` |
| 错误信封 | 成功 `RestApiResponse`，错误可能 `code` 在 `$.code` 或 `$.data.code`；`null` 字段省略 |
| 时区 | 服务端统计参数 `timezoneOffset` 是 UTC 以东分钟数；本地统计按本机时区，ISO 周一为周起点 |

## 🏗️ 架构基线（先想清楚再写代码）

```text
src/
├── extension.ts              # activate/deactivate：只做装配与 disposables，不放业务逻辑
├── common/                   # 错误类型、时间/日期、日志脱敏、命名、平台信息
├── tracking/                 # 活动事件、空闲检测、会话状态机、生命周期 flush
├── storage/                  # 共享 SQLite 连接、事务、schema 契约检查、仓储
├── stats/                    # 纯统计计算（不依赖 vscode），并集/切片/词表归一
├── sync/                     # API Key、HTTP、设备注册、pull/push、游标、调度
├── ui/                       # 状态栏、命令、设置、通知、Webview bridge
├── webview/                  # 仅受控的脚本/样式/图表资产（打包进 dist 或随扩展发布）
└── test/                     # 纯逻辑测试 + 宿主集成测试
```

**数据流**：

```text
VS Code events ──▶ tracking（内存中的活动会话）
                        │ flush/checkpoint（不是每次按键写库）
                        ▼
                 storage（共享 SQLite；会话/游标/用户）
                        │                    ▲
                        ▼                    │
                 stats（只读查询/聚合）       │ sync（pull 应用 / push 去脏）
                        │                    │
                        ▼                    ▼
                 ui（状态栏 / Webview）   ctt-server（可选）
```

**必须冻结的边界**：

- `tracking` 只产生会话事实，不计算服务端统计口径；`stats` 是纯函数，不直接读取 `vscode` API；
- `storage` 是唯一 SQLite 入口；同步和统计不得各自写 SQL；
- `sync` 不渲染 UI、不直接改状态栏；`ui` 不直接调用 HTTP；
- 扩展入口只做依赖装配；所有监听器、定时器、Webview、命令、Timer 必须进 `context.subscriptions`
  或显式 `dispose`；
- 任何 JSON 响应、文件、日志进入代码前先按契约做类型收窄，不用 `any`。

## P0：工程底座、依赖选型与扩展契约 🚧

**目标**：把脚手架钉成可长期开发、可验证、可在 VS Code 真实宿主运行的基础；把不确定的依赖和
身份/路径契约先通过实测定下来，避免后续追踪、存储、同步各写一套。

**前置：** 无。

**任务：**

- [x] 保留 TypeScript `strict`、ESLint、esbuild CJS、Mocha + `@vscode/test-cli` 脚手架；扩展入口只有
  激活/停用与命令注册，保持薄入口。
- [x] 内置语言词表 `src/language/vocabulary.json`（v2；sha256/大小/842/489/76 测试已在仓库）；
  词表是只读数据资产，不在运行期改写。
- [x] AI 架构与项目记忆已落地：`AGENTS.md` §0–§8、`memory-bank/` 五件套领域、`index.yaml` 定位层；
  本计划是后续阶段的唯一计划账本。
- [ ] P0.1 **宿主基线实测**：在目标 VS Code `^1.137.0` 的 Extension Development Host 中运行现有
  `pnpm run test` 与最小激活冒烟；记录 Node/宿主版本、启动时间与失败样例到 `.omp/notes/<topic>/`。
- [ ] P0.2 **SQLite 接入选型**（前置决策，必须独立评审）：对比 `node:sqlite`、`better-sqlite3`、WASM
  SQLite；实测目标 VS Code 宿主 Node 版本、原生模块 ABI/打包/安装、跨平台支持、事务与并发行为；
  选择后记录在 `memory-bank/techContext.md`，不把未验证的 SQLite 依赖直接引入生产代码。
- [ ] P0.3 **HTTP/JSON/图表依赖选型**：优先评估宿主内置 `fetch`/Undici/Node 内置能力；确认超时、
  gzip、代理、重定向与 429 处理；Webview 图表评估离线打包（ECharts 版本/许可证/体积）或最小图表方案；
  每个引入的依赖给出目的、候选、影响与替代，重大依赖走独立评审。
- [ ] P0.4 **配置与 Secret 契约**：在 `package.json` `contributes.configuration` 定义非敏感设置
  （同步开关、服务器地址、同步间隔、空闲阈值、状态栏周期等）；API Key 只进 `context.secrets`；
  配置变更事件与默认值有测试。禁止把 Key 写进 `settings.json`/`globalState`/日志。
- [ ] P0.5 **日志与错误模型**：`LogOutputChannel`、统一错误类型、用户可见错误文案、脱敏规则（API Key、
  Authorization、email、token）；同步错误保留服务端 `traceId`；禁止 `console.log` 作为长期日志。
- [ ] P0.6 **共享路径与数据库契约**：核对 `../code-time-tracker` 的 `PathUtils.kt` 与 `MigrationManager.kt`，
  定义跨平台数据库路径、缺失/旧 schema 的失败策略（不得自行建表或迁移；给用户可行动提示）；
  验证 `coding_sessions`/`app_user`/`sync_cursor` 列与类型。
- [ ] P0.7 **身份、账号隔离与本地删除契约**：从当前 `../ctt-server` 源码与 `../code-time-tracker`
  回源设备注册、`SyncSessionDto`/`SyncChangeDto`（含可选会话级 `ideName`/`ideVersion`）与 `app_user`
  语义；决定 VS Code 的安装级 `deviceId` 生成/复用与持久化位置（以服务端当前契约和共享安装身份为准，
  不为每个 IDE 随机生成冲突 ID）、`ideName=VSCode`、`ideVersion`/`appVersion` 来源；
  同时决定并记录 **owner 过滤/账号切换** 与 **本地删除是否参与同步**（需参考实现证据、用户确认
  （如为产品取舍）与独立评审，写入 `sync-client`/`server-api` 领域）。P1/P3/P5/P7 只消费该决策，
  不得各自另立规则。
- [ ] P0.8 **本地门与工作区卫生**：确定并落地 `scripts/check-worktree.sh` / `scripts/preflight.sh`
  （如采用），接入 `pnpm run compile`、相关测试与隐私检查；不引入付费 CI；不把临时文件写入仓库。
- [ ] P0.9 **阶段收口**：补 `memory-bank/techContext.md` 已决项、`systemPatterns.md` 模块边界、
  `activeContext.md` 变化；版本号按变更类型推进（纯文档不 bump）；必须留下可复核命令输出。

**交付物：**

| 类型 | 交付物 |
|---|---|
| 决策记录 | SQLite/HTTP/图表选型结论与证据（`memory-bank/techContext.md`） |
| 契约 | 共享路径、缺失 schema 行为、身份/账号隔离/删除策略与 `ideName` 约定 |
| 代码底座 | 配置 schema、Secret 访问边界、日志/错误类型、最小模块目录 |
| 门禁 | `pnpm run compile`、宿主冒烟、可选 preflight 脚本 |

**验收：**

1. 目标 VS Code 宿主中可激活扩展；`pnpm run compile` 与最小 `pnpm run test` 有真实输出。
2. SQLite 选型在目标宿主完成实测（不是只靠文档）；记录包体/ABI/并发结论。
3. 配置变更不会泄漏密钥；日志/错误类型覆盖脱敏样例测试。
4. 共享路径与缺失 schema 的行为有明确实现与测试/演示；没有自行创建或迁移 schema。
5. 任一未决项有 owner、证据和阻塞条件；不把「待评估」写成已完成。

## P1：共享 SQLite 存储层 ⬜

**目标**：在不拥有 schema 的前提下，稳定读写与 JetBrains 插件共用的 SQLite 数据库，并保证已有用户数据、
并发 IDE 写入和服务端同步游标不被破坏。

**前置：** P0.6/P0.7/P0.2 完成。

**任务：**

- [ ] P1.1 **schema 契约核对**：从 `../code-time-tracker/.../MigrationManager.kt` 逐列核对
  `coding_sessions`（含 `owner_user_id`、`ide_version`）、`app_user`、`sync_cursor` 与四个索引；
  建立只读 schema 测试 fixture（不复制建表 SQL 作为可迁移实现）。
- [ ] P1.2 **连接与事务**：打开共享文件（只读写必要表，不创建/迁移）；设置 busy timeout / 并发策略；
  写操作使用事务；处理数据库不存在、表缺失、只读锁、磁盘错误并向 UI 返回可行动错误。
- [ ] P1.3 **会话仓储**：按 `session_uuid` upsert/insert、按时间范围读取、按 `is_synced` 读取 dirty、
  标记同步状态、owner 过滤、删除/墓碑语义（与产品决策一致）；时间格式与插件一致
  （ISO local date-time 字符串，写入前校验 `end_time > start_time`，不写入退化行）。
- [ ] P1.4 **游标与用户仓储**：`sync_cursor` 按 `(user_id, device_id)` 读写，游标只能单调推进；
  账号切换时按约定清空；`app_user` 读取/初始化边界与本地删除/墓碑语义遵循 P0.7 决策；不得写入不存在的列。
- [ ] P1.5 **并发与迁移安全测试**：两个连接/进程同时写、锁等待、重试、事务回滚、旧数据库缺列/缺表、
  空库、已有 1.9MB 真实结构 fixture；不执行任何 schema 变更。验证与 JetBrains 插件共享文件时不会破坏其数据。
- [ ] P1.6 **性能基线**：用合成 100k 会话数据测量范围查询、dirty 查询、统计查询；确认索引命中与
  查询耗时基线，避免在扩展宿主主线程做同步长查询；结果写入 `.omp/acceptance/` 或领域 practices。
- [ ] P1.7 **阶段收口**：仓储测试、concurrency 测试、错误路径测试全绿；更新领域知识
  （建议新增 `local-storage` 五件套或将约定落入 `systemPatterns.md`）。

**交付物：**

| 类型 | 交付物 |
|---|---|
| 存储 | `storage/` 连接管理、事务、schema 检查、`SessionRepository`、`SyncCursorRepository` |
| 测试 | 空库/已有数据/并发/锁/缺失列/事务回滚/退化行测试 |
| 领域 | 共享 SQLite 契约、写入不变量、失败与重试策略 |

**验收：**

1. 同一数据库在 JetBrains 插件创建的 schema 上可读写；本扩展不执行任何建表/加列/迁移 SQL。
2. 写入的会话满足 `session_uuid` 唯一、时间格式与插件一致、`end_time > start_time`；
   空集合与并发场景测试通过。
3. 两个连接同时写时数据不丢、不静默失败；锁超时/数据库缺失给用户可操作错误。
4. 100k 行基准的查询结果与耗时记录在案；扩展主线程不被同步长查询阻塞。

## P2：活动采集、空闲检测与会话切分 ⬜

**目标**：把 VS Code 内的活动转换成可持久化的 `coding_sessions` 行，语义与 JetBrains 插件对齐，
但使用 VS Code 可用的宿主事件，绝不采集窗口外的键鼠。

**前置：** P1 完成；P0.7 身份契约完成。

**任务：**

- [ ] P2.1 **采集事件模型**：注册 `onDidChangeTextDocument`（只有非空内容变化算活动）、
  `onDidChangeActiveTextEditor`、`onDidChangeWindowState`、`onDidSaveTextDocument` 等事件；
  过滤 untitled/只读/虚拟/非本地文件；窗口失焦不累计活动；所有监听器进 `subscriptions`。
  写清「什么是活动、什么不是」并加事件 fixture 测试。
- [ ] P2.2 **追踪状态机**：按项目（workspace folder/path，按项目名映射）与原始语言
  `document.languageId` 维护当前会话；项目/语言切换按参考语义暂停并落盘；`sessionUuid` 使用 UUID；
  `userId`、`platform`、`ideName=VSCode`、`ideVersion`、`startTime`/`endTime`/`lastModified` 与 P1 契约一致。
- [ ] P2.3 **空闲与切分**：空闲阈值默认 60s（设置可覆盖），检查周期约 5s；空闲时把 `endTime`
  落在 `lastActivity + threshold`（与插件对齐）而不是空闲检测时刻；避免把空闲段计入；
  处理同一秒/极短会话、窗口失焦、编辑器切换、扩展停用。
- [ ] P2.4 **生命周期与 checkpoint**：`deactivate()` 不等待网络，快速 flush；处理 VS Code 窗口关闭、
  扩展宿主重启、异常崩溃的恢复策略（周期 checkpoint 或安全的事务 flush，二选一并实测）；
  不产生重复会话或丢失最后一个片段。
- [ ] P2.5 **项目与设置**：项目名提取、workspace 多根/无 workspace 的归属、忽略目录/文件规则（如启用）；
  设置变更即时生效且重启保持；不要阻塞 UI。
- [ ] P2.6 **测试与实机**：纯状态机用可注入时钟（fake clock）覆盖空闲、切换、跨午夜晚、崩溃恢复；
  宿主测试在真实 VS Code Extension Development Host 中编辑文件、切窗口、等待空闲，观察数据库新行；
  记录操作与结果到 `.omp/acceptance/`。

**交付物：**

| 类型 | 交付物 |
|---|---|
| 追踪 | `tracking/` 事件监听、状态机、idle scheduler、生命周期 flush |
| 契约 | 活动定义、会话切分边界、项目/语言归属规则、checkpoint 策略 |
| 测试 | fake-clock 单元测试 + 宿主 smoke + 实机验收记录 |

**验收：**

1. 在真实 VS Code 中编辑一个文件后，数据库新增会话行；`language` 精确等于 `document.languageId`
   （如 `typescript`，不做大小写/命名转换），`ide_name` 为 `VSCode`，`end_time > start_time`。
2. 空闲 ≥60s 后会话停止延长；窗口失焦不累计；重新活动开启新会话，不重复计费空闲段。
3. 语言或项目切换、扩展停用、窗口关闭、扩展宿主重启后没有重复或丢失会话；有可复核测试/日志。
4. 监听器、定时器全部可释放；卸载/重载扩展后无持续触发的后台任务。

## P3：本地统计聚合 ⬜

**目标**：在本地以与 JetBrains 插件相同的不变量计算统计视图，供状态栏和 Webview 使用；
明确标注本地近似与服务端权威的边界。

**前置：** P1/P2 完成。

**任务：**

- [ ] P3.1 **纯领域模型**：`CodingSession`、`TimeRange`、`Period`（Today/ThisWeek/ThisMonth/ThisYear）、
  ISO 周一、本机时区/本地日期；与 `vscode` 解耦，可独立单测。
- [ ] P3.2 **并集与切片不变量**：实现唯一 `mergeIntervals` / `calculateMergedDuration`；所有重叠区间先合并
  再统计；按天/小时切片先 merge 后 split；半开区间 `end_time > start AND start_time < end`；
  排除 `is_deleted = 1`；覆盖跨午夜、跨年、重叠窗口、空集合、退化区间。
- [ ] P3.3 **owner 过滤契约**：按 P0.7/P7.5 的账号隔离决策实现本地统计过滤
  （目标对齐参考插件：绑定账号后 `owner_user_id = 当前用户 OR owner_user_id IS NULL`；未绑定全量），
  所有仓储查询统一使用同一参数化实现；导出不受 owner 过滤。
- [ ] P3.4 **语言展示归一**：实现 `LanguageVocabulary` v2 读取与判定链（blank → nonLanguages → canonical/aliases →
  未知原样保留）；仅用于本地统计/展示聚合；写入 DB 与同步始终保留原始语言值；补 v2 哈希/悬空别名测试。
- [ ] P3.5 **统计视图数据**：实现 8 类数据与指标：summary（today/thisWeek/thisMonth/thisYear/total/日均）、
  yearly activity + streaks、recent 30 days（与参考插件 `RecentActivityDataProvider` 对齐）、
  daily-hour heatmap、overall hourly、language distribution、project distribution、time-of-day distribution；
  时段边界与累计/并集口径与领域文件一致。
- [ ] P3.6 **黄金 fixture 与边界测试**：用固定会话 fixture 覆盖每项统计的期望值；覆盖空库、单行、
  同语言多会话重叠、跨时区边界、闰年/月边界、非活跃日、单词/大小写语言、未知语言；与
  `../code-time-tracker` 的参考输出（人工核对 fixture）对照，不能只断言「不抛异常」。
- [ ] P3.7 **性能与查询计划**：对 100k 行模拟数据测各统计方法；目标在本地基准中交互查询不让 UI 卡死
  （记录实测 p95/耗时；如超基线先优化 SQL/索引使用，不改变 schema）。查询在后台执行。
- [ ] P3.8 **阶段收口**：新建 `stats` 领域五件套，或把统计不变量落进 `systemPatterns.md`；
  不引用本仓库不存在的领域名；写明 merge/accumulate/average 与本地近似边界。

**交付物：**

| 类型 | 交付物 |
|---|---|
| 纯领域 | `stats/` 时间工具、并集/切片、周期边界、LanguageVocabulary |
| 视图数据 | 8 类统计查询与类型化结果 |
| 测试 | 黄金 fixture、边界/空集合/重叠/词表测试、性能基线 |

**验收：**

1. 固定 fixture 的 summary、heatmap、streaks、hourly、week-hour、language/project/time-of-day 输出与口径一致；
   重叠会话不双计；各桶与总览的数学关系符合领域不变量。
2. 写入语言值不被归一化；本地展示的 `TypeScript`/`typescript` 合桶，未知值原样显示。
3. 空库、空关联、跨午夜/跨年、退化区间、owner 切换、未知语言均有测试通过。
4. 100k 行基准有记录，统计查询不在扩展宿主主线程重复阻塞。

## P4：状态栏、命令与统计视图 ⬜

**目标**：让用户在不打开外部工具的默认 VS Code 界面看到可信的本地状态，并提供可操作的命令入口。

**前置：** P2/P3 完成（P4 只消费 P3 数据与 P2 状态）。

**任务：**

- [ ] P4.1 **状态栏**：覆盖 `Total / Today / ThisWeek / ThisMonth / ThisYear` 五种显示选项（与参考插件对齐）、
  `Current Project Only` 范围开关与点击快捷菜单（周期/项目/设置/同步入口）；从数据库查询而非独立内存累计；
  与统计页同源；周期边界自动刷新；定时器/监听器可释放；如不做某项在 P10 明示取舍。
- [ ] P4.2 **命令与贡献点**：`code-time-tracker-vscode.showStatistics`、刷新、导出、导入、Sync Now、
  打开设置、状态栏快捷菜单；`package.json` `contributes.commands` 与代码逐字一致；命令失败给可操作提示，不沉默。
- [ ] P4.3 **统计面板/Webview**：选择并落地统计视图承载（WebviewPanel 或自定义编辑器），
  CSP + nonce、禁止远程脚本、只加载本地打包资源；主题/深色模式随 VS Code；图表至少覆盖 P3 的
  八类视图；空状态、加载、错误状态明确；不使用 `innerHTML` 拼接不可信数据。
- [ ] P4.4 **前端-扩展协议**：定义类型化消息（request/response/event），Webview 不直接读 SQLite；
  数据由扩展查询后按需传输；分页/缓存/节流；销毁时释放 listener 与资源；避免长 JSON 阻塞。
- [ ] P4.5 **可访问性与布局**：键盘导航、可读文本标签、颜色对比、窗口尺寸变化、高 DPI；
  状态栏/面板在窄宽度下不溢出；图表带文本/表格替代（至少关键数值可读）。
- [ ] P4.6 **宿主实机验收**：真实 Extension Development Host 打开统计面板，验证主题、缩放、
  数据刷新、命令入口、卸载清理；保存截图/操作记录到 `.omp/acceptance/`。

**交付物：**

| 类型 | 交付物 |
|---|---|
| UI | 状态栏 provider、命令注册、统计面板/Webview、主题与错误/空状态 |
| 资源 | 离线打包的图表脚本/样式（若有）、CSP 配置 |
| 测试 | 消息协议单测、数据装配测试、宿主 smoke 与截图验收 |

**验收：**

1. VS Code 启动并激活后状态栏显示四周期本地统计；数据与 P3 查询一致，跨周期自动更新。
2. 统计面板可从命令打开，八类图表/数值有真实数据，切主题、缩放、重开不泄漏 listener。
3. Webview CSP 生效，无远程加载；消息类型化，损坏消息不影响扩展；扩展停用后无残留 webview 定时器。
4. 实机操作记录可复核，状态栏/面板不阻塞编辑器主线程。

## P5：导入/导出与数据保全 ⬜

**目标**：提供与 JetBrains 插件兼容的 JSON 导入/导出，保证跨 IDE 数据可迁移、可去重且不丢数据。

**前置：** P1 完成（可与 P2/P3/P6 并行）。

**任务：**

- [ ] P5.1 **格式契约**：按 `../code-time-tracker` `DataExportImportService` 核对 `ExportData`/`ExportSession`
  （`exportVersion=1.0`、`exportTime`、`totalSessions`、sessions 字段含 `ideVersion` 可选）；
  保持字段名、ISO 本地时间格式、`sessionUuid` 去重键与插件兼容。
- [ ] P5.2 **导出**：命令/面板触发，支持可选时间范围；保存对话框取消不写文件；写入原子（临时文件→rename）；
  导出不施加 owner 过滤（本地保全）；不导出 API Key 或非会话隐私。
- [ ] P5.3 **导入**：读取文件、校验版本/结构/时间/必填字段；按 `sessionUuid` 去重；新增行
  `is_synced=0`（进入 dirty 队列）与 owner 归属按 P0.7/P7.5 契约；事务写入，坏行错误可读；不覆盖现有行。
- [ ] P5.4 **兼容与边界测试**：用 JetBrains 插件生成的样例 JSON、空文件、未知版本、非法 JSON、
  大量记录、重复 UUID、跨时区/跨午夜会话测试；验证导出→导入往返与去重结果。
- [ ] P5.5 **UI 与文档**：导入导出命令入口、进度/结果提示（导入/跳过/失败计数）、错误详情；
  更新 README/帮助（英文）；错误不吞。

**交付物：**

| 类型 | 交付物 |
|---|---|
| 服务 | `DataExportImportService`（或等价模块）、格式类型、原子写入 |
| UI | 导入/导出命令、文件对话框、结果提示 |
| 测试 | 插件样例兼容、重复/坏行/大文件/事务回滚测试 |

**验收：**

1. JetBrains 插件导出的样本 JSON 可被本扩展导入，字段与时间不丢；重复 UUID 跳过，不重复插入。
2. 本扩展导出的 JSON 可被参考插件格式接受（格式逐字段核对；如无法运行插件，使用固定契约 fixture 证明）。
3. 非法/未知版本/超大文件有可读错误，数据库保持原状（事务回滚）；取消对话框不产生文件。
4. 导出不含密钥、日志或非会话敏感字段。

## P6：同步基础设施 ⬜

**目标**：为可选云同步提供可信的认证、配置、传输和设备注册底座，不把任何业务规则硬编码进 HTTP 层。

**前置：** P0/P1 完成；P6 可与其他阶段并行，只要不重叠 `extension.ts` 写入（由主 agent 指定 owner）。

**任务：**

- [ ] P6.1 **API Key 与 SecretStorage**：设置页输入/粘贴 Key，保存到 `context.secrets`；仅展示前缀；
  可清除/解绑；Key 不进日志、不进 settings、不进 globalState；测试 SecretStorage 读写与清除。
- [ ] P6.2 **同步设置**：服务器地址（默认值需从部署/参考配置回源并允许覆盖，不能把 localhost 固化进发布包）、
  同步开关、间隔（默认 5 分钟，0 关闭）、手动同步、测试连接；配置变更重启保持并触发单飞调度。
- [ ] P6.3 **HTTP 边界**：统一客户端（base URL 带 `/ctt-server`、`Authorization: Bearer`、超时、gzip、
  JSON 解析、重定向/代理行为按 P0 决策）；错误解析同时接受 `$.code` 与 `$.data.code`；
  `401/403` 终态、`404 COMMON_002` 设备自愈、`429` 按 `Retry-After` 头→`retryAfter` 体→稍后；
  `null` 字段按 `undefined` 处理；错误响应保留 `traceId` 供展示/日志。
- [ ] P6.4 **设备身份与注册**：按 P0.7 决定的安装级 `deviceId` 与持久化位置；`POST /devices`
  幂等 upsert，字段含 `deviceId`、`deviceName`（机器名，≤255）、`platform`（≤50）、`ideName=VSCode`
  （≤100）、`ideVersion`（≤50）、`appVersion`（≤50）；`GET /users/me` 取账号归属；
  404 设备未知/吊销时重新注册同一 `deviceId`；注册失败不清空本地数据。
- [ ] P6.5 **同步状态契约**：`serverUserId`、账号绑定状态、上次同步时间/错误；持久化归属与游标键
  与 P1 一致；账号切换/解绑的状态清理行为写入领域文档并测试。
- [ ] P6.6 **契约测试**：用本地 mock HTTP / 服务端 fixture 覆盖成功信封、双错误体、429 双信号、
  gzip、缺失字段、404 设备自愈、401/403 终态、超时/网络错误、设备注册 `deviceName` 长度/缺省；不写生产服务。

**交付物：**

| 类型 | 交付物 |
|---|---|
| 配置/凭据 | 同步设置 schema、SecretStorage 访问层、设置 UI |
| 传输 | HTTP client、错误映射、重试/退避、响应类型 |
| 设备 | `DeviceMetadata`、注册/自愈、`/users/me` 账号解析 |
| 测试 | HTTP/错误/凭据/设备注册 fixture 测试 |

**验收：**

1. 测试连接对可达与不可达/认证失败有清晰结果；Key 不出现在任何配置/日志/数据库字段中。
2. 首次绑定注册设备；重复绑定幂等；服务端报告设备吊销（404 COMMON_002）可重注册同一 `deviceId` 自愈。
3. 错误响应两种 `code` 路径、429 双信号、`non_null` 缺失字段、gzip 均有测试；终态 401/403 不无限重试。
4. 设置重启保持，默认服务器地址不含 localhost（除非用户显式设置）；未绑定/关闭时不发请求。

## P7：云同步主流程、调度与账号隔离 ⬜

**目标**：把本地 dirty 会话安全推送到 ctt-server，并把服务端权威状态拉回共享 SQLite；在失败、
分页、设备吊销、账号切换和扩展生命周期下保持收敛与幂等。

**前置：** P1/P2/P6 完成；`sync-client` 领域文件与 ctt-server 最新源码已回源核对。

**任务：**

- [ ] P7.1 **DTO 与映射**：按 ctt-server 当前源码核对 `SyncSessionDto`/`SyncChangeDto`：
  `ideName`/`ideVersion` 为**可选会话级字段**（服务端已支持，旧客户端缺省回退设备注册信息），
  `replayFromChangeId` 支持版本兼容；时间显式 UTC ISO-8601；本地原始 language 不改写；
  `clientVersion`/`clientModifiedAt` 在本地修改时递增/更新；`deleted` 按 P0.7 的本地删除策略；
  字段缺省按 `undefined` 处理。
- [ ] P7.2 **同步循环**：实现单飞 `syncOnce`：pull（分页循环 `hasMore`、应用成功后持久化游标）→
  push（dirty 分批，参考 500/批，整批原子语义）→ 收敛 pull；**pull 游标只取 pull 响应的
  nextCursor，绝不使用 push 的 nextCursor**；push 2xx 后清 dirty，失败保留；pull 应用失败保持旧游标；
  支持服务端 `replayFromChangeId`（旧服务端 400 时按参考策略降级并记录，不永久丢失失败页）。
- [ ] P7.3 **应用算法**：实现五种 pull 结局（创建/覆盖干净本地/跳过 dirty/软删干净/保留 dirty）；
  `sessionUuid` 唯一；`origin_device_id` 不被覆盖；未识别字段兼容；本地 dirty 不被覆盖；
  服务端删除/墓碑不产生「删了又回来」；与服务器 LWW 不重复实现客户端合并。
- [ ] P7.4 **调度与生命周期**：默认 5 分钟定时（0 关闭）、手动 Sync Now、权限/项目变化或生命周期
  flush 触发；后台单线程/异步，不阻塞 UI；`deactivate` 只落盘不等待网络；重叠触发被单飞吞掉；
  失败状态/错误分类可见；429/网络/5xx 退避；终态认证错误提示重新配置 Key。
- [ ] P7.5 **账号隔离与切换**：按 P0.7 决策实现并测试账号切换：清空/按账号隔离游标、旧账号 dirty 不推向新账号
  （按参考实现策略：旧数据保留本地、标记已同步或等价方案，必须与 P0 决策一致）、
  `owner_user_id` 统计过滤、解绑行为；不把不同账号数据混算；所有选择记入领域文件。
- [ ] P7.6 **设备自愈与重试**：404 COMMON_002 重新注册同一 `deviceId` 后重试当前操作；不换 UUID；
  401/403 停止；429 双信号；push 分块失败返回明确状态；重试幂等不重复计费/不重复写。
- [ ] P7.7 **端到端与契约测试**：用本地 mock/桩服务（或可用的本地 ctt-server 容器，不写生产）覆盖：
  首次绑定→pull→push→收敛、分页 hasMore 多页、失败页 replay、dirty 不丢、账号切换、设备吊销自愈、
  gzip、429、并发触发单飞；验证数据库游标单调、同步后本地与服务端一致。
- [ ] P7.8 **同步性能/大库**：大历史分批、避免长事务锁表、避免同步阻塞统计/追踪；记录基准。
- [ ] P7.9 **阶段收口**：更新 `sync-client` 领域 practices/references，记录与 ctt-server 版本核对日期；
  复查计划阶段验收与未决决策。

**交付物：**

| 类型 | 交付物 |
|---|---|
| 同步引擎 | DTO/mapper、SyncCoordinator、applier、cursor 仓储集成、设备自愈 |
| 调度 | 定时器、手动触发、生命周期 flush、单飞与退避 |
| 隔离 | owner/账号切换策略、解绑与游标清理 |
| 测试 | 收敛 E2E、分页/失败页/429/404/账号切换 fixture 测试 |

**验收：**

1. 本地 dirty 会话经一次同步后可被服务端权威状态收敛；重复推送幂等；失败后 dirty 仍保留。
2. 多页 pull 正确耗尽 `hasMore`；失败页不会因游标前移丢失（有 replay 测试）；push `nextCursor` 永不被误用作 pull 起点。
3. 设备被吊销后不更换 `deviceId` 自动重注册恢复；401/403 不循环；429 按双信号退避。
4. 账号切换/解绑后游标与统计隔离符合领域判定，不混算、不把旧账号数据推给新账号。
5. 同步不阻塞编辑/状态栏；mock/本地服务端 E2E 记录可复核；不向生产写入测试数据。

## P8：可观测性、隐私与诊断 ⬜

**目标**：让用户和未来的维护者能看见扩展做了什么、失败在哪里，同时守住本地优先与密钥不泄漏。

**前置：** P2–P7 行为可运行。

**任务：**

- [ ] P8.1 **日志**：`LogOutputChannel` 统一分级；活动开始/停止、会话 flush、同步轮次、错误与重试；
  脱敏 API Key/Authorization/email/token；日志不写整段用户代码内容；错误保留服务端 traceId。
- [ ] P8.2 **状态与诊断**：状态栏/面板显示同步状态（未绑定/关闭/成功/失败/重试）、上次同步时间、
  设备状态；提供「复制诊断信息」或导出诊断（不含密钥/会话内容）以便排障。
- [ ] P8.3 **用户可见错误**：数据库缺失/旧 schema、导入失败、网络失败、认证失效、设备吊销给出
  可操作下一步；不静默吞异常；不在后台弹窗轰炸，按状态展示。
- [ ] P8.4 **隐私边界审计**：确认无遥测/无默认网络请求；未开启同步不访问网络；仅访问用户配置的
  ctt-server；本地 DB/导出/日志的敏感字段扫描；测试 SecretStorage 与日志脱敏。
- [ ] P8.5 **诊断测试**：日志脱敏单测、错误显示测试、诊断输出不含密钥/邮箱/完整 token；扩展停用后
  日志/定时器无泄漏。

**交付物：**

| 类型 | 交付物 |
|---|---|
| 日志 | LogOutputChannel 封装、日志事件、脱敏测试 |
| 诊断 | 同步状态、错误映射、诊断信息命令/文档 |
| 隐私 | 网络/数据流审计记录、隐私测试 |

**验收：**

1. 关键路径可凭输出通道日志定位（含同步错误 traceId），无密钥/敏感原文泄漏。
2. 未绑定/关闭同步时无网络请求；错误有用户可见且非噪音提示。
3. 诊断信息不含凭据、邮箱、会话内容；隐私审计有可复核记录。

## P9：质量矩阵、打包发布与兼容性收口 ⬜

**目标**：把扩展从「本机能跑」变成「可安装、可回归、可发布」的 VS Code 扩展，并保持与插件共享数据
和 ctt-server 契约的长期兼容。

**前置：** P1–P8 完成（P9 可提前建立测试/打包脚手架，但发布门必须等待行为阶段收口）。

**任务：**

- [ ] P9.1 **测试矩阵**：纯逻辑单测（时间/统计/状态机/词表/错误映射）、仓储集成测试、Mock HTTP
  契约测试、宿主测试、真实 Extension Development Host 冒烟；把最窄可复现检查写入 `ai-workflow/practices.md`；
  不引入付费 CI；如评估覆盖率工具，记录结果后再决定是否进门禁，不以未验证配置宣称覆盖。
- [ ] P9.2 **宿主与兼容性**：VS Code `^1.137.0`（或确定后的 engines）在 macOS/Linux/Windows 的路径、
  文件监听、Webview、扩展宿主 Node 版本；共享 SQLite 与 JetBrains 插件共存；旧数据库只读/缺表行为；
  Node 原生模块/打包若采用，验证 ABI 与 VSIX 安装。
- [ ] P9.3 **VSIX 打包**：评估并接入 VSIX 打包工具（如 `@vscode/vsce` 或等价工具，加入脚本并记录版本），
  不把 `pnpm run package` 误当 VSIX 产出；检查 `.vscodeignore` 排除 `src/`、`out/`、测试、
  `node_modules` 不必要项、`.plans/**` 与其它 AI 文档；确认 `dist/extension.js` 含词表/必要资产；安装干净 VSIX 后激活、命令、
  状态栏、统计面板、导入导出可用；包内无开发机路径/密钥/默认 localhost 配置。
- [ ] P9.4 **版本与文档**：按变更类型更新 `package.json` version（独立提交晚于代码）、
  `CHANGELOG.md`、`README.md` 用户文档（安装/隐私/功能/同步/排障）；若建立 `docs/` 只放英文用户文档；
  记录与 ctt-server/ctt-web/JetBrains 插件的兼容版本。
- [ ] P9.5 **发布门与记录**：只在真实可发布时按仓库规则打 annotated tag/Release；发布证据写明
  确切版本、构建产物、兼容性、验证命令与结果；不伪造 tag/Release；历史缺失不补造。
- [ ] P9.6 **最终验收**：从全新 VS Code 安装 VSIX，完成「编辑产生会话 → 状态栏 → 统计视图 →
  导出/导入 → 绑定 API Key → 同步/收敛 → 停用清理」全链路；记录截图/日志/数据库检查到
  `.omp/acceptance/`；检查工作区干净、分支/PR 状态、记忆与计划更新。

**交付物：**

| 类型 | 交付物 |
|---|---|
| 质量 | 测试矩阵、覆盖率/基准记录、宿主实机证据 |
| 制品 | 可安装 VSIX（`dist/`、必要资产、元数据） |
| 文档 | 更新后的 README/CHANGELOG/用户文档、兼容性矩阵 |
| 发布 | 版本提交、tag/Release（若实际发布）、验收记录 |

**验收：**

1. 干净 VS Code 安装 VSIX 后可激活并完成全链路；无 `src/` 泄漏、无本地路径/密钥/调试配置。
2. 测试矩阵中的关键路径全绿；实机操作/截图/数据库核对可复核；不把类型检查当作运行验证。
3. 版本、CHANGELOG、README、兼容性信息一致；`master` 无 AI 文件；develop 记忆/计划已同步。
4. 未执行/未验证项明确记录，不用旧版本证据证明当前版本。

## P10：候选后续（待单独评估）⬜

以下是参考插件/产品演进可能出现但**不属于首版交付**的候选项；不预登记日程，需求出现时单独评估：

- 多窗口、Remote SSH/WSL/容器工作区的活动归属与共享数据库路径；
- 本地备份/恢复增强（除导入导出外的快照/回滚）；
- 更多图表/筛选（按设备/项目/语言、导出图表）；
- 词表自动更新机制（仍以服务端公告与逐字节校验为前提）；
- 视觉/无障碍增强、国际化；
- 其他 IDE 或跨端活动采集（不会改变本扩展的采集边界，除非用户重新确认）。

## 🔗 阶段依赖与并行矩阵

| 阶段 | 依赖（真实前置） | 主要写集 | 可并行提示 |
|---|---|---|---|
| P0 | 无 | 配置、公共模块、扩展入口、构建/测试 | 依赖决策可拆调研 lane；实施与评审分离 |
| P1 | P0 的路径/schema/SQLite 决策 | `src/storage/`、存储测试 | P1 完成后，P2/P5/P6 可并行 |
| P2 | P1、P0.7 | `src/tracking/`、生命周期 | 与 P5（导出）、P6（同步底座）写集不重叠 |
| P3 | P1、P2 | `src/stats/`、统计测试 | 纯统计实现可在 P2 事件契约冻结后并行；`stats` 不依赖 UI |
| P4 | P2、P3 | `src/ui/`、`src/webview/`、命令/状态栏 | 可与 P5/P6 的 UI 部分分开；共享 `extension.ts` 由主 agent 指定 owner |
| P5 | P1 | 导入导出模块/命令 | 与 P2/P3/P6 并行 |
| P6 | P0、P1 | `src/sync/http`、设置、Secret、设备注册 | 与 P2/P3/P5 并行；只依赖 storage 接口 |
| P7 | P1、P2、P6 | `src/sync/` 引擎、调度、应用算法 | 依赖 P6 的传输/设备契约；不依赖 P4 展示 |
| P8 | P2–P7 | 日志、诊断、隐私测试 | 可在 P2/P6 完成后先建日志/脱敏，最终验收等 P7 |
| P9 | P1–P8 | 打包、文档、测试矩阵、发布证据 | 测试/打包脚手架可提前；发布门最后收口 |

**并行规则**：形成并行 lane 前先冻结跨 lane 接口（例如 `Storage`、`HttpClient`、`TrackingEvent`、Webview 消息）
到 `.omp/plans/<topic>/interfaces.md`；若不重叠且验收不依赖未完成行，可同时派发实现/测试/评审；
主 agent 只做集成、评审协调与合并；每个 PR 固定 owner 与 reviewer，finding 汇总后一次修复、一次推送。

## ⚠️ 风险与未决决策

| 风险 / 未决 | 影响 | 前置任务与缓解 | 验收/重访触发 |
|---|---|---|---|
| VS Code 宿主 Node 与 SQLite 接入方式 | 原生模块 ABI/打包/跨平台风险 | P0.2 实测 `node:sqlite`/`better-sqlite3`/WASM；记录证据；独立评审 | 在目标宿主验证读写/并发/VSIX；否则不进入 P1 |
| 共享 SQLite 并发与 schema 漂移 | 可能损坏 JetBrains 插件数据或报错 | P1 只读写、不迁移；并发/锁/缺失 schema 测试；禁止改 schema | 两个 IDE 同时写、旧库测试通过；schema 变更仅由插件升级 |
| 设备 ID / 账号隔离 / 本地删除策略 | 同机双 IDE 混淆、换账号数据串 | P0.7 决策 + P7.5 实现；回源 ctt-server 当前契约；owner 过滤测试 | 设备列表可见 `VSCode` 标识；切换账号无混算；删除策略有记录 |
| 同步契约漂移 | 字段/错误形状/游标语义错 | 每个同步任务前读 `../ctt-server` 当前源码；fixture 契约测试；必要时需求报告 | 与 ctt-server 当前版本核对记录；P7 收敛/重放测试通过 |
| 扩展宿主生命周期/空闲切分 | 丢最后一个片段/重复计费 | P2 fake clock + 真机；deactivate 快速 flush；checkpoint 策略实测 | 重启/失焦/空闲边界测试与数据库行检查 |
| 本地统计与服务端权威不一致 | 用户误解数字 | 明确「本地近似」；并集/owner/语言展示规则对齐；不拿本地替代服务端 | 黄金 fixture 与服务端口径对照；README/UI 标注来源 |
| Webview 安全与性能 | CSP 绕过/卡顿/数据过大 | P4 CSP/nonce、类型化消息、后台查询、分页；不加载远程脚本 | 恶意/损坏消息测试；实机长时间开启内存/响应观察 |
| 默认服务器地址与发布包 | 把 localhost/开发配置打进包 | P6 配置默认值回源；P9 解包检查；用户可覆盖 | VSIX 解包无 localhost/开发路径；设置测试通过 |
| 无 CI / 本地验证漂移 | 回归漏检 | P0.8 本地门脚本 + P9 测试矩阵 + 每阶段实机证据；不伪造 CI | 每次提交前 compile/相关 test；阶段收口留证据 |
| 依赖/许可证 | 包体膨胀或合规问题 | P0.3 记录版本/许可证/体积/替代；先复用再引入 | 依赖审查记录；VSIX 体积与许可清单 |

## ✅ 全局质量门与验收口径

- **代码前**：`pnpm run compile` 必跑；行为/宿主改动跑对应 `pnpm run test` 或真实 Extension Host；
  纯类型通过不算完成；测试必须能在实现被破坏时变红。
- **每阶段**：交付物、验证命令/输出、边界与未执行项、重访触发写入本计划与 `activeContext.md`；
  领域事实变化同步 `memory-bank/domains/`；`index.yaml` 路径同步（不记行数）。
- **隐私门**：任何提交/PR/文档不得含 API Key、token、真实用户邮箱、宿主 IP、家目录、部署定位；
  测试使用合成账号与脱敏 fixture。
- **Git**：AI 文档/记忆只存在于 `develop`；实现任务在 worktree 分支完成；提交顺序代码 → 版本 →
  AI 记忆；`master` 只收非 AI 内容，按里程碑 cherry-pick/PR，禁止整分支合并。
- **发布门**：P9 全链路实机验收通过，版本/CHANGELOG/README/兼容性记录一致，才创建发布 tag/Release；
  没有实际发布不伪造。

## 计划维护规则

- 本文件是目标项目的**长期主计划**；`.omp/plans/<topic>/plan.md` 是一次任务执行计划，不能取代本文件。
- 完成一项就更新对应 checkbox 与阶段状态，并把「交付物、证据、边界、重访」写在阶段内；不另起
  「遗留总表」；真正的新事项单独成任务，不把未完成藏在已勾选项里。
- 新增阶段/改动范围必须说明依赖与验收；删除/合并阶段要写原因，并同步 `activeContext.md`。
- 版本号只以 `package.json` 为准；本计划只记录阶段与版本里程碑，不复制发布流程。
