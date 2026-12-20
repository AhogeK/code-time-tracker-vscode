# ui — principles

> 来源：P4 实现 + 三路独立评审两轮 + `.omp/design/p4-ui/decisions.md` D1–D8；P10.3a 项目筛选；
> P10.4 设置面板（`.omp/plans/p10-settings-panel/plan.md` rev 5）
> 最后确认：2026-12-20 ｜ 适用范围：状态栏、命令、统计 Webview、设置面板、协议与公开错误 ｜ 状态：**已核实**

## U1. 状态栏状态机与刷新合同

- **唯一数据源**：状态栏和面板都经 `StatsProvider`（`initialize()` 后 RPC），不独立内存累计；
  不使用 `vscode.window` 数据计算统计。
- **时间二分**：`summary/viewSnapshot` 的 `nowMs` 一律 `toWallClockMs(new Date())`；周期边界
  `nextBoundaryEpochMs`、定时器、debounce 和 `generatedAtMs` 一律真实 epoch 本地 `Date` 构造
  （DST 日可 23/25 h）。周期为 `total` 时无边界定时器。
- **generation 防 stale**：每次 `refresh()`/`dispose()` 递增 `generation`；`runOnce` 捕获开始值，
  完成时 `disposed || generation !== current` 则既不写文本/tooltip/背景，也不记健康日志。
- **单飞与 waiter 合同**：任意时刻最多一个 run 在飞；刷新期间的新触发只置 `rerunRequested` 入队一次；
  所有 `refresh()` 调用者的 promise 只在一次**非 stale** run 应用后以该 run 的公开 failure 解析
  （或 dispose 时解析 `undefined`）。被设置/周期/编辑器触发取代的命令刷新也会得到最终 applied failure。
- **状态优先级**：unavailable（`warningBackground` + 固定公开错误 tooltip）> 当前项目模式无可解析项目
  （显示 0 且提示 no active file project，不回退到全项目）> 正常值。
- **生命周期**：定时器 `unref()` 并在 `dispose()` 清理；监听器与状态栏 item 全部进入
  `context.subscriptions`；dispose 幂等且忽略 late result。

## U2. Webview 安全与协议

- **窗口承载**：单例 `WebviewPanel`（统计 `codeTimeTracker.statistics`、设置 `codeTimeTracker.settings`），
  `retainContextWhenHidden: false`，`enableScripts: true`，`localResourceRoots` 仅 `dist/webview`；
  已打开时 `reveal()` 并重新加载；宿主适配共用 `src/ui/webview-surface.ts` 的泛型 `PanelSurface`。
- **CSP/nonce**：`default-src 'none'; base-uri 'none'; form-action 'none'; style-src ${cspSource};
  script-src 'nonce-<random>';`；每面板 `randomBytes(16).toString('base64url')`；无远程脚本、无
  inline script/style、无 `data:`；模板只插入转义后的本地资源 URI 与 nonce。
- **消息 fail-closed**：Webview→扩展仅 `{type:'ready'}` / `{type:'refresh'}` 精确键；扩展→Webview
  仅 `{type:'loading'}` / `{type:'snapshot', snapshot, generatedAtMs}` / `{type:'error', code, message}`；
  非 plain object、额外键、原型键、未知 code、超长/控制字符 error、畸形快照一律丢弃（不渲染部分数据）。
- **分布无上限 + 有界布局**：languages/projects 条目数不设上限，`toViewSnapshot` 保留每一项（不聚合
  合成 `Other`）；严格解析器逐层重建 DTO，校验固定视图数组长度/安全整数/名称长度/日期日历合法性
  （允许 1969 年溢出日期以覆盖 `MIN_WALL_CLOCK_MS` 的 yearly 窗口）。UI 用有界高度的内部滚动列表
  承载无上限分布，不预设行数。
- **排名分布列表（对齐 ctt-web `RankedDistributionList`/`useRankedDistribution`）**：条长按**最长行**
  缩放而非占总比（`barPercent`），保证小项可见；百分比精度随数值自适应（至少 2 位小数，小正数扩展，
  正值绝不显示 `0.0%`，超出 6 位显示 `<0.000001%`）；低于 0.1% 的尾部折叠为 `Others` 行，折叠项完整
  保存在 hover title 与 `aria-label` 中（数据不减）；宽卡用容器查询切单行 name/track/percent/duration，
  窄卡两行；轨道是**整条实心渐变**（不加刻度/白缝）；滚动容器有边缘淡出、`Scroll for more` 提示、
  可见滚动条与条目计数 footer。**分布行组成**：Language / Project 两张无上限 ranked list 并列两列；
  Time of Day 是固定四段整日占比，不并列成第三张列表卡，而是独立整行：一条按真实占比分段的堆叠胶囊
  + 四列 legend（名称/区间/百分比/时长），分段之和为整日。
