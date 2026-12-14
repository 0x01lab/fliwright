# 01 · 工程与共享契约

主责编号 `B01` `V03`

从[开发入口](../README.md)进入。先核对 [PRD §16、§20](../../superpowers/specs/2026-12-13-fliwright-studio-prd.md)、[架构提案](../ARCHITECTURE.md)和[接口草案](../CONTRACTS.md)。

## 首次环境检查记录

2026-12-13 的开发机为 Apple Silicon，使用 Xcode 26.6、macOS SDK 26.5、Swift 6.3.3、Node 26.3.0 和 pnpm 11.5.3。`node scripts/verify-harness.mjs` 通过。这些版本仅记录本次环境，内置 Node 版本仍需在打包时验证。

`xcrun --find metal` 能定位命令，但 `xcrun metal --version` 报缺少 Metal Toolchain。本轮未安装系统组件。开始编译 `.metal` 文件前可通过 Xcode 的 Components 设置或 `xcodebuild -downloadComponent MetalToolchain` 安装，再运行 `xcrun metal --version` 复查。工程组织、共享类型和离线样例数据可先行。

## 首次交付

1. 清点 Xcode、原生测试、内置 Node 与 Host 打包条件。确定工程位置、构建目标、发布产物和最小依赖集合，记录 Harness 需要的变更。逐项核对新增依赖和跨包权限。
2. 建立可单独构建的 macOS 入口和共享值类型。用同一份八节点样例约定验收 `MapSnapshot`、选择、视口和异步详情。将窗口装配交给 02，样例数据和画布实现交给 03。
3. 明确 Host 启动入口、协议版本、双方可读取的消息样例和构建命令，交给 04。原生样例可先演示，内置 Node 的打包验证仍属于 B01。

## 文件与验收

负责原生工程清单、`studio/macos/Sources/StudioContracts/`、`studio/contracts/`、Host 包清单、构建与必要的仓库配置。业务模块按[归属表](../ARCHITECTURE.md)接手自己的源文件。新增共享字段同步调整样例和两端测试。

交接时给出实际构建、启动与测试命令。验证无全局 Node 时可以启动内置 Host，离线原生入口可构建，协议样例可解码。V03 每个版本汇集各包验证结果，记录 Harness 检查、设备实测范围和未测平台。
