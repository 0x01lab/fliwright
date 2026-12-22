# Cloud 部署与运维

## Mac mini 快速启动

使用已登录桌面的 Apple Silicon Mac 和原生 Node.js 26+。无需解压或全局安装。

```sh
npx --yes @fliwright/cli@0.1.2 cloud start
```

打开 [Worker 主机](http://127.0.0.1:4780/workers)，点「添加 Worker 主机」，输入主机 ID，生成配对码。复制「安装并启动命令」并在同一台 Mac 上执行，等待「主机在线」。命令含一次性配对码，请勿转发。运行 Flutter 任务前仍需准备 Xcode、Flutter、项目依赖和专用设备。

- 初始化时可以追加 `--port 4780 --gitlab gitlab.example.com` 指定端口和 GitLab 仓库域名。默认仅允许本机访问。团队访问仍需按下文配置 HTTPS 和身份代理。
- 也可用 `npm install -g @fliwright/cli@0.1.2`，再运行 `fliwright cloud start`。CLI 在首次启动时按需安装同版本的服务包。
- `cloud` 和 `worker` 均支持 `start`、`status`、`stop`。服务保存在 `~/.fliwright/services/`，登录桌面后自动启动。每个用户管理一套本机服务。启动不会覆盖已有配置。升级前先停 Worker，再停 Cloud 并备份整个服务目录。

## 目录约定

程序入口与工作目录无关，使用绝对配置路径即可在任何目录启动。

| 内容 | macOS 示例 | Linux 示例 |
| --- | --- | --- |
| Server 程序 | `~/services/fliwright-cloud/` | `/opt/fliwright-cloud/` |
| 私有配置 | `~/.config/fliwright-cloud/server.json` | `/etc/fliwright-cloud/server.json` |
| SQLite / 报告 | `~/Library/Application Support/FliwrightCloud/server/` | `/var/lib/fliwright-cloud/` |
| 进程监督 / 日志 | launchd / `~/Library/Logs/` | systemd / journald |

在开发机执行 `pnpm cloud:deploy /NEW/RELEASE/PATH`，把生成目录复制到目标机器。
Worker 使用 `pnpm cloud:deploy-worker /NEW/WORKER/RELEASE/PATH`，独立部署在设备主机。
构建机与目标机须使用相同操作系统和架构，目标机需要 Node 26+。

## 配置

本机试用：`node /PATH/fliwright-cloud init /PRIVATE/CONFIG/DIRECTORY`，生成 loopback
模式配置。团队部署从 `server.example.json` 复制配置，设置 publicUrl、用户、仓库主机
allowlist 和 dataRoot；使用 `env:` 引用运行环境中的 proxy/publication secrets。
Linux 模板设置 `dataRoot` 为 `/var/lib/fliwright-cloud`，运行账户为 `fliwright`。
配置目录权限 0700，配置和环境文件权限 0600，运行账户须能读配置、写数据目录。

团队浏览器登录沿用 `nginx.conf.example` + GitLab OIDC；Server 监听 loopback，
不要保留本地试用配置里的 `localUser`。代理转发 Worker WebSocket Upgrade。
`publicationSecret` 必须稳定保存，后续启动和上传重试继续使用同一值。

## Docker Compose

在仓库外准备团队部署配置，以 [`server.docker.example.json`](./server.docker.example.json)
为模板填写 HTTPS 域名、用户和 Git 仓库主机。保留容器内的 `host`、`port` 和 `dataRoot`，
由容器接收端口转发并将 SQLite 和报告写入 `cloud-data` 命名卷。
在私有 `server.env` 中设置 `FLIWRIGHT_CLOUD_PROXY_SECRET` 和
`FLIWRIGHT_CLOUD_PUBLICATION_SECRET`。容器以 `node` 用户（UID 1000）运行，
挂载的 `server.json` 需授予该 UID 读取权限。Compose 以只读方式挂载配置。

在仓库根目录运行：

```sh
export FLIWRIGHT_CLOUD_CONFIG_FILE=/PRIVATE/PATH/server.json
export FLIWRIGHT_CLOUD_ENV_FILE=/PRIVATE/PATH/server.env
docker compose -f packages/fliwright-cloud/deploy/compose.yaml up --build -d --wait
curl --fail http://127.0.0.1:4780/healthz
docker compose -f packages/fliwright-cloud/deploy/compose.yaml logs -f cloud
```

Compose 默认只在宿主机 `127.0.0.1:4780` 发布端口，由宿主机的
[`nginx.conf.example`](./nginx.conf.example) 配置 HTTPS、浏览器身份和 Worker WebSocket 转发。
若需换端口，设置 `FLIWRIGHT_CLOUD_HOST_PORT` 并同步更新 nginx 上游和健康检查地址。
Worker 继续部署在设备主机，通过公开的 HTTPS 地址连接。重建容器时 Compose 会复用
数据卷。升级前停止 Worker 和 Server，备份私有配置、密钥及 `cloud-data` 数据卷，再用
同一 Compose 项目名运行 `up --build -d --wait`。

## macOS launchd

复制 `com.fliwright.cloud.server.plist` 到运行账户的 `~/Library/LaunchAgents/`。
替换模板中的 Node 绝对路径、部署目录、配置、日志和私有环境变量；创建日志目录并把
plist 权限设为 0600。Node 可通过 `command -v node` 确认，必须为 26+。

```sh
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/com.fliwright.cloud.server.plist"
launchctl print "gui/$(id -u)/com.fliwright.cloud.server"
tail -n 80 "$HOME/Library/Logs/fliwright-cloud-server-error.log"
```

停止和重启：

```sh
launchctl bootout "gui/$(id -u)/com.fliwright.cloud.server"
# 更新部署目录或 plist 后重新 bootstrap
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/com.fliwright.cloud.server.plist"
```

模板在登录时启动，异常退出后自动重试；主动正常退出不会反复拉起。
这是 User Agent，重启后仍需该运行账户登录。iOS Worker 使用自己的 launchd 模板及
独立 root/槽位，避免共享本地 `slot.lock`；故障后先按 Worker recover 流程核查。

## Linux systemd

创建专用 `fliwright` 运行账户，将程序部署到 `/opt/fliwright-cloud`，配置存放到
`/etc/fliwright-cloud/server.json`。创建仅该运行账户可读的
`/etc/fliwright-cloud/server.env`，写入 `FLIWRIGHT_CLOUD_PROXY_SECRET=...` 和
`FLIWRIGHT_CLOUD_PUBLICATION_SECRET=...`，与 JSON 中的 `env:` 引用保持一致。
复制 `fliwright-cloud.service` 到 `/etc/systemd/system/`，将 ExecStart 的 Node 路径
替换为实际 Node 26+ 路径。`StateDirectory` 会创建 `/var/lib/fliwright-cloud`。

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now fliwright-cloud
sudo systemctl status fliwright-cloud
sudo journalctl -u fliwright-cloud -n 80 --no-pager
```

```sh
sudo systemctl stop fliwright-cloud
sudo systemctl start fliwright-cloud
```

## 健康检查与升级

Cloud「Worker 主机」的「服务诊断与日志」提供独立于测试结果的主机服务监控。
operator/admin 可检查会话、组件错误、最近心跳和关联任务；Worker 无法连接时在主机运行
`fliwright-worker logs /PRIVATE/PATH/worker.json`。页面「无法联系」仅表示监控超时，
须结合进程监督日志确认网络中断、进程退出、OOM 或主机休眠。
macOS 模板将 stdout/stderr 写入 `~/Library/Logs/fliwright-cloud-worker*.log`；
Linux 使用 `journalctl -u <worker-unit> -n 100 --no-pager`，异常重启由 launchd/systemd 负责。
Server 未处理的 HTTP 5xx 错误也输出带 requestId、路由和脱敏堆栈的 JSON 到 stderr。
升级 Server 与 Worker 后重启才会启用新监控；仅刷新网页不会升级运行中的 Worker。

```sh
node /PATH/fliwright-cloud health /PRIVATE/PATH/server.json
```

命令检查配置的后端 `/healthz`，5 秒超时，失败返回非零。它不验证 HTTPS 身份代理、
设备在线或任务执行结果；团队部署还需检查公开网页及 Worker 连接。

升级时先停止 Worker 和 Server，对 SQLite 和报告做一致备份，保留原私有配置。
使用新的部署目录替换代码路径，启动 Server 并检查 health，再按需恢复 Worker。
不要把配置、数据库、报告或 spool 放在版本发布目录内。
