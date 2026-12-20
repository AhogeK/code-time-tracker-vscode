# ui — practices

> 来源：P4 实现、测试与真实宿主验收（`src/ui/**`、`src/webview/**`、`src/test/*`、`.omp/acceptance/p4-ui/`）；
> P9 统计面板布局重构与视觉打磨（`c6e911d`、`53c56b0`）；P10.4 设置面板（`.omp/acceptance/p10-settings-panel/`）
> 最后确认：2026-12-20 ｜ 适用范围：实现/改动 UI 与验收时的具体做法 ｜ 状态：**已核实**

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
- 生成视图快照时用 `toViewSnapshot`/严格 parser；原始对象不得直接进入 webview 消息。语言/项目分布
  不设条目上限，UI 用有界高度的内部滚动列表承载，不聚合造假的 `Other`、不预设最大行数。
- Webview 只能通过 `createElement`/`createElementNS`、`textContent`、属性设置；不要引入任何 DOM
  注入 API；eslint 对 `src/webview/**` 有额外守卫，保持其可解析且规则完整。

## 状态栏与面板的易错点

- **验收按全维度清单执行，而不是只盯住本次改动**：交付前先列用户表面与生命周期清单（布局/溢出/
  滚动起点与末端、全部控件与交互、窄/正常/宽窗口、浅/深主题、空/加载/错误/满数据、键盘与无障碍、
  刷新/重开/持久化、副作用/清理），逐项实操并截图或记录实测值；发现任何缺陷先回补清单缺口再重验，
  避免只对刚出错的那一项做局部检查而漏掉其他维度。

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
- 快照 parser 测试包含原型键/额外键/固定视图边界数组/闰年日期/`MIN_WALL_CLOCK_MS` 往返；语言/项目
  用大基数列表验证完整往返、不截断、不聚合。
- 宿主测试文件里的假路径/假 token 必须避开 `scripts/preflight.sh` 隐私扫描的 pattern（尤其
  家目录绝对路径、长 API key/token 前缀、JWT、长 `Bearer`、邮箱、`-100<长数字>`）。注入值与断言检查值
  必须一致，否则断言是空断言。
- 写测试描述为 `shouldX whenY`；宿主 UI 点击若用 AXPress 对 webview 按钮无效，改用真实坐标 click
  或键盘路径验证；不要把 mock 点击当成真实宿主验收。

## 真实宿主验收配方（macOS/yabai）

1. 先构建：`pnpm run compile`（产出 `dist/extension.js`、`dist/storage-worker.js`、
   `dist/webview/main.js`、`dist/webview/main.css`、`dist/webview/settings.js`、`dist/webview/settings.css`）。
2. 准备隔离数据库：复制/编写合成 fixture（含跨年/近 30 天/敌意项目名/语言名），用
   `CTT_DATABASE_PATH=/tmp/.../coding_data.db` 指向临时文件；单独 `--user-data-dir` 与
   `--extensions-dir`。
3. 启动 Extension Development Host（unpacked VS Code 的 `Code --extensionDevelopmentPath= ... --new-window`），
   记录本进程 PID，等待窗口出现。
4. **yabai 环境**：启动后先用 `yabai -m query --windows --pid <pid>` 查窗口 id、当前
   `is-floating` 与宽高；按需要 toggle float（或让测试窗口不受 yabai 管理）并显式设置/确认合适宽高，
   确认浮动与尺寸后再截图/缩放/移动窗口；绝不操作操作者自己的 VS Code 窗口。
5. **交付前自用**：覆盖真实表面并**逐个控件实操**——状态栏值/菜单/周期与项目切换（确认未写
   `.vscode/settings.json`）、面板八类视图、深/浅主题、200% zoom、窄宽度、键盘打开数据表、错误/空
   状态与 Retry、关闭/重开、deactivate；设置页/表单类 UI 另需：逐字段保存并回读持久化值、Reset 还原、
   校验失败提示、异步动作（测试连接/绑定/同步）的成功与失败路径。每个关键状态在**窄宽度（≈420px）与
   正常宽度**下截图并亲自审阅排版与观感（层次/留白/换行/按钮成组），缺陷交付前修掉。截图保存到
   `.omp/acceptance/<stage>/shots/`，操作记录写 `acceptance.md`。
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

## P9 统计面板布局与视觉验收（2026-12-19，v0.11.0）

- **年热力图**：7 行（周一-first，UTC 星期偏移）；`grid-auto-flow: column` 每列 7 天；月份刻度按
  该月首次出现的列定位（`buildYearCalendar.monthTicks`）；细胞尺寸含在单元内，不要按容器宽度
  `auto-fill` 重排成条带；窄屏横向滚动由 `.heatmap-scroll` 承担。
