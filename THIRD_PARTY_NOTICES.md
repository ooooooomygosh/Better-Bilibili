# 第三方声明 · Third-party notices

自 2.5.0 起，哔哩节流阀 BiliThrottle 以 **GNU General Public License v3.0 or later** 发布（全文见 [LICENSE](LICENSE)）。
2.4.0 及以前的版本以 MIT 许可证发布，那些已发布版本的授权不变。

## BilibiliSponsorBlock（空降助手）

- 项目：https://github.com/hanydd/BilibiliSponsorBlock
- Copyright (C) hanydd and BilibiliSponsorBlock contributors
- 许可证：GNU General Public License v3.0
- 本仓库 `extension/src/sb-core.js`、`extension/src/sponsorblock.js` 移植自其 `src/requests/background/segmentRequest.ts`、`src/utils/hash.ts`、`src/config.ts`、`src/content/skipScheduler.ts`、`skipNotification.ts`、`previewBarManager.ts`、`segmentSubmission.ts`（初始参照提交 1b78cd4；2.8.0 核对至 0.18.0（97899fd），移植提示缩小和淡化选项），改写为纯 JS 并换用本扩展的界面样式。分类名称与颜色取自其配置与中文语言包。
- 2.9.0 重写了片段来源（`sb-core.js`、`sb-sources.js`、`sponsorblock.js`）：原公共服务器 bsbsb.top 已于 2026-12-04 停止服务，扩展不再访问它，也不附带它的任何数据。跳过调度、提示和进度条标记仍沿用上面的移植代码。
- 默认查询的两个社区服务器（https://bsb.prts.cc、https://bsb.wuyuan.dev）由第三方独立运营，接口与原服务器兼容；它们的服务端分别以 AGPL-3.0 发布，本扩展只作为客户端访问，不包含其代码。

## SponsorBlock

- 项目：https://github.com/ajayyy/SponsorBlock
- Copyright (C) Ajay Ramachandran and SponsorBlock contributors
- 许可证：GNU General Public License v3.0
- BilibiliSponsorBlock 移植自 SponsorBlock；上述移植代码同样包含源自 SponsorBlock 的设计与逻辑。

## Bilibili-thread-ripper（原 MIT 部分）

本项目衍生自 Bilibili-thread-ripper。2.8.0 回移至版本 2026.12.1.1（8e7e7e6），2.9.0 另回移 canary 提交 ec1880d1 的平滑清晰度切换，保留 MV3 存储桥和本项目的并发 / 内存策略。播放回归夹具和回放测试同样源自上游 `dev/`，依原 MIT 许可保留。原 MIT 许可证声明如下，予以保留：

```
MIT License

Copyright (c) 2026 Bilibili-thread-ripper contributors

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

## AMD FidelityFX Super Resolution 1.0（FSR1，通用播放器的超分）

- 项目：https://github.com/GPUOpen-Effects/FidelityFX-FSR
- Copyright (c) 2021 Advanced Micro Devices, Inc. All rights reserved.
- 许可证：MIT（全文见 `extension/src/vp-sr.js` 开头的注释）
- `extension/src/vp-sr.js` 的 EASU / RCAS 着色器移植自 FSR1，经由 web-fsr（https://github.com/Hajime-san/web-fsr，Copyright (c) 2023 Hajime-san，MIT；其着色器基于 goingdigital 的 Shadertoy https://www.shadertoy.com/view/stXSWB，原文标注 MIT）改写为 GLSL ES 3.0。

## Anime4K（通用播放器的动画超分）

- 项目：https://github.com/bloc97/Anime4K
- Copyright (c) 2019 bloc97
- 许可证：MIT
- `extension/src/vp-sr.js` 的动画线条模式按 Anime4K v0.9 的 Push → ComputeGradient → PushGrad 流程改写。

## Dark Reader（其他网站的暗色模式）

- 项目：https://github.com/darkreader/darkreader
- Copyright (c) 2026 Dark Reader Ltd.
- 许可证：MIT，条款与上面「Bilibili-thread-ripper」一节的 MIT 全文相同
- `extension/src/vendor-darkreader.js` 收录 npm 包 `darkreader` 4.9.135 的发布文件。除换行符由 CRLF 改为 LF、外层加了一个包装函数外，内容未改动；来源和校验值写在文件开头。

## webxtract（阅读模式和存文章的正文识别）

- 项目：https://github.com/taehnkim/webxtract
- Copyright (c) 2026 Tae Kim
- 许可证：MIT，条款与上面「Bilibili-thread-ripper」一节的 MIT 全文相同
- `extension/src/vendor-webxtract.js` 收录 0.0.7（提交 4f15e21）的浏览器版 `site/webxtract.browser.mjs`。除了把结尾的 `export` 改成返回值（`scripts/vendor-webxtract.py`），内容未改动。它在本机运行，起点、知乎、B 站专栏和推特长帖用节流阀自己的规则，其他网页才用它。
- 它打包了 htmlparser2 10.1.0（Copyright 2010, 2011, Chris Winberry，MIT，条款同上）和 entities 7.0.1（BSD-2-Clause）：

```
Copyright (c) Felix Böhm
All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

THIS IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS,
EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```
