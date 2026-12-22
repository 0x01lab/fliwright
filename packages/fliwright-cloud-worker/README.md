# @fliwright/cloud-worker

设备电脑上的 Node.js 常驻 Worker，通过 CLI 启动并主动连接统一 Cloud Server。
不需要在设备电脑运行 Cloud Server、SQLite 或管理页面。

## 启动

Apple Silicon Mac 上登录桌面后，在 Cloud 的「Worker 主机 → 添加 Worker 主机」输入主机 ID，复制命令到终端执行。命令使用同版本的 `@fliwright/cli` 安装、配对和启动后台服务，含一次性配对码，请勿分享。已配对的主机可用 `npx --yes @fliwright/cli@0.1.2 worker start` 恢复。

需要 Node.js 26+。执行器支持 macOS/Unix 进程组；iOS 需要 macOS、Xcode 和对应 runtime，Android 需要 Android SDK。执行 Flutter 测试还需要 Flutter、仓库访问凭据和专用可重置设备。

仓库开发环境：

```sh
pnpm install
pnpm --filter @fliwright/cloud-worker... build
node packages/fliwright-cloud-worker/dist/main.js --help
node packages/fliwright-cloud-worker/dist/main.js run /PRIVATE/PATH/worker.json
```

部署到另一台电脑时，先构建，再导出仅含生产依赖的独立目录：

```sh
pnpm cloud:deploy-worker /NEW/worker-runtime
```

将整个目录复制到设备电脑，配置环境变量与设备工具后运行：

```sh
export PATH="/PATH/worker-runtime:$PATH"
fliwright-worker run /PRIVATE/PATH/worker.json
```

运行目录内含 `fliwright-worker` 启动器；将运行目录加入 `PATH` 后，配对和 Worker 子命令都可直接使用。也可通过安装包提供的同名 bin 启动。

## 配置和命令

Worker 根据 `serverUrl` 主动建立 `/api/worker/connect` WebSocket 连接（HTTPS 自动使用 WSS）。任务、扫描、设备清单、执行心跳和取消通知共用一个控制连接；空闲时等待 Server 的队列变化通知，不定时领取任务。旧 `pollMs` 配置已移除。报告文件及发布创建仍通过 HTTPS 上传。打包机只需出站访问公网 Server，无须公网 IP、端口映射或反向隧道；反向代理须转发 Upgrade 和 Authorization，模板见 Cloud 包的 `deploy/nginx.conf.example`。

Server 每 10 秒发送 WebSocket ping 保活，执行租约仍以默认 5 秒的执行心跳续租；设备在启动、WS 重连及本机状态变化时立即扫描上报，每 30 秒校准和续期。Android 使用 `adb track-devices`，iOS 真机使用 `xcdevice observe --both`，iOS 模拟器监听状态文件变化；事件合并 150ms，扫描和上报串行进行。原生监听失败会重试，周期扫描保留工具诊断；退出时停止监听进程。空闲连接断开后指数退避重连（上限约 30 秒并带抖动），不重放结果未知的请求；鉴权拒绝停止重连。执行中断线会终止所拥有的进程并保留槽位锁，需要显式 `recover`，重连不代表恢复设备租约。扫描断线也会中止，未完成扫描由原有租约过期处理。

向导生成的「安装并启动命令」通过标准输入传入十分钟内有效的一次性配对码。终端历史可能保留完整命令，请在可信主机执行。如需手动配对，可运行：

```sh
fliwright-worker pair https://cloud.example.com /PRIVATE/PATH/cloud-worker
```

CLI 会在终端安全地提示输入配对码，并在新建的私有目录中保存 `credentials.json` 和 `worker.json`（目录权限 `0700`，文件权限 `0600`）。配对后运行 `fliwright-worker run /PRIVATE/PATH/cloud-worker/worker.json`，然后在 Cloud 项目设置中选择 Worker。测试执行还需要在设备页纳管和启用设备，Cloud 自动分配槽位，主机自动启动对应的执行器。Cloud 数据库只保留凭据摘要。管理员可撤销已配对主机，撤销会关闭其 WSS 连接。

