# serve-sim 与 Fliwright Cloud 实时测试预览调研

调研日期为 2026 年 12 月 2 日。结论是可以在 macOS Worker 上用 serve-sim 采集 iOS 模拟器画面，再经 Cloud 提供运行中的只读预览。首版值得验证按需开启的 H.264 链路。该能力适用于 iOS 模拟器，Android 和 iOS 真机需要各自的采集实现。[serve-sim README][readme] · [模拟器采集实现][frameworks]

## 上游采集与播放

- **运行环境。** npm 注册表当前版本为 `0.1.49`。上游要求 macOS、Xcode 的 `simctl` 和 Node.js 20+。采集通过 Swift 原生模块读取模拟器 framebuffer，再用 VideoToolbox 编码，无需改 Flutter app。发布包中的原生模块包含 arm64 和 x86_64。README 的 arm64 限制描述的是旧 helper，首轮仍以 Apple Silicon Worker 为目标，Intel 运行情况待实测。模块依赖 Xcode 的私有 CoreSimulator 和 SimulatorKit，接入后需在实际 Worker 镜像及 Xcode 版本上验证。[npm 发布记录][npm] · [运行要求][readme] · [原生模块构建][native-build] · [模拟器框架加载][frameworks]
- **发布版本的传输。** `/stream.avcc` 是持续的 HTTP 字节流。每个消息有 4 字节大端长度和 1 字节类型，载荷是 `avcC` 解码配置、H.264 关键帧或增量帧，也可能是用于先显示画面的 JPEG。浏览器可用 WebCodecs 解码到 `canvas`。`/stream.mjpeg` 提供逐帧 JPEG。上游 `main` 另外支持同一路径升级为 WebSocket，并在其 tunnel 模式下将 H.264 目标码率设为 5 Mbps。Cloud 可以用自己的媒体连接转发发行版的 HTTP 流。[发行版路由][release-routes] · [AVCC 格式][format] · [WebCodecs 播放器][decoder] · [main 的 AVCC WebSocket][main-ws] · [main 的 tunnel 文档][main-tunnel]
- **码率与帧率。** 默认平均码率目标随像素数变化，范围为 6–30 Mbps。按上游公式，1206×2622 的模拟器以 60 fps 编码时，目标约为 19 Mbps。`--max-bitrate` 可下调 VideoToolbox 的平均码率目标，规划峰值网络容量时仍需实测。发行版预览使用原始 framebuffer 尺寸，H.264 编码器以 60 fps 为期望帧率。`record --fps` 针对 MP4 录制，预览若需要降尺寸或帧率，需调整采集或编码路径。[码率计算][bitrate] · [VideoToolbox 参数][encoder] · [预览编码帧率][capture-fps] · [CLI 参数][cli-options]
- **Worker 接入方式。** npm 对外提供 CLI、`./middleware` 和 `./state`。首版可把固定版本的 CLI 作为受监督的本机进程，绑定 loopback，显式指定租约中的模拟器 UDID，由 Worker 订阅 AVCC。`--no-preview` 与 `--detach` 仍启动有控制路由的服务，且其启用流程可能复用设备状态或终止占用端口的进程。Cloud 应只发布预览媒体，避免将模拟器的输入与管理路由转发给观看者。[包导出][exports] · [本地 helper 启动][helper] · [HID/编排路由][controls]
- **一台设备一路采集。** 发行版为每个 AVCC 订阅建立编码器。建议每个正在观看的运行实例只建立一路本机 AVCC 订阅，由 Cloud 分发给该运行的观看者。加入进行中的直播时，需要提供解码配置，并从关键帧开始解码，或使用 JPEG 显示等待中的画面。慢客户端积压时可以丢弃待发送的数据并等下一关键帧恢复，避免延迟累积。[原生 AVCC 订阅][capture-subs] · [AVCC 格式][format] · [上游慢消费者说明][main-ws]

## Fliwright 接入方式

