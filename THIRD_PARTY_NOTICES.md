# 第三方开源软件声明

## Motion

- 软件包：`motion` 13.2.0 及其依赖
- 项目：<https://github.com/motiondivision/motion>
- 许可证：MIT；完整许可证见对应的 npm 软件包。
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
| `redis` | 1.8.6 | BSD-3-Clause |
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

## redis-rs

Copyright (c) 2022 by redis-rs contributors

Redis cluster code in parts copyright (c) 2018 by Atsushi Koge.

Some rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

    * Redistributions of source code must retain the above copyright
      notice, this list of conditions and the following disclaimer.

    * Redistributions in binary form must reproduce the above
      copyright notice, this list of conditions and the following
      disclaimer in the documentation and/or other materials provided
      with the distribution.

    * The names of the contributors may not be used to endorse or
      promote products derived from this software without specific
      prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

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

## Liquid Glass UI v4 Beta

[Liquid Glass UI](https://github.com/bilalgursen/liquid-glass) 按 MIT 授权提供。Ops 调整了导出、路由和表单接入。以下版权声明包含上游引用的材质、动效与控件代码。

```text
MIT License

Copyright (c) 2026 Bilal Abdullah Gürşen
Copyright (c) 2026 Glass HQ
Copyright (c) 2026 unzoid
Copyright (c) 2026 ktiays (UiUi)
Copyright (c) 2025-2026 ktiays (IPR)
Copyright (c) 2024-Present ktiays (Respring)
Copyright (c) 2026 Jakub Antalik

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

```

## UI SDK

`@ui-sdk/core` 与 `@ui-sdk/react` 0.1.0-beta.13 均按 Apache License 2.0 授权。

```text
Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright 2026 Vercel, Inc.

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```