- **无 DOM 注入**：渲染只用 `createElement`/`createElementNS`/`textContent`/属性；eslint 禁止
  `innerHTML`/`outerHTML`/`insertAdjacentHTML`/`srcdoc`/`eval`/`new Function`/`window.open`/
  location 赋值与 assign/replace/`javascript:` 字面量与模板串。
- **错误公开面**：UI 不转发原始 `error.message`/stack/hint/path/token；`projectPublicFailure` 映射固定
  文案（≤160 字符），webview error 消息 ≤300 字符且无控制字符。

## U3. 可访问性、主题与布局

- 颜色只走 `--vscode-*` 变量（含 `charts.*`、`focusBorder`、`button*`、`inputValidation*`）；组件级变量
  `--ctt-*` 统一映射，禁止亮色硬编码。
- 地标：`#status` 是持久 `role=status aria-live=polite` 的 visually-hidden 区域；`header/main/footer`
  为兄弟；标题层级清晰；每个图表有 `<figure>/<figcaption>`；canvas 图表宿主 `role=img` + `aria-label`。
- **无障碍文本替代（P10.5 起）**：可见 “Show data table” `<details>` 已移除（用户要求以 hover tooltip 呈现数值）
  ——改为 `.visually-hidden` 的完整数据表（`caption` + `th scope=col/row`，覆盖全部行含零值）；周小时热图
  canvas `aria-hidden="true"`，另给 `.visually-hidden` 的 `role=group` + **168 格** `role=img` + `aria-label`
  `"Monday 09:00 - 1h 2m"`（含零格），不能只靠 canvas 或只给非零格。
- Canvas 图表不能跟随 CSS 变量：`--vscode-*` 解析为具体颜色由 `chart-model`/`charts` 使用；主题切换
  （含同类主题）通过扩展的 `theme` 消息重绘，而非监听 body class。
- 键盘：loading/error 状态只替换数据区，header 与 Refresh 持久；Retry 点击先聚焦 Refresh 保持焦点；
  focus-visible 轮廓可见；`prefers-reduced-motion: reduce` 关闭动画过渡。
- 响应式：grid 最小轨道用 `minmax(min(Xrem, 100%), 1fr)`；bar row 用 `minmax(0,1fr) auto` 并允许值
  换行；表格/热图放入 `overflow-x:auto` 局部滚动；窄宽度与 200% zoom 不产生面板级横向溢出。

## U4. 命令、菜单与设置安全

- 命令 ID 单一来源 `src/ui/commands.ts` 的 `CONTRIBUTED_COMMAND_IDS`，与 `package.json`
  `contributes.commands` 逐字/顺序一致；命令回调忽略外部参数。
- 菜单为静态项数组（id/描述/action），只通过静态 id 查表；未知/undefined 选择忽略。
- `updateWindowSetting` 接受 `statusBarPeriod`（必须 ∈ `STATUS_BAR_PERIODS`）、
  `statusBarCurrentProjectOnly`（boolean）与 `idleThresholdSeconds`（整数 10–3600）；按 `inspect`:
  workspace 已有值写 Workspace，否则写 Global，状态栏点击不创建 workspace 覆盖。同步 scope 键
  （`sync.enabled/serverUrl/intervalMinutes`）由设置面板 `settings-actions.ts` 校验后写 Global。
- 命令与菜单 Refresh 共用 `refreshStatisticsSurfaces()`：先刷新状态栏（等待 applied run），再刷新
  打开的 panel；菜单错误由 `runStatusBarMenu` 展示，命令错误展示公开文案；test 模式无数据库时只显示
  固定 disabled 文案。
- **设置面板**（`codeTimeTracker.settings`）：`openSettings` 打开面板；面板内 **Open VS Code Settings**
  才执行 `workbench.action.openSettings('codeTimeTracker')` 固定查询。消息严格解析、单飞动作 + `busy`、
  `formRevision` 只在首次 `state`、成功保存、Reset（webview `refresh`）递增；绑定/解绑只做持久化
  `sync.enabled` 与复选框对账（未脏时才跟随），不递增 revision 以免清空草稿；state 方向的 `settings`
  不做输入长度/控制字符限制（仅 webview→扩展输入做）。
- `showLog` 打开 Output 通道。

## U5. Tooltip 与字符串边界

- 项目名进入 Markdown tooltip 前走 `escapeMarkdownInline`（NFC；C0/DEL/换行折叠为空格；80 code point
  截断在转义前；对 `\ ` `` ` `` `* _ { } [ ] ( ) # + - . ! | < > &` 加反斜杠转义），且
  `MarkdownString.supportHtml = false`、`isTrusted = false`。与旧 allowlist 不同，`my_app`/`C++`/
  非 ASCII/emoji 保留显示文本而不是被抹掉。
- 错误输入不进入公开面；`buildUnavailableStatus` 只拼固定文案 + public failure.message。
- 标点转义只影响 Markdown 渲染，`status-bar-model` 测试直接验证 tooltip 文本；真实宿主由
  `vscode.MarkdownString` 渲染。
