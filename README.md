# ffpgXui

面向大众与剪辑新手的跨平台（macOS / Windows）桌面视频后期处理工作台。基于 **Electron + React + TypeScript** 与内嵌全功能静态 **GPLv3 FFmpeg / ffprobe** 及 **yt-dlp + Deno** 构建，离线开箱即用、零命令行门槛。

[![Release](https://img.shields.io/badge/Release-v0.1.6-EA580C?style=flat-square)](https://github.com/DreamLoveBetty/ffpgXui/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-macOS%20(arm64%20%7C%20x64)%20%7C%20Windows%20(x64)-111827?style=flat-square)](https://github.com/DreamLoveBetty/ffpgXui/releases/latest)
[![License](https://img.shields.io/badge/License-GPL--3.0--only-2563EB?style=flat-square)](LICENSE)

> 安装包直达下载：[GitHub Releases (`v0.1.6`)](https://github.com/DreamLoveBetty/ffpgXui/releases/latest)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/video-edit-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/video-edit-light.png">
    <img alt="ffpgXui 桌面视频后期处理工作台主界面" src="docs/screenshots/video-edit-light.png" width="100%">
  </picture>
</p>

---

## 界面预览

| 视频编辑工作台（日间浅色液态玻璃） | 视频编辑工作台（夜间深色液态玻璃） |
| :---: | :---: |
| ![视频编辑工作台浅色模式](docs/screenshots/video-edit-light.png) | ![视频编辑工作台深色模式](docs/screenshots/video-edit-dark.png) |

| 格式转换与一键场景预设 | 高级功能（字幕 / 目标体积压缩 / 截帧 / GIF） |
| :---: | :---: |
| ![格式转换面板](docs/screenshots/format-convert-light.png) | ![高级功能面板](docs/screenshots/advanced-dark.png) |

| 批量处理并发队列 | 在线视频下载（yt-dlp + Deno） |
| :---: | :---: |
| ![批量处理工作区](docs/screenshots/batch-light.png) | ![在线视频下载工作区](docs/screenshots/online-download-dark.png) |

---

## 核心功能模块

1. **视频信息**：`ffprobe` 全量封装与音视频/字幕流树形解析、核心参数摘要徽章与一键导出 JSON 报告。
2. **视频编辑**：单视频轨 + 多音轨（V1 胶片缩略图轨 + A1/A2 彩色音频波形轨）轻量时间轴，配备 0.5 秒 `MM:SS:CS` 精度标尺与起止时间输入裁切栏；支持剪刀分割、入出点裁切、片段排序合并、等比/独立缩放、裁切、旋转翻转、0.25x–8x 变速、亮度/对比度/饱和度调色、文字/图片水印、A2 BGM 混音，以及日/夜间液态玻璃水波纹主题无缝切换。
3. **格式转换**：支持 MP4 / MOV / MKV / WebM / GIF 封装与 H.264 / H.265 / VP9 / AV1 / 复制流，内置抖音/快手竖屏、B 站高画质、微信/小红书小体积压缩等一键场景预设；支持硬件加速自动探测（macOS VideoToolbox / Windows NVENC·QSV·AMF）与硬编失败静默回落软编。
4. **音频处理**：提取音频（MP3 / AAC / WAV / FLAC）、视频静音、替换原声、混入 BGM、音量增益与 EBU R128 响度归一化（`loudnorm`）、音频淡入/淡出。
5. **高级功能**：SRT/ASS 字幕硬烧录与软封装、按目标体积（MB）两遍智能压缩、单帧/间隔/关键帧序列截帧、高质量调色板 GIF 制作，以及默认折叠在「专业模式」内的实时 FFmpeg 命令预览与安全自定义参数。
6. **批量处理**：支持「批量格式转换」与「批量视频编辑」并发队列（1–4 路可调），单点失败中文隔离不中断其余任务，支持随时取消并零残留清理临时文件与重试失败项；支持 `.ffpgx` 轻量工程保存/重开与缺失素材一键重定位。
7. **在线下载、站点收藏夹与增量热更新**：内嵌 `yt-dlp` 与 `Deno` JS 运行时，支持 YouTube / X / B 站 / 小红书 / 抖音 / TikTok 及 PornHub、XVideos、XHamster 等 1,700+ 站点（支持点击圆形 `?` 按钮弹出 1,700+ 站点地址目录弹窗并一键直达内置浏览器）与直链多链接解析、按平台/站点名自动建子目录归档、系统/自定义代理切换及按需隔离登录窗；集成按主域名自动归类的 5 列拟物站点收藏夹、三栏展开 4 列卡片墙与内嵌 `WebContentsView` 浏览器（支持边逛边收藏及携带会话 Cookie 一键下载当前页视频），并内置应用内免签名增量热更新（`v0.1.2+` 基础壳支持）与崩溃自动回滚。

---

## 离线安装与系统安全提示

`ffpgXui` 安装包已内嵌对应架构的静态 **FFmpeg / ffprobe** 与 **yt-dlp / Deno**（`resources/bin/<platform>-<arch>/`），安装后无需单独配置系统环境变量即可离线使用。

可前往 [GitHub Releases (`v0.1.6`)](https://github.com/DreamLoveBetty/ffpgXui/releases/latest) 直接下载对应平台安装包：

- **macOS Apple Silicon (M 系列)**：`ffpgXui-0.1.6-mac-arm64.dmg`
- **macOS Intel (x64)**：`ffpgXui-0.1.6-mac-x64.dmg`
- **Windows (64 位)**：`ffpgXui-0.1.6-win-x64-setup.exe`
- **应用内免签名增量热更新包**：`ffpgXui-0.1.6-hotupdate.tar.gz` 与 `hotupdate-manifest.json`
- **校验清单**：`SHA256SUMS.txt`

### macOS（`.dmg` 安装包）

由于当前开源预览发行版尚未经过 Apple Developer 商业公证（见下方“正式公开发布前延后门槛”），首次打开如遇到「无法验证开发者」或「已损坏」提示，请按以下任一方式放行：

1. **图形界面放行**：在「应用程序」中按住 `Control` 键并点击 `ffpgXui.app` → 选择「打开」→ 在弹窗中再次点击「打开」。
2. **终端移除隔离属性**：
   ```bash
   xattr -cr /Applications/ffpgXui.app
   ```

### Windows（NSIS `.exe` 安装包）

由于当前尚未配置商业 EV 代码签名证书，首次运行安装程序或主程序若出现 **Windows Defender SmartScreen**「Windows 已保护你的电脑」提示，请点击 **「更多信息」→「仍要运行」**。

---

## 本地开发环境搭建

### 环境要求

- **Node.js**：v22+（本机已验证 `v24.15.0`）
- **pnpm**：v10+（本机已验证 `10.28.2`）

### 安装与启动

```bash
# 1. 安装依赖
pnpm install

# 2. 拉取当前平台静态 FFmpeg / ffprobe（首次构建或打包前执行）
pnpm ffmpeg:fetch

# 3. 生成应用图标（build/icon.png, build/icon.icns, build/icon.ico）
pnpm icons:generate

# 4. 启动本地开发模式
pnpm dev
```

---

## 静态 FFmpeg 拉取与校验 (`scripts/fetch-ffmpeg.mjs`)

`scripts/fetch-ffmpeg.mjs` 会自动下载并校验 SHA-256 摘要，随后解压至 `resources/bin/<target>/` 并生成 `manifest.json`（macOS 下同时使用 `otool -L` 断言无 `/opt/homebrew` 或 `/usr/local` 动态库依赖）。

```bash
# 默认拉取当前宿主平台（例如 darwin-arm64）
pnpm ffmpeg:fetch

# 指定目标平台（darwin-arm64 | darwin-x64 | win32-x64）
node scripts/fetch-ffmpeg.mjs --target darwin-arm64
node scripts/fetch-ffmpeg.mjs --target darwin-x64
node scripts/fetch-ffmpeg.mjs --target win32-x64

# 仅打印下载与校验计划（不写入磁盘）
node scripts/fetch-ffmpeg.mjs --target win32-x64 --dry-run

# 仅校验已就位的本地二进制与 SHA-256 / 静态链接状态
node scripts/fetch-ffmpeg.mjs --verify-only --target darwin-arm64

# 离线目录导入（适合无外网或自备静态包场景，目录内放置 ffmpeg / ffprobe 可执行文件或压缩包）
node scripts/fetch-ffmpeg.mjs --target darwin-arm64 --local-dir /path/to/offline-ffmpeg

# 使用自定义镜像源（也可通过环境变量 FFPGX_FFMPEG_MIRROR_BASE 指定）
node scripts/fetch-ffmpeg.mjs --target darwin-arm64 --mirror-base https://your-mirror.example.com/ffmpeg
```

> 生产打包模式下（`app.isPackaged === true`），程序严格按 **「设置页自定义路径 → 应用内置 `resources/bin/<platform>-<arch>`」** 解析二进制，不会回退系统 `PATH`。

---

## 双端打包命令

```bash
# 1. 生成未打包目录产物（快速本地验证）
pnpm dist:dir

# 2. 打包 macOS DMG（arm64 + x64，无签名本地构建可加 CSC_IDENTITY_AUTO_DISCOVERY=false）
CSC_IDENTITY_AUTO_DISCOVERY=false pnpm dist:mac

# 仅构建 Apple Silicon arm64 DMG
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac dmg --arm64 --config electron-builder.yml

# 3. 打包 Windows x64 NSIS 安装程序（建议在 Windows 环境或 GitHub Actions windows-latest 执行）
pnpm dist:win
```

双平台 CI 构建流水线定义在 [`.github/workflows/build.yml`](.github/workflows/build.yml)。

---

## 测试与验收命令

```bash
# TypeScript 全量类型检查
pnpm typecheck

# Vitest 主进程 + 渲染进程单元测试与集成测试
pnpm test

# 编译主进程 / 预加载脚本 / 渲染进程产物
pnpm build

# 端到端 Electron 实机验收脚本（需先执行 pnpm build 或完成 DMG 打包）
node tests/e2e/m1-acceptance.mjs
node tests/e2e/m2-acceptance.mjs
node tests/e2e/m3-acceptance.mjs
node tests/e2e/m4-dmg-acceptance.mjs
```

---

## 开源协议与第三方声明

- 本项目采用 **GPL-3.0-only** 协议开源，完整条款见 [`LICENSE`](LICENSE)。
- 内嵌静态 FFmpeg/ffprobe 的版本、编译参数、包含的第三方编解码器及 GPLv3 第 6 条源码获取说明见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。

---

## 正式对外公开发布前延后门槛（`A-002`）

当前版本已完成本机 macOS arm64 离线 `.dmg` 实机全链路验收及 Windows NSIS / GitHub Actions 双端构建配置校验；在面向大众正式公开发布前，仍需人工完成以下门槛：

1. **Windows 真机硬件加速与安装冒烟**：在真实 Windows 10/11 物理机（含 NVIDIA / Intel / AMD 显卡环境）验证 NSIS 安装、NVENC / QSV / AMF 硬件加速探测及回落 `libx264`。
2. **macOS Apple Developer 签名与公证（Notarization）**：配置 `Developer ID Application` 证书与 Apple 公证凭据，消除 Gatekeeper 未公证拦截弹窗。
3. **Windows 代码签名（Code Signing）**：配置商业代码签名证书，消除 SmartScreen 未知发布者警告。
