# Liquid Glass UI · Ops

Ops 使用 [One More Think 的 Liquid Glass UI v4 Beta](https://liquidglass.onemorethink.dev/docs/installation)。上游按源码分发，本目录是工作区内的私有打包入口 `@ops/liquid-glass-ui`。运行时无需第三方脚本或样式服务。

## 本地开发

在已安装依赖的组件目录执行以下命令。React 19 由应用提供，Tailwind CSS 4 只编译组件源码用到的主题与工具类，不包含全局重置。

| 命令 | 用途 |
| --- | --- |
| `npm run check` | 类型检查、交互测试、编译组件和样式 |
| `npm run dev` | 在 5190 端口预览标签、搜索、选择、开关和弹窗 |
| `npm run build:lab` | 构建独立预览 |
| `npm run build:storybook` | 构建三种材质的示例 |

## Storybook 快速开始

运行 `npm run storybook`，访问 <http://127.0.0.1:6006>。也可在本目录执行 `docker compose --profile dev up --build dev`。生产控制台只打包用到的组件。

## 上游与改动

- [上游源码](https://github.com/bilalgursen/liquid-glass)和[许可证](src/LICENSE)。2026-12-27 取得的官方 liquid-glass 注册表原文 SHA-256 为 `41ca80c4328c1fb0b172345a60c711cd2303647b260cd9a51918f7b9f4f15173`。本地包号仅用于固定这一快照。
- 保留上游渲染、手势和 UI SDK。工作区补全导出与声明，支持路由链接、分段按钮、弹层引用、开关无障碍名称和无 WebGL 的表单。
- 更新时先核对许可和上游差异，保留测试覆盖的应用接口，更新锁文件。详见[接入说明](DESIGN.md)和[验收](SPEC.md)。
