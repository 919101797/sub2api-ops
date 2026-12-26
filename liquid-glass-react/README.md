# @liquid-glass/react

面向 React 19 的液态玻璃组件库，覆盖导航、表单、弹层、通知和数据展示。标记、焦点和表单保留在 DOM 中。浏览器负责网页背景取样，WebGL 2 绘制活动镜片。也可把自己的 Canvas 作为精确的透射源。

## Storybook 快速开始

在本目录安装 Docker Compose 后，按需选择命令。各服务只向本机开放端口，默认无需启动业务服务。

| 目标 | 命令 | 用途 |
| --- | --- | --- |
| 开发 | `docker compose up -d --build dev` | [组件总览](http://127.0.0.1:6006/?path=/story/overview--library)，挂载源码、样式、示例、测试和配置。编辑宿主文件后热更新 |
| 测试 | `docker compose run --rm --build test` | 构建阶段执行类型检查、全套测试和库编译，运行时从镜像再次执行 Vitest。无需浏览器进程 |
| 预览 | `docker compose up -d --build preview` | [静态站点](http://127.0.0.1:6007/?path=/story/overview--library)，经测试阶段生成，非 root 的 Nginx 只读运行 |
| 查看状态 | `docker compose --profile '*' ps` | 预览镜像通过 `/index.json` 检查健康状况 |
| 停止 | `docker compose --profile '*' down` | 停止本项目的开发与预览服务 |

本地镜像分别为 `liquid-glass-storybook:dev`、`liquid-glass-storybook:test` 和 `liquid-glass-storybook:preview`。更新依赖或 Storybook 配置后重新构建对应服务。测试与静态预览使用构建快照。Dockerfile.dockerignore 只放行本项目构建文件，普通 .dockerignore 单独约束业务侧命名上下文。镜像无需宿主 node_modules。源码只读挂载到开发容器，使用宿主编辑器保存。

### 从示例检查交互

- [总览](http://127.0.0.1:6006/?path=/story/overview--library) 中从树选海岸，再按时长排序，打开播放设置修改音量，保存后查看通知。
- [菜单栏与 Tab 对照](http://127.0.0.1:6006/?path=/story/navigation--tabs) 在同一画布上显示图文菜单和纯文字选项。分别轻点、按住、拖动或折返，对照镜片浮起与边光弯折。Controls 同时调整两条轨道的六项材质、背景和动画。工具栏可切换深浅色，光学测试的彩色画布有固定前景色。
- [表单](http://127.0.0.1:6006/?path=/docs/forms--docs)、[浮层与反馈](http://127.0.0.1:6006/?path=/docs/feedback--docs)、[数据](http://127.0.0.1:6006/?path=/docs/data--docs) 各有可操作示例和源码。单项示例打开 Interactions 面板查看 `play` 的执行步骤，Accessibility 面板检查可访问性。
- [性能](http://127.0.0.1:6006/?path=/story/performance--pool) 在控件可见后点击采样。关闭挂载再次采样，按钮组的独立滤镜应归零。页面上的采样按钮和开关仍可持有共享 WebGL 上下文。

基于 [Storybook React Vite](https://storybook.js.org/docs/get-started/frameworks/react-vite) 和 [交互测试](https://storybook.js.org/docs/writing-tests/interaction-testing)。场景在浏览器中可以直接运行。`tests/stories.test.tsx` 通过 `setProjectAnnotations` 和 `composeStories` 在 jsdom 中复用相同的 `play`，验证 DOM 行为。光学像素、真实排版和帧耗时需在浏览器另行检查。Storybook 的运行时、无障碍检查工具和示例仅供开发。

## 本地开发

使用 Node.js 24.15 或更高的 24.x 和 npm。在本目录执行以下命令。

```sh
npm ci
npm run dev
```

打开 [光学实验室](http://127.0.0.1:5190/)。先选「色块」或「网格」，按住广播向右慢拖，在两个标签间停住，再快速折返。观察上下沿在镜片两肩平滑弯入并接回轨道，倒影只在边缘留下一层色光。点击「滑动回放」可重现相同轨迹。下方六个参数实时生效，复原按钮恢复默认值。可独立打开「动态背景」。

不使用容器时，在 `npm ci` 后运行 `npm run storybook`，同样使用 6006 端口。实验室开发页默认链接本机 Storybook。构建实验室静态站点时可用 `VITE_STORYBOOK_URL` 指定该链接，未配置时隐藏入口。

```sh
npm run test:stories
npm run build:storybook
npm run check
npm run build:lab
npm pack --dry-run
```

`check` 包括 `typecheck`、`test` 和 `build`。Storybook 生成到 `storybook-static/`。TypeScript 7 的编译器与供 Storybook 读取的 TS 6 API 分开安装。

开发页直接载入库内模块，由 Vite 热更新。`build` 只生成 ESM 与类型声明。`build:lab` 生成独立静态站点 `lab-dist/`。`watch` 监视库并更新 `dist/`。发布前核对 npm 组织、访问级别、版本号与授权，`prepack` 会重新编译。归档只带构建结果、样式、说明和 Skill。`npm pack` 生成的归档可直接在另一项目安装验证，无需先上架。

## 在另一个项目接入

由宿主安装 React 19、React DOM 19、react-select 5.10.2 或兼容的 5.x 版本。开发时可把 `"@liquid-glass/react": "file:../liquid-glass-react"` 加入宿主依赖，先执行库的 `npm ci && npm run build`。同时运行库的 `npm run watch` 和宿主开发服务器。Vite 在 `resolve.dedupe` 中列出 `react`、`react-dom`、`react-select` 与 `@emotion/react`，避免符号链接带来重复运行时。使用已发布的版本只需改依赖版本，公开入口相同。

```tsx
import { useState } from 'react'
import { GlassProvider, GlassSegmentedControl, GlassSwitch } from '@liquid-glass/react'
import '@liquid-glass/react/style.css'

export function Playback() {
  const [period, setPeriod] = useState('day')
  const [enabled, setEnabled] = useState(true)
  return (
    <GlassProvider theme="dark" material={{ reflection: 0.6 }}>
      <GlassSegmentedControl
        aria-label="周期"
        items={[{ value: 'day', label: '每日' }, { value: 'week', label: '每周' }]}
        value={period}
        onChange={setPeriod}
      />
      <GlassSwitch aria-label="自动播放" checked={enabled} onCheckedChange={setEnabled} />
    </GlassProvider>
  )
}
```

## 公开接口

导航、Tab、分段条、开关和滑块从按下起接管单指拖动。双指仍可缩放，控件外照常滚动。宿主若有横滑翻页手势，起点应排除 `.lg-tab-bar` 和 `.lg-knob`。

轻点时镜片会从原位浮起，进入目标后收拢。连续点击会沿当前速度转向，开始拖动则直接跟手。收到选择事件后请立即更新受控值。可以在「菜单栏与 Tab」里依次点搜索、主页、广播，再按住拖动，观察折返和回弹。开启减少动态效果时选中态直接就位。

| 入口 | 约定 |
| --- | --- |
| `GlassProvider` | `theme` 为 light、dark 或 auto，`material` 局部覆盖默认参数，`scene` 选择背景。无需额外容器 |
| `GlassSurface`、`GlassLayer` | 通用 div 和嵌入现有元素的装饰层。后者放在相对定位、独立层叠上下文且有圆角的容器内，`edge` 仅覆盖上沿 |
| `GlassTabBar` | `items` 每项有 `value`、`label`、可选 `icon` 和 `href`。有地址时渲染链接，`link` 可接入接收 href 的路由组件。无地址时用 `value` 与 `onChange` 控制 |
| `GlassSegmentedControl` | 同样的受控选项。默认是按钮组，传 `panelPrefix` 后变为 tablist，面板使用 `前缀-panel-选项值`，标签为 `前缀-tab-选项值` |
| `GlassButton`、`GlassToolbar` | 原生按钮与按钮组，按钮默认 type 为 button，`destructive` 表示危险操作。为工具条提供无障碍名称 |
| `GlassSwitch` | 开关用 `checked/onCheckedChange`，支持拖动和取消 |
| `GlassSlider` | [横向胶囊滑块](http://127.0.0.1:6006/?path=/story/forms--playback)用 `value/onValueChange`，保留原生 min、max、step 和键盘行为。通过 className 设置 `--lg-slider-fill` 和 `--lg-track` 控制进度和轨道颜色 |
| `GlassInput` | 原生 input 属性，`leading` 放前置图形。className 作用于外层，ref 指向 input。[焦点边光与文字选区](http://127.0.0.1:6006/?path=/story/forms--fields)跟随 `--lg-accent` |
| `GlassSelect` | react-select 的泛型和参数。支持多选、搜索、菜单挂载位置及插槽。默认样式前缀为 lg-select |
| `GlassPopover` | 由宿主决定锚点、外部点击和显隐，`onDismiss` 处理 Escape。在面板中循环 Tab，卸载后还原原焦点 |
| `GlassDialog` | 受控挂载。`title`、`onClose` 必填，`busy` 阻止关闭，`data-autofocus` 指定初始焦点。可用 `renderHeader` 和 `closeDelay` 配合宿主样式及退场动画 |
| `GlassCheckbox`、`GlassRadioGroup` | 复选框接收原生 input 参数和 `indeterminate` 半选态。单选组使用 `label`、`items`、`value`、`onChange`，可选 `name` 和 `disabled` |
| `GlassSearchInput`、`GlassTextarea` | 搜索支持 `value` 或 `defaultValue`，`onValueChange` 接收输入和清空，`onSearch` 接收回车提交。多行输入沿用 textarea 属性 |
| `GlassDatePicker` | `label` 必填。受控 `value`、`onChange` 传有效公历 YYYY-MM-DD 字符串或 null。`min` 和 `max` 包含端点，`required` 隐藏清除，`locale` 默认 zh-CN |
| `GlassMenu`、`GlassTooltip` | 菜单用 `label`、`items` 和 `onAction(id)`，条目支持 disabled、icon 和 destructive。提示用 `content`、`delay` 包住一个能接收焦点和 ref 的子元素 |
| `GlassDrawer` | 沿用弹窗参数，`side` 支持 left、right、top、bottom，默认右侧。嵌套时 Escape 每次只关一层 |
| `GlassToastProvider`、`GlassToast`、`GlassAlert` | Provider 用 `limit` 限制数量，默认 3 条。`position` 为 top 或 bottom。独立通知用 `message`、`onDismiss`，行内提示直接放 children。`tone` 为 info、success、warning 或 error |
| `GlassProgress`、`GlassSpinner` | 进度条需 `label`，可选 `value`、`max`，不传值为不确定进度。加载指示可自定义 `label` |
| `GlassTree` | 提供 `aria-label` 和 `items`。节点 `id` 全树唯一，`children` 递归。`defaultExpanded` 传初始展开项。单选可用 `value`、`onChange` 受控 |
| `GlassTable`、`GlassPagination` | 表格传 `aria-label`、`columns`、`rows`、`rowKey`，默认 `pageSize=10`。列 `value` 返回排序原值，`render` 返回显示内容。独立分页器使用 `page`、`total`、`onChange`，从 1 开始，total 为总页数 |

两种轨道都能通过 `ref` 取得 `GlassHandle`。`preview(1.4)` 连续预览第二与第三项之间的位置，`preview(null)` 吸附到受控值。预览不会提交选择。可在任一控件传 `material`。颜色用 `--lg-accent`、`--lg-tint`、`--lg-selection`、`--lg-switch-color`，槽位尺寸用 `--lg-tab-width` 和 `--lg-tab-height`。

悬浮导航覆盖滚动正文时，用 `--lg-tint` 调整玻璃底色。需要淡化下方文字时将效果放在导航外层容器的背面，保留轨道的 `::before` 用于前景弧光。菜单和分段条的圆角之间也能轻点，热区延伸到轨道内边距，无需给标签另加点击事件。

## 组合搜索、日期、表格和通知

```tsx
import { useState } from 'react'
import {
  GlassProvider, GlassToastProvider, useGlassToast, GlassSearchInput, GlassDatePicker,
  GlassTable, GlassButton, type GlassColumn,
} from '@liquid-glass/react'
import '@liquid-glass/react/style.css'

type Track = { id: string; name: string; day: string }
const columns: GlassColumn<Track>[] = [
  { id: 'name', label: '名称', value: row => row.name },
  { id: 'day', label: '日期', value: row => row.day, sortable: true },
]

function Results({ tracks }: { tracks: Track[] }) {
  const [query, setQuery] = useState('')
  const [date, setDate] = useState<string | null>(null)
  const { notify } = useGlassToast()
  const rows = tracks.filter(row => row.name.includes(query) && (!date || row.day === date))
  return <>
    <GlassSearchInput aria-label="查找录音" value={query} onValueChange={setQuery} />
    <GlassDatePicker label="录音日期" value={date} onChange={setDate} />
    <GlassButton onClick={() => {
      setQuery('')
      setDate(null)
      notify({ message: '已清除筛选', tone: 'success' })
    }}>重置筛选</GlassButton>
    <GlassTable aria-label="录音" rows={rows} columns={columns} rowKey={row => row.id} />
  </>
}

export function Tracks({ tracks }: { tracks: Track[] }) {
  return <GlassProvider theme="auto">
    <GlassToastProvider><Results tracks={tracks} /></GlassToastProvider>
  </GlassProvider>
}
```

`notify` 返回编号，可调用 `dismiss(id)` 提前关闭。常规通知 5 秒自动关闭，错误默认保持，`duration: 0` 也会保持。指针停留、焦点在通知中或文档隐藏时暂停倒计时。

## 提供可取样的背景

```tsx
const [scene] = useState(() => createGlassScene('backdrop'))
// 在绘制完一帧或改变尺寸后调用 scene.present(canvas)
// 销毁场景时调用 scene.present(null)
return <GlassProvider scene={scene}>{children}</GlassProvider>
```

从包入口导入 `createGlassScene`。使用同源、可读的 2D Canvas，确保画布的可见矩形与 CSS 显示区域一致。`backdrop` 适合镜片直接覆盖不透明画布的情形。画布和镜片之间还有网页内容时使用 `environment`，只将画布用于环境反射，保留中间的真实 DOM。没有画布时可直接省略 `scene`。网页仍由支持 SVG 背景位移的浏览器取样。

[设计与渲染原理](./DESIGN.md) · [行为规格与验收](./SPEC.md)


## Codex Skill

[liquid-glass-react](./skills/liquid-glass-react/SKILL.md) 和 agents/openai.yaml 随包提供。在源码目录中把 `skills/liquid-glass-react` 链接到 `$CODEX_HOME/skills/liquid-glass-react`，默认位置为 `~/.codex/skills/liquid-glass-react`。已有同名目录时先核对来源。可在新会话用 `$liquid-glass-react 帮我添加带搜索和日期筛选的表格，并在 Storybook 验证交互` 调用。
