# 03 · Metal 画布

主责编号 `A01` `A03` `A04` `A09` `A10` `V01` `ID09`

依赖 01 的原生视图边界与选择类型。参考[两态确认稿](../DESIGN.md)和[固定图与坐标约定](../CONTRACTS.md)。负责 `studio/macos/Sources/Canvas/`、对应原生测试和离线样例资源。

## 首次交付

1. 提供八节点八条边的确定性样例，另备空图、长标题、缺纹理和重复访问。将同一来源交给 02 生成资源树与属性，保留 Product 两入一出的断言。
2. 用 AppKit 承载 Metal。绘制点阵、截图、标题和定向折线，输出命中 ID 和视口锚点。验证 Retina 下世界坐标、视口点、纹理像素往返。
3. 支持指针锚定缩放、平移、适配和小地图。向 02 提交固定视口截图、命中测试和自动避让恢复记录，配合 A07。

## 后续交付与验收

A09、A10 验证框选、路径高亮、空间索引、视口裁剪、批量绘制和纹理回收。报告固定规模、设备、帧耗时和内存。V01 的地图合并与路径测试由 07 提供。

ID09 已用 P2 / ID10 的真实 Flutter 观察验收。通过 **File → Open Discovery Observation…** 选择 CLI 的 `data.overlay.observationPath` 或保留了本机工件的完整 CLI JSON，选中 View 后在 Inspector 开启 **Interaction layer**。画布点击与列表选择同步，缩放、平移和裁剪均使用同一坐标变换。缺图、缺几何或错帧时保留目标列表。Esc 先退出交互层，再退出页面选择并恢复浏览视口。详细验收见[专项清单 P3](../../superpowers/plans/2026-12-13-studio-interaction-discovery-engine-todos.md#p3--原生热区独立集成)。
