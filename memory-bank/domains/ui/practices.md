# ui — practices

> 来源：P4 实现、测试与真实宿主验收（`src/ui/**`、`src/webview/**`、`src/test/*`、`.omp/acceptance/p4-ui/`）
> 最后确认：2026-12-18 ｜ 适用范围：实现/改动 UI 与验收时的具体做法 ｜ 状态：**已核实**

## 代码组织

- 纯逻辑（不 import `vscode`）：`status-bar-model.ts`、`stats-provider.ts`、`statistics-html.ts`、
  `public-errors.ts`、`src/webview/protocol.ts`、`src/webview/render-model.ts`、
  `src/stats/view-snapshot.ts`、`src/common/duration.ts`。宿主适配只在 `status-bar.ts`、
  `current-project.ts`、`commands.ts`、`statistics-panel.ts`、`extension.ts`。
- 新 RPC 的传输路径：`src/storage/params.ts` 严格校验 → `protocol.ts` 方法白名单 →
  `client.ts` 响应解析/类型方法 → `worker.ts` 仓储 + 纯计算。UI 只通过 `StatsProvider` 调用，
  不直接拿 `StorageClient` 计算或在宿主重建统计。
- 新面板消息：先在 `src/webview/protocol.ts` 定义 `WebviewRequestMessage`/`ExtensionToWebviewMessage`
  与 fail-closed 解析器 → `statistics-panel.ts` 处理 handshake/单飞 → `main.ts` 渲染；同步更新
  `statistics-html.ts` CSP/模板与 `protocol.test.ts`。
- 新命令：在 `commands.ts` 增加 ID + 注册 + `CONTRIBUTED_COMMAND_IDS` + `package.json` 同步；
  菜单项保持静态 `id`/`action`；settings 键值只允许白名单并由纯函数选择 workspace/Global。
- 生成视图快照时用 `toViewSnapshot`/严格 parser；不要让未裁剪的分布/原始对象直接进入 webview 消息。
- Webview 只能通过 `createElement`/`createElementNS`、`textContent`、属性设置；不要引入任何 DOM
  注入 API；eslint 对 `src/webview/**` 有额外守卫，保持其可解析且规则完整。

## 状态栏与面板的易错点

- `runOnce` 在 await 之后必须同时检查 `disposed` 与 `generation`；`runOnce` 返回 `{applied, failure}`，
  `finishRun` 只在无 pending rerun 时 resolve waiters；不要在 `startRun` 里提前 resolve caller。
- `refreshStatisticsSurfaces` 是命令与菜单 Refresh 唯一入口，修改其行为要同时覆盖两条路径。
- panel 的 `generation`/`loadToken` 必须覆盖：`ready`、`refresh`、`show(reveal)`、dispose、用户关闭、
  late resolve；`retainContextWhenHidden:false` 时重开产生新 webview 会再次发 `ready`。
- 状态栏 tooltip 只由固定 prose + `escapeMarkdownInline(projectName)` 组成，保持 `supportHtml=false`
  与 `isTrusted=false`；不要恢复成“把非字母数字都替成空格”的 allowlist。

## 测试与隐私占位符

- 纯协议/模型测试不依赖宿主；controller 测试用注入 scheduler/provider/surface 验证时序、generation、
  waiter、timer 和 disposer；`package.json` 命令表与 `CONTRIBUTED_COMMAND_IDS` 用单测比对。
- 快照 parser 测试包含原型键/额外键/边界数组/闰年日期/`MIN_WALL_CLOCK_MS` 往返与 <48 KiB 序列化上限。
- 宿主测试文件里的假路径/假 token 必须避开 `scripts/preflight.sh` 隐私扫描的 pattern（尤其
  家目录绝对路径、长 API key/token 前缀、JWT、长 `Bearer`、邮箱、`-100<长数字>`）。注入值与断言检查值
  必须一致，否则断言是空断言。
- 写测试描述为 `shouldX whenY`；宿主 UI 点击若用 AXPress 对 webview 按钮无效，改用真实坐标 click
  或键盘路径验证；不要把 mock 点击当成真实宿主验收。

## 真实宿主验收配方（macOS/yabai）

1. 先构建：`pnpm run compile`（产出 `dist/extension.js`、`dist/storage-worker.js`、
   `dist/webview/main.js`、`dist/webview/main.css`）。
2. 准备隔离数据库：复制/编写合成 fixture（含跨年/近 30 天/敌意项目名/语言名），用
   `CTT_DATABASE_PATH=/tmp/.../coding_data.db` 指向临时文件；单独 `--user-data-dir` 与
   `--extensions-dir`。
