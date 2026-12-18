# tracking — practices

> 来源：P2 实现与宿主测试（`src/test/{tracker,controller,activity,project,platform,extension}.test.ts`）
> 最后确认：2026-12-18 ｜ 适用范围：实现/调试追踪层时的具体做法 ｜ 状态：**已核实**

## 代码结构

- 纯状态机 `src/tracking/tracker.ts` 不 import `vscode`；宿主适配 `src/tracking/controller.ts` 才 import。
- 纯辅助 `activity.ts`（`isMeaningfulChange`、`classifyDocument`）与 `project.ts`（`resolveProject`、
  `sanitizeProjectName`）不依赖宿主，直接单测。
- `extension.ts` 只做装配：输出通道/命令、模式感知的数据库路径、背景 `initialize()`、创建控制器、推入
  `context.subscriptions`、`deactivate()` 有界收口。业务规则不要写进 `activate`。

## 注入点（测试用）

| 注入点 | 用途 |
|---|---|
| `clock: () => Date` | 事件时间与 `now` 都取自它；测试手动拨时钟 |
| `scheduler: TrackingScheduler` | 用 `{startInterval, stopInterval}` 手动调度器替换 `setInterval` |
| `isWritableFile: (fsPath) => Promise<boolean>` | 绕开真实 `fs.access` 与 2 s 缓存 |
| `isWindowFocused: () => boolean` | 测试宿主窗口可能不聚焦，测试注入 `() => true` |
| `ownerProvider: () => OwnerScope` | 后续阶段提供 bound 作用域；P2 用 `{kind:'unbound'}` |

## 宿主测试写法（真实 Extension Host）

- `createFixtureDatabase` 建临时库；`StorageClient(WORKER_SCRIPT, databasePath)` 初始化；
  `TrackingController` 传入该 client 与手动未调度的 scheduler；测试从不用真实 `setInterval`。
- 编辑真实文件：`openTextDocument` → `showTextDocument` → `editor.edit(...)`，触发真实
  `onDidChangeTextDocument`；`flush()`/`tickIdle()` 后查询 `listByTimeRange`。
- 时钟节拍：每次编辑后 `advance(...)`，否则会话可能落在同一秒被判退化；检查点测试推进 31 s 但不跨
  60 s 空闲阈值，再 `tickIdle()`。
- 只读文件：`chmodSync(0o444)` 后编辑应不产生行；untitled 文档同样不产生行。
- `deactivate()` 幂等：`dispose()` 二次调用无副作用；dispose 后拨时钟 + `tickIdle()` 不再写行。

## 调试与日志

- 日志只允许 `projectName`、`language`、错误码、数量/计数类信息；不要打印路径或文件内容。
- 存储错误通过 `describeStorageFailure`（`code: message`）记录；不把 Error 对象直接交给 logger。
- 排查"没记录"：先确认窗口聚焦、文档是活动编辑器文档、scheme 为 `file`、文件可写、秒精度非退化。

## 常用命令

```bash
pnpm run check-types && pnpm run lint           # 静态
pnpm run compile && pnpm run compile-tests      # 建 worker 包 + 测试 out/
bash scripts/preflight.sh --test                # 完整本地门（含真实宿主）
```

- 测试宿主窗口默认不聚焦：直接用真实窗口聚焦状态测活动会假失败，必须注入 `isWindowFocused`。
- 修改存储原语后重跑 `pnpm run compile`（worker 打包产物 `dist/storage-worker.js` 不会自动更新）。