已有静态部署仍可复制 `deploy/worker.example.json` 到仓库外私有目录。`tokenEnv` 指定环境变量认证；配对 Worker 使用绝对路径 `credentialFile`。两种来源必须恰好配置一种。服务端登记 SHA-256 token 摘要与 Worker ID。不同电脑使用不同 Worker ID 和凭据。Server 配置示例见 [Cloud README](../fliwright-cloud/README.md)。

| 命令 | 行为 |
| --- | --- |
| `fliwright-worker run worker.json` | 发现设备、扫描仓库，自动跟随网页绑定管理执行器并上传结果 |
| `fliwright-worker pair <server-url> <new-directory> [--code <code>] [--start]` | 配对并保存私有凭据及配置。省略 `--code` 时从终端读取 |
| `fliwright-worker discover discovery.json` | 只检测上报，不需要执行目录、槽位或 reset 配置 |
| `fliwright-worker recover worker.json` | 核查原进程已停止、终止其拥有的进程组、重置设备并请求恢复隔离槽位 |
| `fliwright-worker retry-uploads worker.json` | 重传保留的报告，不重新执行测试或更改结论 |

所有命令均从环境变量读取凭据。`discover` 配置见 `deploy/discovery.example.json`，可选 `deviceTools: { adb, emulator, xcrun }` 指定扫描工具路径。扫描包含 iOS/Android 真机与模拟器，不自动启动或擦除设备。

最小配对配置可直接用于 `run`。工作目录默认是配置文件旁的 `runtime/`，每个槽位的生成配置、锁和 spool 位于 `runtime/slots/<slotId>/`。网页修改应用范围无需重启 Worker；取消纳管或禁用设备会停止对应执行器。已有纳管设备缺少槽位时，同步会自动补齐。默认的 iOS 模拟器重置依次执行 shutdown、boot 和 bootstatus，并保留设备数据。每次提交的测试计划按配置分组，同组用例在同一台模拟器上依次运行，首条用例前重启一次，逐条清理 App 和所属进程。默认 iOS 模拟器上，首条用例通过 Flutter 构建并安装 App。同一组连续执行且构建参数一致时，后续用例用 simctl 直接启动该安装，每次重新校验 VM 进程和 Bridge。断言失败不影响复用。安装变化或无法确认时恢复 Flutter 构建，清理失败时隔离槽位。Worker 或设备槽位发生切换后会重新确认设备状态并重置。独立任务在执行前后重置设备，真机及其他平台使用主机配置的 `resetCommands`。显式设备配置仍用于自定义执行及 `recover` / `retry-uploads`；恢复自动槽位时将其生成的 `worker.json` 传给 `recover`。隔离槽位和保留的锁不会被自动清除或重放。原生设备不得被多个槽位占用。

`run` 启动独立的仓库目录扫描控制循环。项目绑定后，该主机可以扫描对应仓库，扫描无需设备槽位。只有该 Worker 的只读凭据映射可用时，才在 `repositoryCredentialHomes` 中加入引用，例如 `{ "gitlab-readonly": "/private/worker/git-home" }`。目录收集器使用临时最小环境、独立进程组、固定 SHA、无 hook 的 checkout、5 分钟超时和 4 MiB 输出上限；测试模块顶层代码仍属于可信仓库代码，会在此隔离进程内导入。扫描器不接收 Cloud bearer token 或设备地址。`discover` 是明确的仅设备发现模式，不扫描或执行任务。

### 使用当前本地构建扫描 workspace 项目

如果应用通过 `workspace:*` 引用本机 Fliwright，独立 checkout 无法读取原来的兄弟目录。在 Fliwright 仓库打包当前构建：

```sh
node scripts/pack-local-packages.mjs /NEW/local-build-bundle
```

该命令构建 CLI、Vitest、Riverpod 插件及其 workspace 依赖，输出 tarball 和带 SHA-256 的 `packages.json`，并固定为这批构建所使用的 Vitest 版本。将整个 bundle 放在 Worker 主机的持久目录，在 Cloud 项目的安装命令中配置：

```json
{
  "program": "/ABSOLUTE/PATH/node",
  "args": [
    "/ABSOLUTE/PATH/fliwright-worker",
    "install-local-packages",
    "/ABSOLUTE/PATH/local-build-bundle/packages.json"
  ]
}
```