1. **Worker 随当前执行启动预览。** 槽位执行器已持有目标设备和运行租约，测试开始前会进入 `running`。在 Cloud 的运行详情页加一个「实时画面」入口，第一位观看者打开时，Worker 用租约中的 UDID 启动固定版本的 serve-sim 本机进程，订阅 `/helper/<UDID>/stream.avcc`。只有 Worker 访问该进程。最后一位观看者离开、测试结束或取消、租约丢失时，关闭媒体连接并停止采集。[设备槽位执行器][worker-host] · [Worker 停止信号][worker-lifecycle] · [测试启动阶段][running] · [运行详情页][request-ui] · [发行版设备路径][helper-path]
2. **媒体走独立连接。** Worker 可以沿用现有控制连接接收预览启停通知，通过独立出站 WSS 将视频送到 Cloud。当前 `/api/worker/connect` 只收 JSON，承载租约、心跳和取消。Cloud 在观看端复用运行详情的登录和访问范围，在媒体上传端验证 Worker 身份及当前 `attemptId`、槽位和租约 `generation`，并在租约被撤销或切换时关闭流。浏览器可经同源 HTTP 流接收 AVCC，独立的媒体路由需验证反向代理的流式转发和超时。Cloud 转发编码结果，给每位观看者设置发送队列上限，避免慢连接拖累测试或其他观众。[Worker 控制协议][control] · [运行读取授权][request-auth] · [租约校验][lease-auth] · [Nginx 模板][nginx] · [浏览器 AVCC 解码规范][webcodecs]
3. **预览按需开启。** 运行详情已有 Worker 执行时间轴和现场日志，画面适合放在同页。首版聚焦 macOS Worker 上的 iOS 模拟器和只读观看，测试结束后由现有的报告入口跳转到 Replay。预览仅在观看期间转发内存中的帧。编码或浏览器解码不可用时，可以考虑低频 JPEG 作为降级，发送速率按实际字节和帧率限制。[执行时间轴][timeline-ui] · [报告跳转][request-ui] · [报告截图][replay-ui]

## 带宽和流量

按 Cloud 转发一次 Worker 上传、每位观看者一份下行计算。若每路平均码率相同，**Cloud 入站 ≈ 正在被观看的执行数 × 码率，Cloud 出站 ≈ 正在播放的浏览器数 × 码率**。下表使用十进制单位，不含协议开销和瞬时波动。

| 平均码率 | 每位观看 10 分钟 | 每位观看 1 小时 |
| --- | ---: | ---: |
| 1 Mbps | 75 MB | 0.45 GB |
| 1.5 Mbps | 112.5 MB | 0.675 GB |
| 2 Mbps | 150 MB | 0.9 GB |
| 5 Mbps | 375 MB | 2.25 GB |
| 6–30 Mbps | 450 MB–2.25 GB | 2.7–13.5 GB |

- **少量同事按需查看。** 若实测平均 1.5 Mbps，1 位同事看 10 分钟，Worker 上传和 Cloud 出站各约 112.5 MB。同一执行再多一位观看者，Cloud 出站翻倍，Worker 仍上传一路。无人观看时不产生视频流量。
- **多设备并行。** 10 路执行各有 2 位观看者，按每路 1.5 Mbps，Cloud 入站约 15 Mbps、出站约 30 Mbps。持续一小时会产生约 6.75 GB 入站和 13.5 GB 出站。若实际平均码率为 6 Mbps，相同并发的出站会达到 120 Mbps。
- **MJPEG 的成本取决于图片大小。** 假设每帧 JPEG 平均 40 KB，10 fps 约 3.2 Mbps，60 fps 约 19.2 Mbps，1 fps 的截图预览约 0.32 Mbps。上下文复杂度、分辨率和发送频率会改变实际值。H.264 的 `--max-bitrate` 只调整 H.264 编码目标，MJPEG 需要自己的限速。[上游码率实现][bitrate] · [VideoToolbox 参数][encoder]

## 首轮验证

建议先在专用槽位用一条真实 Flutter 测试验证 `--max-bitrate 1.5` 和 `2`，同时覆盖静态页面、快速滚动和动画。记录首帧、画面延迟、实际入站和出站的平均值及峰值、Worker CPU 与测试耗时变化。再测同一执行加第二位观看者、多设备同屏、弱网、取消和断线，确认没有观众时停止采集，且租约切换后旧连接无法继续观看。若低码率下原生尺寸文字或动画不可用，下一步评估降低编码尺寸和帧率。以上为源码和发布包核对以及带宽估算，尚未在 Fliwright Worker 上实测。

