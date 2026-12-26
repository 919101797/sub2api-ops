# 第三方开源软件声明

## Motion

- 软件包：`motion` 13.2.0 及其依赖
- 项目：<https://github.com/motiondivision/motion>
- 许可证：MIT；完整许可证随 npm 软件包保留在运行时镜像中。
- 用途：控制台的视图过渡和交互动效。

## NASA 天体影像

- `earth-blue-marble.webp`：NASA / Visible Earth，Blue Marble（2002），[原始影像](https://eoimages.gsfc.nasa.gov/images/imagerecords/57000/57723/globe_west_2048.jpg)。
- `moon-lro.webp`：NASA / GSFC / Arizona State University，Lunar Reconnaissance Orbiter，[Lunar Near Side](https://science.nasa.gov/resource/lunar-near-side/)。
- 用于奔月场景中的地球与月球，经过缩放、透明边缘和月球受光处理；月表地形与旅程是艺术化模拟。NASA 影像不表示 NASA 对本产品的认可。

## 奔月：古今叙事素材

`web/src/assets/moon-story/change.png`、`moon-palace.png`、`crew-rocket.png`、`era-clouds.png` 使用内置 `image_gen` 生成，保留透明通道，用于分层概念场景；不是历史照片或特定航天任务实拍。完整生成提示词见同目录 `prompts.json`。月球、地球与月面继续使用上文列明的原素材。

现代部分以多级载人运载火箭、逃逸塔与飞船舱体构型为视觉参考，任务叙事不标记为已发生的中国载人登月。参考：中国载人航天工程办公室[新一代载人运载火箭介绍](https://statistics.cmse.gov.cn/xwzx/202406/t20240614_55566.html)、[长征十号与梦舟飞行试验](https://www.cmse.gov.cn/xwzx/202602/t20260211_57264.html)。

### 神话交互场景原创素材

`web/src/assets/myth-stories/` 中的远景盘古形象、女娲侧影与银蓝云纱材质由本次任务使用内置 image_gen 工具生成，PNG 保留透明度并在项目本地打包。完整提示词见同目录 `prompts.json`。人物仅作分层素材，云纱舒展、星光路径与织补由代码按可逆进度绘制；不引用真实人物照片。

## 页面直接运行依赖

应用与组件库依赖按各自的锁文件记录。各软件包内的许可声明及字体授权继续有效。

| 软件包 | 锁定版本 | 许可 |
| --- | --- | --- |
| `@fontsource-variable/manrope` | 5.3.2 | OFL-1.1 |
| `@fontsource/ibm-plex-mono` | 5.3.2 | OFL-1.1 |
| `@heroicons/react` | 2.2.0 | MIT |
| `@icons-pack/react-simple-icons` | 13.15.1 | MIT |
| `@internationalized/date` | 3.12.4 | Apache-2.0 |
| `@marsidev/react-turnstile` | 1.6.0 | MIT |
| `@tanstack/react-query` | 5.101.4 | MIT |
| `lucide-react` | 1.33.0 | ISC |
| `motion` | 13.2.0 | MIT |
| `react` | 19.2.8 | MIT |
| `react-aria-components` | 1.23.0 | Apache-2.0 |
| `react-dom` | 19.2.8 | MIT |
| `react-router-dom` | 7.18.2 | MIT |
| `react-select` | 5.10.2 | MIT |

图标标识可能涉及各品牌商标，软件许可证不授予商标使用权。生成素材不表示任何人物、机构或任务对本项目的认可。

## 服务端直接依赖

以下版本和许可取自 `Cargo.lock` 和 Cargo 包元数据。构建、开发与测试使用的依赖分别记录在 Cargo 和 npm 锁文件。

| Rust 包 | 锁定版本 | 许可 |
| --- | --- | --- |
| `anyhow` | 1.0.105 | MIT OR Apache-2.0 |
| `async-compression` | 0.4.55 | MIT OR Apache-2.0 |
| `async-stream` | 0.3.6 | MIT |
| `axum` | 0.8.9 | MIT |
| `base64` | 0.22.1 | MIT OR Apache-2.0 |
| `bytes` | 1.12.2 | MIT |
| `chrono` | 0.4.46 | MIT OR Apache-2.0 |
| `chrono-tz` | 0.10.4 | MIT OR Apache-2.0 |
| `crypto_secretbox` | 0.1.1 | Apache-2.0 OR MIT |
| `deadpool-postgres` | 0.14.2 | MIT OR Apache-2.0 |
| `fs2` | 0.4.3 | MIT/Apache-2.0 |
| `futures-util` | 0.3.34 | MIT OR Apache-2.0 |
| `hex` | 0.4.3 | MIT OR Apache-2.0 |
| `hyper` | 1.13.1 | MIT |
| `hyper-rustls` | 0.27.11 | Apache-2.0 OR ISC OR MIT |
| `hyper-util` | 0.1.22 | MIT |
| `libc` | 0.2.192 | MIT OR Apache-2.0 |
| `memchr` | 2.8.4 | Unlicense OR MIT |
| `memmap2` | 0.9.12 | MIT OR Apache-2.0 |
| `percent-encoding` | 2.3.2 | MIT OR Apache-2.0 |
| `regex` | 1.13.2 | MIT OR Apache-2.0 |
| `reqwest` | 0.12.28 | MIT OR Apache-2.0 |
| `rusqlite` | 0.37.0 | MIT |
| `rustls` | 0.23.49 | Apache-2.0 OR ISC OR MIT |
| `serde` | 1.0.230 | MIT OR Apache-2.0 |
| `serde_json` | 1.0.157 | MIT OR Apache-2.0 |
| `sha1` | 0.10.7 | MIT OR Apache-2.0 |
| `sha2` | 0.10.9 | MIT OR Apache-2.0 |
| `subtle` | 2.6.1 | BSD-3-Clause |
| `tempfile` | 3.27.0 | MIT OR Apache-2.0 |
| `tokio` | 1.55.0 | MIT |
| `tokio-postgres` | 0.7.19 | MIT OR Apache-2.0 |
| `tokio-util` | 0.7.20 | MIT |
| `tower` | 0.5.3 | MIT |
| `tower-http` | 0.6.11 | MIT |
| `url` | 2.5.9 | MIT OR Apache-2.0 |
| `uuid` | 1.30.0 | Apache-2.0 OR MIT |
| `yawc` | 0.5.0 | MPL-2.0 |

## chinese-days

`src/engine/holidays.txt` 取自 chinese-days 1.5.9 的 holidays 日期。

MIT License

Copyright (c) 2024 Yawei sun

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
