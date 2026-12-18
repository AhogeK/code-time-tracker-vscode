# import-export — scenarios

> 来源：P5 实现与真实宿主验收（`src/import-export/**`、`src/ui/data-transfer*.ts`、`.omp/acceptance/p5-import-export/`）
> 最后确认：2026-12-19 ｜ 适用范围：导入导出异常的诊断与处理 ｜ 状态：**已核实**

触发 → 判断 → 动作。

| 触发 | 判断 | 动作 |
|---|---|---|
| 导出提示 `The selected export path is not allowed.` | 目标是活动/默认共享 DB 或其 `-journal`/`-wal`/`-shm`，或是其符号链接/硬链接/大小写变体 | 选择其他绝对路径；检查 `databaseProtectionPaths(databasePath)` 与 `isProtectedTargetPath`；不要放宽保护目标校验 |
| 导出提示 `The export file location changed while writing.` | 保存目标父目录在导出期间被 symlink/替换或 inode 改变 | 重新选择目录；确认 `assertExportTargetUnchanged` 前后两次校验；保留已有目标文件 |
| 导入提示 `The selected file is not valid JSON.` / `Unsupported export version.` | 文件不是 JSON，或根 `exportVersion` 不是 `"1.0"` | 用插件导出的 v1.0 文件；错误不会泄露文件内容/路径 |
| 导入提示 `Invalid session at row N: ...` | 第 N 行字段类型/长度/UUID/日期/`endTime <= startTime` 非法，或存在未知字段 | 修复对应行后重试；整批校验在写库前完成，不会部分写入 |
| 导入结果 `skipped > 0` | 文件中会话 UUID 已存在（大小写不敏感）或命中了软删行 | 正常去重；既有行保留，不覆盖；`imported + skipped = total`（`failed=0`） |
| 导入部分失败但已写入若干会话 | 某块写入中途失败并返回带 `imported` 计数的 `DataTransferError` | UI 仍刷新状态栏/面板，并显示固定错误；不要重试整个文件而不检查已部分导入；查看 `service` 分块/计数 |
| 文件保存成功但目标目录没有文件 | 先检查保存对话框实际返回路径与当前工作目录（自动化操作尤其容易点到错误路径）；检查导出请求是否使用 `/` 结尾或相对路径 | 通过真实宿主 AX/对话框确认目标；核对 `service.exportToFile` 的 `resolveExportTarget` 与日志；清理误写到其他目录的验收文件 |
| 导入时出现 `A data transfer is already in progress.` | 另一个导出/导入命令仍在运行，单飞 busy 未释放 | 等待当前进度结束；检查 `createDataTransferFlows` 的 `runExclusive`/`finally`；不要并行触发 |
| 真实宿主验收窗口被 yabai 平铺/宽高异常 | 启动后未先检查窗口 id、浮动状态与实际宽高 | 按 PID 查 `yabai -m query --windows --pid <pid>`，必要时 toggle float 并显式设置/确认宽高后再操作；结束按 PID 清理 |
| 测试文件隐私门报路径/token | 测试断言或 fixture 使用了本地绝对路径、长 token/邮箱等模式 | 用短临时路径与合成 token，断言检查实际注入值；只报位置不回显内容 |
