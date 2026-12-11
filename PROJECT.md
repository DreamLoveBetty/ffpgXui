# ffpgXui

## Product Brief

面向大众与非技术剪辑新手公开发布的跨平台（macOS / Windows）FFmpeg 视频后期处理桌面客户端。界面以图 1（EditorPro 极简浅色圆角三栏工作台）为视觉基调，以双模式融合工作台整合图 2 六大 FFmpeg 功能域、一键场景预设与中文向导式防呆体验，采用 GPL 开源并内嵌全功能静态 FFmpeg/ffprobe 实现离线开箱即用。

## Users and Core Outcome

- Primary users: 大众用户与非技术视频剪辑新手（公开发布，`R-007`）
- Core outcome: 零命令行门槛、离线开箱即用地完成单文件轻量多轨剪辑、场景化格式转换/压缩、音频处理、字幕/截帧、批量处理与轻量工程续做（`R-001`–`R-010`）
- Observable success: M1–M4 每阶段均有可运行验收证据；本机 macOS 完成全流程实测、自动化测试与 DMG 安装包验收；Windows 提供可运行 NSIS 打包与 GitHub Actions 双端构建配置；常见 FFmpeg 异常均有可读中文引导与防覆盖安全保护（`R-007`、`R-009`、`R-010`、`D-007`）

## Current Scope

- Included: Electron + React/TypeScript 跨平台桌面客户端（`D-001`、`D-003`）；双模式融合工作台（`D-002`）；V1「全模块实用核心版」覆盖视频信息、视频编辑（单视频+多音轨时间轴）、格式转换与一键场景预设、音频处理、高级功能（命令行能力默认折叠）、批量视频编辑与批量格式转换队列（`R-005`、`R-007`、`D-004`）；内嵌全功能静态 GPL FFmpeg/ffprobe 与硬编软兜底（`R-008`、`D-005`）；轻量 `.ffpgx` JSON 工程、自定义预设、强制防覆盖、批量隔离取消清理与非原生格式自动代理预览（`R-009`、`D-006`）
- Excluded: 视频转场效果、多视频轨画中画/混合模式、属性关键帧动画、可视化滤镜图节点编排（`R-006`）；定时自动快照与崩溃断点队列自动恢复（`D-006`），均延后至 V2

## Architecture Hypothesis

Electron（Node.js 主进程 + 内置 Chromium）+ React/TypeScript：主进程统一管理 FFmpeg/ffprobe 二进制解析（自定义路径 → 内嵌二进制 → 开发系统回退）、硬件编码探测与软编回落（`E-002`）、本地 Range 流媒体服务与非原生格式后台代理预览（`E-001`）、批量任务并发调度与取消清理（`E-003`）及 `.ffpgx` 工程/预设读写；渲染进程还原图 1 极简浅色圆角三栏 UI、多轨时间轴波形与批量任务队列，并通过统一任务描述符编译 FFmpeg 参数。

## Delivery Status

- Discovery phase: `implementation`
- Current confidence: 98%
- Active milestone: M1（Electron 工作台骨架、图 1 浅色 UI、视频信息与 Range 流预览，含 `E-001`）

## Sources of Truth

- Requirements: `docs/REQUIREMENTS.md`
- Decisions: `docs/DECISIONS.md`
- Discovery state: `docs/DISCOVERY_STATE.md`
- Durable memory: `MEMORY.md`
- Implementation plan: `docs/IMPLEMENTATION_PLAN.md`（已生成）
