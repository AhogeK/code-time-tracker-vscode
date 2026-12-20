# ui — scenarios

> 来源：P4 实现与两轮三路评审修复（`src/ui/**`、`src/webview/**`、`.omp/acceptance/p4-ui/`）
> 最后确认：2026-12-18 ｜ 适用范围：状态栏/面板/命令异常的诊断与处理 ｜ 状态：**已核实**

触发 → 判断 → 动作。

## 状态栏

| 触发 | 判断 | 动作 |
|---|---|---|
| 状态栏显示旧周期/旧项目值直到新刷新完成 | 当前 run 被新触发 supersede 时仍渲染了旧结果 | 确认 `StatusBarController.runOnce` 在 await 后检查 `generation !== this.generation`；`refresh()`/`dispose()` 递增 generation；测试 `should discard an in-flight result superseded by a setting change` |
| 命令 Refresh 后刷新失败但没弹错 | 初始 caller 被设置/周期触发取代时提前 resolves `undefined` | `refresh()` 所有调用者进同一 waiter 集，只在非 stale run 应用后 resolve 该 run 的 public failure；测试 `should resolve an initiating refresh with the applied rerun failure` |
| 周期切换后状态栏时间不动 | `nextBoundaryEpochMs` 用错墙钟 vs epoch；或 `total` 无边界定时器是设计 | 边界用真实 epoch；`total` 无定时器；周期性 30 s 刷新仍生效；检查 `armBoundaryTimer`/`handleSettingsChanged` |
| Current Project Only 显示 `00:00:00` 且提示无项目 | 当前活动编辑器不是可解析的 `file` 项目（untitled/remote/无工作区文件） | 预期：不回退全项目；`resolveCurrentProjectName()` 返回 `undefined` 时 `buildStatusBarContent` 置零并给 no-active-project tooltip |
| 状态栏显示 unavailable 且 warningBackground | DB 缺失/旧 schema/打开失败；初始化重试失败 | 看 Output `Code Time Tracker` 脱敏日志；面板 Retry 或下次 30 s/菜单 Refresh 会重新 `initialize()`；tooltip 只含固定公开文案 |
| 切换周期/项目后状态栏写入错到 `.vscode/settings.json` | `updateWindowSetting` 目标选择逻辑被绕过 | 只在 `configuration.inspect(key).workspaceValue !== undefined` 时写 Workspace，否则 Global；测试覆盖三种情况 |

## 统计面板与 Webview

| 触发 | 判断 | 动作 |
|---|---|---|
| 面板空白/无数据 | CSP 阻止脚本或资源未打包；或消息被 fail-closed 丢弃 | `pnpm run compile` 生成 `dist/webview/main.js` + `main.css`；检查 HTML CSP/nonce、`localResourceRoots`、菜单/命令路径；打开 DevTools Console 看协议/解析错误 |
| 面板错误后点 Retry 无反应 | 检查真实点击是否落在按钮；handler `retry()` 调 `requestRefresh` 经 `handleMessage` 触发 `requestLoad`；若数据仍错会再次显示公开错误 | 先确认 `dist/webview/main.js` 是最新构建；`loading`→`snapshot/error` 状态变化；用宿主真实点击验收，AXPress 对 webview 内按钮不保证触发 |
| 面板显示旧数据后重开/显示 | 单例 reveal 应 `requestLoad`；若在飞则只排一次 rerun | 检查 `StatisticsPanelController.show()`/`refresh()` 的 generation/loadToken；面板 dispose 后应新建 |
| 字体/布局在窄面板溢出 | 固定 `minmax(16rem,1fr)` 或不可换行 value | 使用 `minmax(min(16rem,100%),1fr)`、bar row `minmax(0,1fr)`、局部 `overflow-x:auto`；200% zoom 与约 700 px 窗口实测 |
| 周小时热图读屏不可用（DOM 版） | 网格 `role=img` 导致子 cell `aria-hidden`/不可访问 | 网格改 `role=group`，每格 `role=img` + `aria-label`（周几/小时/时长）与 `title`；表格保留 |
| ECharts canvas 图表读屏不可用 | canvas 内容对 AT 不透明；此前 DOM 每格 `aria-label` 丢失 | 宿主 `role=img` + `.visually-hidden` 完整数据表；周热力图再用 `.visually-hidden` `role=group` + 168 格 `role=img aria-label`（含零格）；`expandWeekHourCells` 零填充稀疏数据 |
| 主题切换后 canvas 颜色陈旧 | body class 只在主题 kind 变化时翻转，同类主题切换不触发 | 扩展监听 `window.onDidChangeActiveColorTheme` → `theme` 消息 → webview 重绘最后快照 |
| 项目 tooltip 里 `my_app` 显示成 `my app` | 使用了旧 allowlist 清洗 | 用 `escapeMarkdownInline`（反斜杠转义标点、保留显示文本）；`supportHtml=false`/`isTrusted=false` |
| 祖先为 1970 边界时快照校验失败 | 严格 parser 拒绝了 `year < 1970` 的 yearly 日期 | `isDateText` 手动校验 4 位年份/闰年/月日（1..9999），允许 1969 溢出日期；加入 `MIN_WALL_CLOCK_MS` 往返测试 |

## 命令/菜单/测试

| 触发 | 判断 | 动作 |
|---|---|---|
| 状态栏菜单 Refresh 只刷新状态栏不刷新面板 | 菜单回调绕过了共享 refresh 路径 | 命令与菜单都走 `refreshStatisticsSurfaces(statusBar, panel, onStorageDisabled)`；见 extension 测试 |
| test 模式下点击统计/菜单返回 disabled 文案 | 无专用 `CTT_TEST_DATABASE_PATH` 时扩展不创建 client 且不创建 item；命令按设计返回固定 disabled 消息 | 检查运行模式与 `resolveDatabasePathForMode`；不要为此在测试模式打开共享库 |
| 隐私门（preflight）报新测试文件命中路径/token/邮箱 | `scripts/preflight.sh` 扫描 tracked+untracked 新文件/变更行 | 测试占位符避开家目录绝对路径、长 API key/token 前缀、JWT、长 Bearer、邮箱、`-100...` 长数字等模式；断言必须检查**实际注入**的同一个占位符（避免空断言） |
| 宿主验收窗口被 yabai 固定/移动/宽高异常 | 本机 yabai 管理测试 VS Code 窗口 | 启动后先按 PID `yabai -m query --windows` 查窗口 id/浮动状态/宽高；必要时 toggle float 并显式设置/确认正常宽高，再截图/交互；不要把操作者自己的 VS Code 窗口算进去 |
