# Project Memory — ffpgXui

## Stable Project Facts

- **产品定位**：面向大众/非技术剪辑新手公开发布的跨平台（macOS / Windows）FFmpeg 视频后期处理桌面客户端（`D-001`、`R-007`）。
- **核心技术栈**：Electron（Node.js 主进程 + 内置 Chromium）+ React + TypeScript（`D-003`）。
- **工作台架构**：图 1 极简浅色圆角三栏 UI + 双模式融合工作台（单文件轻量多轨时间轴 + 六大 FFmpeg 模块与批量队列，`D-002`、`R-002`、`R-004`）。
- **V1 范围与非目标**：「全模块实用核心版」（`R-005`、`D-004`），底层命令行能力默认折叠；V2 非目标见 `R-006`。
- **FFmpeg 与合规**：安装包内嵌全功能静态 GPL FFmpeg/ffprobe（含 libx264/libx265），支持设置页自定义路径，硬件加速自动探测且失败静默回落软编，遵循 GPL 开源并随包附带许可声明（`D-005`、`R-008`）。
- **持久化与防呆**：轻量 `.ffpgx` JSON 工程、自定义预设、强制禁覆原文件、可调并发且单点失败隔离/取消清理的批量队列、非原生格式自动后台代理预览（`D-006`、`R-009`）。
- **交付节奏**：M1–M4 分阶段验收，本机 macOS 全链路实测与 DMG 打包 + Windows NSIS/GitHub Actions 双端构建配置（`D-007`、`R-010`）。

## Verified Local Environment

- **主机**：macOS arm64（Apple Silicon，`A-001`）。
- **工具链**：Homebrew `ffmpeg` 9.0.1 / `ffprobe`（开发态 fallback）+ 已内嵌静态 `ffmpeg` / `ffprobe` 9.1.git (`N-129481-gfd77d02270`，含 VideoToolbox/libx264/libx265/libass/libfreetype/libsvtav1/libvpx/libopus/libmp3lame，零 `/opt/homebrew` 动态库依赖）、`node` v24.15.0、`pnpm` 10.28.2、`electron-builder` 26.18.0、`rustc` 1.93.0、`python3` 3.14.7。
- **约束与延后门槛（`A-002`）**：无本地 Windows 真机与商业代码签名证书。对外正式公开发布前需人工完成：(1) Windows 10/11 真机 NSIS 安装与 NVENC/QSV/AMF 硬件探测冒烟；(2) macOS Apple Developer 签名与公证（Notarization）；(3) Windows 代码签名。

## Completed Milestones & Validations

- **M1（已完成并验收）**：Electron 45 + React 19 + TypeScript + Tailwind 浅色三栏工作台、全量「视频信息」解析与 JSON 导出、Token 鉴权本地 HTTP Range 流 + 缩略图/波形 + 非原生格式后台代理预览（`E-001` 达标：Range Seek ~2.78ms，MKV/HEVC 代理无缝热切）。
- **M2（已完成并验收）**：统一 `JobSpec` + 纯函数 `filterGraphBuilder` / `commandCompiler` / `processRunner`、多轨交互时间轴与实时画面预览、7 套内置消费级场景预设、强制原文件防覆盖、硬件加速探测与故障回落 `libx264`（`E-002` 达标：VideoToolbox 探测 <500ms，失败自动软编兜底）。
- **M3（已完成并验收）**：音频处理 6 模式、高级功能（字幕硬烧录与画面内实时字幕预览/样式联动/时间轴跳转、目标体积 2-pass 压缩与 `<120kbps` 保护、截帧、调色板 GIF、默认折叠专业模式）、批量视频编辑/批量格式转换并发队列与失败隔离/取消零残留清理（`E-003` 达标）、`.ffpgx` v1 工程保存恢复与缺失素材重定位、自定义预设。
- **M4（已完成并终验）**：扩展消费级中文报错转译（`errorTranslator.ts`）、打包路径严格隔离审计（`binaryResolver.ts`）、2-pass `-pass:v`/`-passlogfile:v` 修复、设置页 GPLv3 协议与第三方声明查看器、三模块新手空态引导与跨平台文件定位文案、静态 FFmpeg 拉取与 SHA-256/`otool -L` 校验脚本（`scripts/fetch-ffmpeg.mjs`）、应用图标（`build/icon.{png,icns,ico}`）、`electron-builder.yml` + `.github/workflows/build.yml`、真实产出 `release/ffpgXui-0.1.0-mac-arm64.dmg`（`178,799,847` bytes / 约 `170.52 MB`），并在完全屏蔽 Homebrew `PATH=/usr/bin:/bin` 下离线通过 `.dmg` 挂载安装、设置校验、视频信息、格式转换与 2 路并发批量转码实测（17 测试文件 / 73 用例连续 3 次 100% 通过）。