Worker 主机需要 npm 和 npm registry 访问。扫描安装时先校验 tarball 摘要，再在 checkout 内建立独立的临时安装目录。本地包和传递引用统一指向这批 tarball，应用的其他生产和开发依赖从 registry 安装，生命周期脚本禁用。原始 `package.json` 和 `pnpm-workspace.yaml` 保留。第三方下载缓存在 bundle 旁的 `npm-cache/`，中断后可复用已完成下载。该安装命令要求 checkout 尚无 `node_modules`，应代替普通的 Node 依赖安装步骤。执行复用扫描时安装的依赖。包更新时生成新的 bundle，更新 Cloud 安装命令并重新扫描。

iOS 项目使用 Flutter Swift Package Manager 时，扫描器会在收集目录前清理指向 checkout 外部的符号链接，包括指向全局 Pub 缓存的插件链接。请保留 `flutter run` 的依赖解析步骤，让 Flutter 在启动时重新生成插件链接。仅在扫描阶段执行 `flutter pub get` 并在启动参数中设置 `--no-pub`，可能导致 Xcode 找不到插件。

## 生命周期与常驻运行

### 服务监控与系统日志

`run` / `discover` 的服务监控独立于测试任务，启动时打印本地日志位置。
Cloud「Worker 主机」展示服务状态；operator/admin 可展开「服务诊断与日志」，
查看服务会话、PID、Node 版本、运行时间、RSS、事件循环延迟、后台组件状态和脱敏错误堆栈，
按级别、会话及关键字筛选、翻页，并下载当前查询的诊断 JSON（最多 100 条，非完整归档）。
同一身份有多个活跃会话时提示检查重复实例；服务状态不替代槽位租约或设备健康。

每 10 秒独立上报；35 秒未收到监控时显示「无法联系服务」，不将网络中断、休眠、
进程被杀或 OOM 混同为某个确定死因。未升级 Worker 显示尚无监控数据。
后台 inventory/catalog 循环意外退出会记录错误并停止主服务；单个槽位执行器失败则记录
`executor.failed` 并将服务标记为组件异常。执行任务日志可通过 requestId/attemptId/slotId 关联。

本地日志位于配置 `root/logs/worker.jsonl`；未设置 root 时位于配置文件旁
`runtime/logs/worker.jsonl`。每文件约 1 MiB，保留当前文件与三个轮转文件；日志文件权限
0600、目录 0700。Cloud 保存每台主机最近 7 天且最多 2000 条、最多 50 个会话
（页面显示最近 10 个）。离线上报失败不终止业务，重连后按批重传仍保留的日志，
Cloud 按会话和序号去重；本地日志轮转后已淘汰的未上传记录无法恢复。

服务或 Cloud 已停止时，仍可离线读取最近 100 条：

```sh
fliwright-worker logs /PRIVATE/PATH/cloud-worker/worker.json
# 仓库内
pnpm cloud:worker logs /PRIVATE/PATH/cloud-worker/worker.json
```

未捕获异常或未处理 Promise 拒绝先同步写 fatal 日志再以状态 1 退出；不会继续使用
异常后的进程。SIGKILL、主机断电和内存耗尽可能无法执行日志代码：Cloud 保留最后
心跳，下次启动记录上次未正常退出，再结合 launchd/systemd 和操作系统日志定位。
服务日志不自动清除 `slot.lock`，也不自动重放执行中的任务。

任务启动失败另保留在槽位 spool 下的 `commands.log`、`executor.log`（若产生）、
`worker-timeline.jsonl` 和 `result.json`。Flutter stdout/stderr 与 VM 验证结果会记录到
命令日志；明确的 Bridge 协议不兼容会立即失败，并在时间轴显示客户端/Bridge 版本。
结构化服务日志在落盘前、服务端在保存前均执行凭据脱敏；不采集完整环境变量或配置文件。

### 执行工作区与磁盘保留

扫描成功后，Worker 将项目及依赖保留在 `root/catalogs/projects/<catalogId>/`。用例和套件运行前校验本地 checkout 的提交，然后直接在该项目目录中执行。Cloud 会把任务分配给扫描该目录的 Worker，并依次分配使用同一目录的任务。升级前的扫描记录或已删除的本地目录需要重新扫描，再从新目录提交运行。扫描工作区独立于任务保留策略。