- **柱图**：用固定高度 HTML 柱（`.bar-plot` 10rem + 25% 网格线），不用 `viewBox` + `height:auto`
  的拉伸 SVG；刻度由 `buildDailyAxisLabels`（每 5 格，不标末尾防碰撞）与 `buildHourlyAxisLabels`
  （每 3 小时）生成；每根柱 `title` 给精确值，数据表保留完整数据。
- **周热力图**：24 列固定网格，单元用 `clamp(0.8rem, 2.2vw, 2rem)`，月份/小时标签不低于 0.62em；
  宽度用容器 `min-width: max-content` + 横向滚动，绝不把 24 列压到标签重叠。
- **响应式分区**：摘要列数 2（<640px）/3（640–999px）/6（≥1000px）；图表网格
  `minmax(min(22rem,100%),1fr)`；分布 <700px 单列，之后 `minmax(min(21rem,100%),1fr)`。卡片/图表
  不得放进 <22rem 的列里。
- **主题表面**：卡片 `--ctt-surface`（`editorWidget.background`）、内嵌摘要 `--ctt-surface-raised`、
  凹槽 `--ctt-well`、边框 `--ctt-border-soft`，全部从 `--vscode-*` 派生；深浅主题只换变量不写死颜色；
  保留 `prefers-reduced-motion`。
- **视觉自评**：不只判断“排得下”，还要截图判断好不好看（层次、留白、对比、字重、圆角一致性）。
  先用真实构建产物 + 样本快照在本地无头 Chrome 以 420/620/1120 宽度截图迭代，再在远端安装 VSIX
  的真实 VS Code 截图确认；截图存档到 `.omp/acceptance/<stage>/screenshots/`。

## P10.4 设置面板（2026-12-20，v0.13.0）

- **对齐 JetBrains 设置页**：参照 `../code-time-tracker/.../ui/SyncSettingsConfigurable.kt` 与生成的
  `SyncWebConfig`（服务器默认 `https://ctt.ahogek.com/ctt-server`、API key 页
  `https://ctt.ahogek.com/settings/api-keys`）；文案逐字对照冻结在 `.omp/plans/p10-settings-panel/plan.md`。
- **formRevision 与草稿**：只在首次 `state`、成功 `saveSettings`、webview Reset 时递增；
  bind/unbind 会持久化 `sync.enabled`，但只通过 `reconcilePersistedSyncEnabled` 对账未脏的复选框，
  不要递增 revision（会清空未保存草稿，评审已拦下）。
- **解析方向差异**：`state.settings` 来自 `resolveSettings`，不做输入长度/控制字符限制；webview 输入
  方向（`saveSettings`/`testConnection`）保留严格长度与控制字符拒绝。`pendingCount` 为 `number | null`。
- **还原真实布局的预览**：无头 Chrome 顶层视口最小约 500 CSS px，`--window-size=420` 会被钳制并截断
  截图；要测窄宽用 iframe 精确宽度（`.omp/notes/p10-settings-panel/preview-settings.cjs`，iframe 居中 +
  `sips` 居中裁剪对齐），状态用同步 `window.dispatchEvent(new MessageEvent('message',{data}))` 注入，
  否则截图可能早于状态应用；无内联结果的空行会折叠，坐标点击前先按当前截图重算。
- **原生控件主题**：webview 的 checkbox 默认亮色白块；`body.vscode-dark, body.vscode-high-contrast
  { color-scheme: dark }`（及 light 对应）让原生控件跟随主题。
- **VS Code 原生行为**：`vscode.env.openExternal` 会先弹 “Do you want Code to open the external
  website?” 确认框（含确切 URL），验收时看该 URL 即可、不必真的打开浏览器；隔离 HOME 下无 Keychain 会弹
  “An OS keyring couldn't be identified…”（属环境限制）。

## 排名分布列表（2026-12-20，v0.15.1）

- **参考 ctt-web**：`../ctt-web/src/features/dashboard/components/RankedDistributionList.vue`、
  `useRankedDistribution.ts` 与 `TimeOfDayPanel.vue`。条长按最长行缩放（rank 1 占满轨道）；共享渐变用
  `container-type: inline-size` + `background-size: 100cqw`；行内 name/percent/duration 固定列宽对齐，
  卡片容器 ≥26rem 用 `@container` 切单行（轨道在中间），窄卡两行；进度条保持**一整条实心**，不加刻度/
  白色分隔；`formatPercent` 精度自适应（至少 2 位，小正数扩展，尾零裁剪，正值不出现 `0.0%`）。
- **行组成按数据性质分组**：Language/Project 都是无上限排名列表 → 两列并排；Time of Day 是固定四段
  整日占比 → 独立整行一条堆叠胶囊（按真实占比分段，无白缝）+ 四列 legend，不与两张列表卡并排凑三列。