[readme]: https://github.com/EvanBacon/serve-sim/blob/5d75ec4a1248de58d3fea785649de126c186e6e2/README.md#install
[npm]: https://registry.npmjs.org/serve-sim/0.1.49
[native-build]: https://github.com/EvanBacon/serve-sim/blob/8e7d2060d40328a2b57ce2d0de98c54ca334ed1b/packages/serve-sim/Sources/SimNative/build.sh#L1-L13
[frameworks]: https://github.com/EvanBacon/serve-sim/blob/8e7d2060d40328a2b57ce2d0de98c54ca334ed1b/packages/serve-sim/Sources/SimNative/SimFrameworks.swift#L3-L23
[release-routes]: https://github.com/EvanBacon/serve-sim/blob/8e7d2060d40328a2b57ce2d0de98c54ca334ed1b/packages/serve-sim/src/device-session.ts#L557-L586
[format]: https://github.com/EvanBacon/serve-sim/blob/8e7d2060d40328a2b57ce2d0de98c54ca334ed1b/packages/serve-sim/Sources/SimNative/StreamFormat.swift#L3-L32
[decoder]: https://github.com/EvanBacon/serve-sim/blob/8e7d2060d40328a2b57ce2d0de98c54ca334ed1b/packages/serve-sim/src/client/simulator/use-avcc-stream.ts
[main-ws]: https://github.com/EvanBacon/serve-sim/blob/5d75ec4a1248de58d3fea785649de126c186e6e2/packages/serve-sim/src/device-session.ts#L894-L903
[main-tunnel]: https://github.com/EvanBacon/serve-sim/blob/5d75ec4a1248de58d3fea785649de126c186e6e2/docs/remote.md
[bitrate]: https://github.com/EvanBacon/serve-sim/blob/8e7d2060d40328a2b57ce2d0de98c54ca334ed1b/packages/serve-sim/Sources/SimNativeSupport/StreamBitrate.swift#L1-L26
[encoder]: https://github.com/EvanBacon/serve-sim/blob/8e7d2060d40328a2b57ce2d0de98c54ca334ed1b/packages/serve-sim/Sources/SimNative/H264Encoder.swift#L144-L159
[capture-fps]: https://github.com/EvanBacon/serve-sim/blob/8e7d2060d40328a2b57ce2d0de98c54ca334ed1b/packages/serve-sim/Sources/SimNative/CaptureEngine.swift#L368-L384
[cli-options]: https://github.com/EvanBacon/serve-sim/blob/8e7d2060d40328a2b57ce2d0de98c54ca334ed1b/packages/serve-sim/src/index.ts#L2201-L2326
[exports]: https://github.com/EvanBacon/serve-sim/blob/8e7d2060d40328a2b57ce2d0de98c54ca334ed1b/packages/serve-sim/package.json#L90-L103
[helper]: https://github.com/EvanBacon/serve-sim/blob/8e7d2060d40328a2b57ce2d0de98c54ca334ed1b/packages/serve-sim/src/index.ts#L418-L521
[controls]: https://github.com/EvanBacon/serve-sim/blob/8e7d2060d40328a2b57ce2d0de98c54ca334ed1b/packages/serve-sim/src/middleware.ts#L2534-L2554
[capture-subs]: https://github.com/EvanBacon/serve-sim/blob/8e7d2060d40328a2b57ce2d0de98c54ca334ed1b/packages/serve-sim/Sources/SimNative/CaptureEngine.swift#L251-L280
[helper-path]: https://github.com/EvanBacon/serve-sim/blob/8e7d2060d40328a2b57ce2d0de98c54ca334ed1b/packages/serve-sim/src/middleware.ts#L540-L566
[webcodecs]: https://www.w3.org/TR/webcodecs-avc-codec-registration/
[worker-host]: ../../packages/fliwright-cloud-worker/src/host.ts#L28
[worker-lifecycle]: ../../packages/fliwright-cloud-worker/src/WorkerAgent.ts#L135
[running]: ../../packages/fliwright-cloud-worker/src/executor.ts#L344
[request-ui]: ../../packages/fliwright-cloud/src/web/app.tsx#L444
[control]: ../../packages/fliwright-cloud/src/worker-control.ts#L21
[request-auth]: ../../packages/fliwright-cloud/src/server.ts#L163
[lease-auth]: ../../packages/fliwright-cloud/src/CloudStore.ts#L1325
[nginx]: ../../packages/fliwright-cloud/deploy/nginx.conf.example#L18
[timeline-ui]: ../../packages/fliwright-cloud/src/web/WorkerExecutionTimeline.tsx#L32
[replay-ui]: ../../packages/fliwright-cloud/src/web/Replay.tsx#L284