Worker 默认采用独立 clone。在受信任的项目上，可在 Worker 配置中设置 `"catalogCheckout": "worktree"`。新扫描会按项目、仓库和凭据引用复用 `root/catalogs/repositories/` 下的 bare Git 缓存，每个 Catalog 各自检出固定提交，并在自己的目录里安装和构建。worktree 共享 Git 对象和配置，同一主机的设备与测试数据仍按槽位租约和重置配置管理。失败扫描会移除自己的 worktree。已就绪的目录沿用现有保留规则，供已扫描版本重跑。

每个槽位使用 `root/slots/<slotId>/spool/<attemptId>/` 隔离日志、原始结果和报告。
报告完整导出后删除重复的 `runs/`；上传成功后删除本地 `bundle/` 和上传凭据。
上传失败保留报告包供 `retry-uploads` 使用；导出失败保留原始 `runs/`。
补传成功也会释放报告包，后续不会重复上传该包。日志、结果和 Worker 时间线保留供本机诊断。

槽位启动领取任务前、任务完成后、显式恢复成功后及补传时，都会清理历史记录。
默认每个槽位最多保留最近 20 次、7 天、1 GiB、10000 个文件/目录/符号链接，
任一限制达到即淘汰较旧记录；单次记录超过容量限制也会被淘汰。**待补传报告同样受限**，
超过保留期限或预算后无法再从该 Worker 补传。长期空闲期间不额外启动清理定时器。
这些限制针对非活动的本机历史数据，当前执行和仍带 `slot.lock` 的未恢复任务不会被自动删除；
不限制一次运行中的峰值工作区，也不替代 Cloud Server 已上传报告的保留策略。

可在主机 `worker.json` 中覆盖 `spoolRetention`，配置会传递到每个槽位；独立槽位配置也支持同一字段：

```json
{
  "spoolRetention": {
    "maxAttempts": 20,
    "maxAgeHours": 168,
    "maxBytes": 1073741824,
    "maxFiles": 10000
  }
}
```

升级后会在确认旧任务的进程已停止后清理历史工作区；只读目录可删除，符号链接的外部目标不会被遍历或修改。
清理失败会保留槽位锁，需要排查磁盘权限或进程状态后显式恢复。`retry-uploads` 与执行、恢复共用槽位锁，
应在槽位未执行且已恢复时运行。运行目录属于本机数据，不应提交 Git。

终端启动后 Worker 常驻，SIGINT/SIGTERM 请求停止；正在执行的任务按原有取消、证据导出和清理流程结束。崩溃、失联或清理失败会保留 `slot.lock`。配对的主机可在 Cloud 的「Worker 主机 → 主机详情 → 设备与槽位」接收恢复请求。主机按本地配置清理和重置设备，成功后才通知 Cloud 解除隔离。手动部署的独立槽位使用 `recover`；不要手动删锁。

macOS 使用 `deploy/com.fliwright.cloud.worker.plist` 模板交给 launchd。替换 Node、Worker 目录、Flutter、PATH、配置、日志和凭据；在可使用 Simulator 的登录用户会话运行。Linux 可由 systemd 运行同一个 CLI；iOS Worker 必须部署在 Mac 上。进程管理器负责开机启动与异常重启，Worker 本身不安装后台服务。

## 包职责

- `@fliwright/cloud-worker`：本机设备上报、任务执行、进程监督、重置与报告上传。
- `@fliwright/devices`：可复用的本机设备扫描，不依赖 Cloud。
- `@fliwright/cloud-protocol`：共享协议、WebSocket 控制客户端、HTTP 上传客户端和上传路径约束，不依赖设备扫描或 Server。
- `@fliwright/cloud`：集中队列、租约、设备策略、报告与管理页面。Worker 的 Cloud devDependency 仅用于真实网络集成测试，不进入生产部署。

## 扫描失败诊断

Cloud 的扫描记录保留阶段与可处理的失败原因：Git 认证、缺少依赖、未声明场景、只读 checkout 写入、超时和资源限制。任意仓库 stderr 不会直接发布，未知错误使用通用提示。

扫描会在 Worker 工作区移除指向仓库外部、目标缺失或循环引用的符号链接，并保留仓库内有效的文件、目录及链式链接。安装依赖后会再次清理，收集用例期间将 checkout 设为只读，收集结束后恢复原有权限供测试和构建使用。如果测试或构建依赖被移除的内容，需要将依赖放入仓库或通过安装命令提供。