- **尾部折叠 ≠ 数据截断**：低于 0.1% 的条目合并为 `Others` 行，所有折叠项（名称+百分比）必须保存在
  该行 title 与 aria-label；`Others` 总和与占比照常计算，也不能与真实名为 `Other` 的语言冲突。
- **滚动提示**：有界 viewport 只是视图边界；用 `is-scrollable/at-top/at-bottom` 驱动边缘 mask 淡出与
  `Scroll for more` 提示，footer 显示条目总数。自审必须同时截顶部与滚到底部状态，并检查 hint 消失、
  折叠行内容、浅/深主题与窄宽。

## 数据可视化自审（2026-12-20，v0.13.1）

- **色阶必须相对数据分布**：固定绝对阈值（例如 5/30/60 分钟）遇到「平均值」量级（真实峰值 ~93 秒）会把所有
  格子涂成同一档，图例失去意义。热力图用 `buildHeatThresholds`（可见序列最大值的四分位）+ `heatLevel`；
  新图表自审必须用**真实数据量级**（或真实本地库只读预览 `.omp/notes/p10-stats-ui-fix/preview-real.cjs`），
  不能只看存在性/结构。
- **热力图/网格要铺满卡片**：固定单元格宽度会在宽屏留大片空白；小时网格用 `repeat(24, minmax(0,1fr))`
  + `aspect-ratio: 1`；年热力图用容器查询单位 `calc((100cqw - 14.5rem) / 53)`（`.heatmap-scroll` 设
  `container-type: inline-size`）避免宽屏溢出与中宽横向滚动条两难。
- **窄宽标签**：容器查询分级（容器 ≥480px 全部 24 个；<480px 隔列；<300px 每 4 个），`visibility: hidden`
  保持列对齐；`.week-grid { min-width: 22rem }` 防止极窄时格子缩成点；小时标签行 `aria-hidden`，信息由每格
  `aria-label` + 数据表承载。响应式要按**卡片容器宽度**而非视口宽度判断（半宽卡在中等窗口就会变窄）。
- **自审姿势**：浅色/深色 × 420/600/900/1240 预览 + 本机真实 VS Code 截图逐张看；布局与观感问题在交付前修掉。

## P10.5 ECharts 图表动效（2026-12-20，v0.14.0）

- **依赖与打包**：`echarts@^6.1.0` 仅 webview 使用；`echarts/core` 按需注册（CanvasRenderer + BarChart +
  CustomChart + GridComponent + TooltipComponent）；esbuild 内联进 `dist/webview/main.js`（生产 546 KB /
  gzip 186 KB）；`vscode:prepublish` 走 `esbuild.js --production`。`verify:vsix` 从“零 runtime 依赖”改为
  “只允许内联的 echarts”，并把 `THIRD-PARTY-NOTICES.txt`（Apache-2.0 LICENSE + NOTICE）纳入白名单与断言。
- **稀疏数据零填充**：`snapshot.weekHour.points` 只含活跃格；`expandWeekHourCells` 必须补成 168 格，
  否则 canvas 只有活跃格（评审拦下的 blocking bug）。单测必须用稀疏输入断言 168 格与索引顺序。
- **主题重绘**：VS Code 只在主题 kind 变化时翻转 body class；同类主题切换必须靠
  `window.onDidChangeActiveColorTheme` → `theme` 消息（protocol 新增）重绘，不能只观察 class。
- **canvas 无障碍**：移除可见 “Show data table” `<details>`；改用 `.visually-hidden` 完整数据表（含零值行）
  + 周热力图 `.visually-hidden` `role=group` 内 168 个 `role=img` + `aria-label`；tooltip 文本统一走共享
  `escapeHtml`（ECharts tooltip 用 innerHTML 注入）。
- **生命周期**：`renderSnapshot` 入口统一 `disposeCharts()`（空快照早退也不能漏）；每图表实例由
  `mountChart` 统一 ResizeObserver/重绘/dispose；`prefers-reduced-motion: reduce` 关闭 ECharts 与 CSS 动画。
- **自审**：真实数据多宽度浅/深色静态预览（关闭动画避免 headless 截到中间帧）+ 悬停模拟截图（tooltip 本体）
  + 稀疏种子数据检查零格 + 远端真实宿主截图；ECharts 渲染首帧后动画帧不稳定，headless 截图要等动画结束或关动画。

## 常用命令

```bash
pnpm run compile                  # tsc host + webview tsconfig + eslint + esbuild（含 webview）
pnpm run compile-tests
bash scripts/preflight.sh --test  # worktree guard + compile + 隐私扫描 + 真实宿主测试
```
