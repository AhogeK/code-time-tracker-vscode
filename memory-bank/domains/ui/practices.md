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

## 常用命令

```bash
pnpm run compile                  # tsc host + webview tsconfig + eslint + esbuild（含 webview）
pnpm run compile-tests
bash scripts/preflight.sh --test  # worktree guard + compile + 隐私扫描 + 真实宿主测试
```
