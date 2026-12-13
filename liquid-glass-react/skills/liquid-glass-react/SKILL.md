---
name: liquid-glass-react
description: 在 React 19 项目接入或扩展 @liquid-glass/react，开发液态玻璃导航、表单、日期、树表、抽屉和通知，使用 Storybook 镜像验证交互或排查折射、滚动卡顿与资源泄漏。适用于用户指定这套组件库、修改库内控件或接入该包的任务。
---

# Liquid Glass React

## 定位

先确认工作范围是使用库还是改库。读取包根目录的 [接口与运行方式](../../README.md) 和 [验收场景](../../SPEC.md)。材质、手势或性能问题再读 [渲染设计](../../DESIGN.md)。软链接安装时从 SKILL.md 的真实路径解析相对链接。若只取得 Skill，先定位项目中的 `node_modules/@liquid-glass/react` 或同级 `liquid-glass-react`。

## 接入宿主

1. 核对 React 与 React DOM 19、react-select 5 的版本。通过 npm 安装发行包、本地 tarball 或 `file:` 依赖。使用同级源码包时先在库内执行 `npm ci && npm run build`，联调同时运行 `npm run watch`。避免从宿主直接导入库的 src、复制着色器或再造一套样式。
2. 入口导入一次 `@liquid-glass/react/style.css`。从 `@liquid-glass/react` 按需导入具名组件。将 `GlassProvider` 放到主题边界，传入实际的 `theme`。仅在通知调用者外层加一次 `GlassToastProvider`。路由、请求、数据转换、权限和文案留在业务侧。
3. 选组件时区分动作菜单 `GlassMenu` 与取值下拉 `GlassSelect`。搜索实时更新用 `onValueChange`，提交用 `onSearch`。用 `GlassDatePicker` 传递有效的公历日期字符串或 null，避免经 UTC 转换。`GlassTree` 的 id 在全树唯一。`GlassTable` 用稳定的 rowKey 和 columns，排序值与显示格式分开，服务端分页使用独立的 `GlassPagination`。
4. 保持文字、图表和长列表易读。已有原生容器用 `GlassLayer` 作为第一个子元素，容器设相对定位、独立层叠和圆角。大面积区域用 `edge`。不要给表格每个单元格增加光学层。

## 开发与回归

- 改库时先给 SPEC 补上能观察的交互和边界，再写失败测试。修改 src 下对应模块，在 src/index.ts 导出并更新 README。按现有控件选择原生表单、React Aria 或 react-select 语义，保留键盘、焦点和减弱动效路径。
- 在 stories 下为控件补充有中文名称的场景。用 `play` 验证一次真实操作和结果。局部元素通过 canvas 查询，传送到 body 的弹层用 `within(canvasElement.ownerDocument.body)`。将场景加入 tests/stories.test.tsx 并运行 `npm run test:stories`。
- 在库根目录执行 `docker compose up -d --build dev` 打开 [开发总览](http://127.0.0.1:6006/?path=/story/overview--library)，或在有本地 Node 的环境执行 `npm run storybook`。两者占用同一端口。修改依赖后重建镜像。
- 桌面和窄屏分别检查明暗主题、键盘、取消、焦点恢复和滚动。压力场景采样同尺寸按钮，检查共享滤镜、卸载和重新挂载。拖动问题在 `npm run dev` 的光学实验室观察网格、快速换向、停留和回弹，记录设备、帧间距、上下文和源纹理开销。避免整页截图、逐控件 WebGL 上下文和静止时持续重绘。
- 交付前在库内运行 `npm run check` 和 `npm run build:storybook`。容器验证用 `docker compose run --rm --build test` 和 `docker compose up -d --build preview`。在 [静态预览](http://127.0.0.1:6007/?path=/story/overview--library) 确认构建结果。公共接口变化同时回归使用方。区分自动化断言、实际浏览器验证和未测试的设备。
