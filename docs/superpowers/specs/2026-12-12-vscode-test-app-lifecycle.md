# VS Code 测试应用生命周期

Tests 视图、CodeLens 和工作区运行共用同一套 VS Code 工作区设置。`testAppStart` 决定应用来源，`testAppFinish` 决定整次运行结束时的处理。

| 启动方式 | 默认收尾 | 可选收尾 |
| --- | --- | --- |
| `attach` | `reset-home` | `keep-alive` |
| `build-install` | `stop-app` | `reset-home`、`keep-alive` |
| `fixture` | 由测试夹具处理 | 由测试夹具处理 |

- `attach` 使用运行开始时编辑器连接的 VM Service。测试子进程退出并完成证据写入后，通过原连接重置到 `testAppHomeRoute`。连接已替换时，跳过复位。复位失败单独提示，保留原测试结果。
- `build-install` 由 CLI 的管理流程在选定设备上启动 Flutter。若需要保持连接，编辑器接管启动器和 VM Service 转发，直到下次托管启动或扩展停用。需要恢复设备状态的原生 Android 安装流程执行停止和恢复。
- `fixture` 把应用的准备、运行和清理交给测试夹具。测试前的业务状态继续由 `TestScenario` 定义。
- **Record After Test** 使用编辑器连接的应用，保留测试结束时的页面作为录制起点。
