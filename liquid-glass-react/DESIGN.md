# 控制台中的玻璃材质

应用入口一次性导入 `@ops/liquid-glass-ui/style.css`。外观提供器把 `hybrid` 传给 `GlassSurfaceProvider`，页面根元素提供明暗主题。控件使用本地打包的上游引擎，背景场景由应用单独管理。

| 位置 | 组件和职责 |
| --- | --- |
| 桌面导航与手机底栏 | `GlassTabBar` 管理拖动和指示器。应用提供真实链接、当前地址和正文横滑进度。 |
| 页内分段 | `GlassLayer` 与 `GlassLens` 渲染滑动。业务层保留 tablist 或按压按钮语义。 |
| 表单与操作 | `GlassButton`、`GlassInput`、`GlassSelect` 和 `Switch` 保留原生表单能力。需要多选、搜索或自定义摘要的选择器由 react-select 管理选择，外层使用 `GlassLayer`。 |
| 浮层 | `GlassCard` 用于日期和外观面板。`GlassDialog` 管理模态层、焦点和退出。 |

正文、曲线和长列表使用稳定的阅读底色。控件的玻璃层不参与焦点顺序。没有 WebGL 时保留文字、底色与可点击区域。联调时同时检查键盘、窄屏拖动、纵向滚动和减少动态设置。