3. 启动 Extension Development Host（unpacked VS Code 的 `Code --extensionDevelopmentPath= ... --new-window`），
   记录本进程 PID，等待窗口出现。
4. **yabai 环境**：启动后先用 `yabai -m query --windows --pid <pid>` 查窗口 id、当前
   `is-floating` 与宽高；按需要 toggle float（或让测试窗口不受 yabai 管理）并显式设置/确认合适宽高，
   确认浮动与尺寸后再截图/缩放/移动窗口；绝不操作操作者自己的 VS Code 窗口。
5. 覆盖真实表面：状态栏值/菜单/周期与项目切换（确认未写 `.vscode/settings.json`）、面板八类视图、
   深/浅主题、200% zoom、窄宽度、键盘打开数据表、错误/空状态与 Retry、关闭/重开、deactivate。
   截图保存到 `.omp/acceptance/<stage>/shots/`，操作记录写 `acceptance.md`。
6. 收尾：按记录的 PID `kill -TERM` 测试宿主并确认退出；只清理由本任务启动的 profile/fixture；
   检查 yabai 剩余窗口只属于操作者；清理临时目录与 .log 残留。
7. 隐私门：`bash scripts/preflight.sh --test` 必须看到 `Privacy scan passed` 与宿主测试计数。

## P8 可观测性与诊断（2026-12-19，v0.10.0）

- **日志**：所有输出经 `createLogger` 的 `redactSecrets`；`createLogger(channel, { buffer, now })` 同时把
  （已脱敏、截断 600 字符的）每条记录写入 `createLogBuffer`（默认 200 条，容量 clamp 1..1000）。
  日志只允许固定事件文本 + 计数/耗时秒/语言 id/枚举/校验后的错误码与 `traceId`；禁止项目名、路径、
  URL、key、邮箱、ID/UUID、请求/响应体。新调用点用 `errorLogTag(error)` 而非原始错误对象。
- **脱敏规则**（`src/common/redact.ts`）：除既有 key/Authorization/Cookie/Bearer/email/家目录/查询参数/
  JSON 字段外，额外遮蔽完整 http(s) URL（保留尾随标点）、标签化 ID（`serverUserId/sessionUuid/sessionId/
  deviceId/userId/...`）与裸 UUID；仅当 UUID 紧跟在独立 `traceId=` 之后时保留（`notTraceId=` 仍遮蔽）。
- **诊断报告**（`buildDiagnosticsReport`）：固定允许列表（版本/OS platform+release、Storage 状态与 code、
  Sync 布尔/枚举状态、Last sync 校验后的本地秒、Last error code+traceId+由 `publicMessageForCode`
  派生的公开文案、pending 标记、最近 ≤100 条日志尾部）。不含 key/keyPrefix/server URL/origin/账号/设备/
  会话 ID/会话内容/路径。先脱敏再按 500 截断日志消息；整份报告再脱敏一次；16k 上限在脱敏后按
  （含 `... (logs truncated)` 标记）重渲染执行。
- **同步状态**（`describeSyncStatus`）：`disabled/unbound/ok/retrying/failed` 由 `syncEnabled/bound/lastError`
  派生，终态判定共用 `src/sync/error-classification.ts` 的 `isTerminalSyncError`；deviceState 由
  `bound` 与 `SYNC_DEVICE_REVOKED` 派生。状态文案只用固定字符串 + 校验后的 lastSyncAt + 公开文案表。
- **UI 入口**：状态栏 tooltip 追加 `Sync: ...` 行（`StatusBarController.getSyncStatus` 与统计并行执行、
  异常降级为省略该行，generation/dispose 校验覆盖两次 await）；命令 `Show Sync Status` /
  `Copy Diagnostics`；状态栏菜单在 `Sync Now` 后加 `Sync Status`、`Show Log` 后加 `Copy Diagnostics`。
  手动与后台同步轮次完成后由 extension 的 `syncOnce` 包装统一 `void statusBar?.refresh()`
  （唯一刷新点；不弹后台错误 toast，只有显式命令弹通知）。
- **隐私审计**：`.omp/acceptance/p8-observability/privacy-audit.md` 记录可复现命令（`rg` 网络面仅
  `src/sync/http.ts` 的 `globalThis.fetch`；无远程依赖/遥测；disabled/unbound 零调用测试）与哨兵测试。

## 常用命令

```bash
pnpm run compile                  # tsc host + webview tsconfig + eslint + esbuild（含 webview）
pnpm run compile-tests
bash scripts/preflight.sh --test  # worktree guard + compile + 隐私扫描 + 真实宿主测试
```
