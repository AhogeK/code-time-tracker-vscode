# tracking — principles

> 来源：P2 实现 + 两轮独立评审（逻辑/安全）+ 对照 `../code-time-tracker/.../TimeTrackerService.kt`
> 最后确认：2026-12-18 ｜ 适用范围：活动采集与追踪不变量 ｜ 状态：**已核实**

## T1. 只采集 VS Code 窗口内、活动编辑器上的真实编辑

- 事件源：`onDidChangeTextDocument`（只认 `text.length > 0 || rangeLength > 0`）、
  `onDidSaveTextDocument`、`onDidChangeActiveTextEditor`、`onDidChangeTextEditorSelection`、
  `onDidChangeWindowState`（失焦收口）。**永不做 OS 全局键鼠采集**。
- 每个活动事件必须同时满足：窗口 `focused === true`；`document === activeTextEditor?.document`；
  `uri.scheme === 'file'`；`!isUntitled`；`!isClosed`；文件可写（`fs.access(W_OK)`，注入点可替换）。
- 失焦本身不是活动；重新活动按下一事件的时间开新会话。未聚焦或后台文档的改动（自动保存、
  外部格式化、分支切换重载）不得计入。
- 原始 `document.languageId` 原样存储；不做大小写/命名归一化（归一到展示期）。
- 非 `file` workspace scheme（remote/virtual）不追踪；只按 scheme 记一次 debug 日志，不带任何路径。

## T2. 项目归属只用名称，路径不落库

- `workspace.getWorkspaceFolder(uri)` 存在 → `projectKey = folder.uri.toString()`（仅内存比较），
  `projectName = sanitizeProjectName(folder.name)`；否则 `projectKey = dirname(fsPath)`、
  `projectName = sanitizeProjectName(basename(dirname))`，空则 `'Unknown'`。
- `sanitizeProjectName` 去除控制字符、trim、截断 255 字符（多根工作区文件夹名是用户输入）。
- 日志白名单：允许 `projectName`、`language`、错误码；**禁止** `fsPath`、`projectKey`、`document.uri`、
  内容文本、数据库路径。

## T3. 事件时间在回调内同步捕获，写入按到达顺序串行

- 事件回调顶部同步取 `atMs` 与门控判断，然后把任务加入单一队列；可写性探测/持久化都在队列内。
- 队列保证切换/收口的先后顺序；时间戳反映事件发生时刻而非探测完成时刻。
- 空闲 tick 在已有排队 tick 时合并（不重复入队），避免锁库期间任务链无界增长。

## T4. 会话状态机（纯）与单条收口规则

- 至多一个活动会话；身份 `(projectKey, language)` + 稳定 `sessionUuid`（首次活动生成 UUID）。
- `recordActivity(target, at)`：
  1. 已有会话且 `at - lastActivity >= threshold` → 以 `lastActivity + threshold` 收口旧会话，再在 `at` 开新会话；
  2. 目标不同 → 以 `min(at, lastActivity + threshold)` 收口旧会话，再在 `at` 开新会话；
  3. 目标相同 → 延长 `endTime = at`；4. 无会话 → 在 `at` 开新会话。
- 收口统一 `end = min(now, lastActivity + threshold)`（空闲 tick、失焦、flush、deactivate 相同）；
  空闲 tick 触发时 `now >= lastActivity + threshold`，故恰为 `lastActivity + threshold`（插件对齐）。
- 任何收口/checkpoint 前检查秒精度退化：`formatLocalDateTime(start) === formatLocalDateTime(end)`
  → 不发写入、无重试（存储层同样会拒绝）。

## T5. Checkpoint、失败分类与有界队列

- 空闲 tick 每 30 s 为仍活跃会话写 checkpoint（同一 `sessionUuid`、`endTime = 当前会话 end`）。
- 失败分类：**瞬时** = `DATABASE_LOCKED` / `DATABASE_ERROR` / `UNKNOWN` → 保留会话并在后续 tick 重试；
  **永久** = 其它（`SESSION_CONFLICT`/`CONFIG_INVALID`/`IMPORT_INVALID`）→ 丢弃该会话，只记一次 warn。
- checkpoint 瞬时失败不推进 `lastCheckpointMs` → 下一 tick 立即重试（不放大崩溃丢失窗口）。
- 待写队列上限 64：溢出丢最旧并计数（有丢失上界）；重试回合逐条尝试，遇 `DATABASE_LOCKED` 提前结束本轮，
  其余失败条目保持顺序不被队头阻塞。
- 告警限流键仅为错误码（有界集合），写入成功或永久丢弃后清空。

## T6. 持久化契约与崩溃丢失上界

- 时间以 epoch 毫秒传入存储层，由存储层 `formatLocalDateTime` 转为本地秒精度文本（调用方不做格式化）。
- `last_modified` 由存储层写为写入时刻；`end_time` 单调不回退；内容未变不递增 `sync_version`。
- 硬崩溃最多丢失当前会话一个 checkpoint 间隔（30 s）的尾部；已 checkpoint 的部分保留。
- deactivate 预算：初始化/收口/dispose 各 4 s（覆盖 SQLite 2 s 忙等待 + 3 次重试）；失败不阻塞宿主退出。

## T7. 测试模式默认不碰共享库

- `ExtensionMode.Test` 下只有 `CTT_TEST_DATABASE_PATH` 存在且（经 `realpath`/`resolve` 规范化后）
  不等于 `currentDatabasePath()` 时才创建 `StorageClient`；否则完全不构造 client、不调用 `initialize()`。
- `Production` 忽略任何环境变量；`Development` 可显式用 `CTT_DATABASE_PATH` 指向临时库。
- 宿主测试直接构造 `TrackingController` 并注入临时夹具库、时钟、调度器、可写性探测；共享库不被打开。
