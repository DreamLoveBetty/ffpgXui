# Decisions

## D-001: 采用跨平台桌面客户端形态（macOS / Windows）

- Status: Accepted
- Date: 2026-12-09
- Decision: 构建覆盖 macOS 与 Windows 的跨平台桌面客户端，支持独立原生窗口、本地文件系统直连与安装包分发。
- Reason: 兼顾多平台覆盖、本地大文件直连读写以及对图 1 极简浅色现代 Web UI 的高还原度。
- Consequence: 需要配合跨平台打包与 FFmpeg 分发方案（`D-005`、`D-007`）及媒体预览验证（`E-001`）。
- Related: R-001, R-002, Q-001, E-001
- Supersedes: None

## D-002: 采用双模式融合工作台架构

- Status: Accepted
- Date: 2026-12-09
- Decision: 左侧导航统筹素材库与图 2 六大功能模块；单文件编辑模式保留图 1 的视频/多音轨时间轴、中央播放器与右侧参数检视器；批量处理模式切换为批量队列视图，共用底层 FFmpeg 任务调度管线。
- Reason: 同时满足图 1 直观剪辑体验与图 2 全套单/批量 FFmpeg 后期能力，避免二者割裂。
- Consequence: 前端同时维护时间轴状态模型与批量队列任务模型，后端通过统一结构化任务描述符编译为 FFmpeg 命令与滤镜图。
- Related: R-002, R-003, R-004, Q-002, K-001
- Supersedes: None

## D-003: 选定 Electron + React/TypeScript 作为桌面端技术栈

- Status: Accepted
- Date: 2026-12-09
- Decision: 使用 Electron（Node.js 主进程 + 内置 Chromium）搭配 React + TypeScript 实现桌面壳与前端工作台。
- Reason: macOS 与 Windows 的 HTML5 `<video>` 与 WebAudio 波形行为完全一致，且前后端统一 TypeScript 开发迭代速度最快。
- Consequence: 接受安装包增加约 100MB 及高于 Tauri 的常驻内存开销；通过本地 Range 流协议与自动代理策略保障大视频播放（`E-001`）。
- Related: R-001, R-002, Q-003, E-001
- Supersedes: None

## D-004: 锁定 V1「全模块实用核心版」并采用面向大众新手的渐进披露交互

- Status: Accepted
- Date: 2026-12-09
- Decision: V1 完整落地 `R-005` 覆盖的六大模块高频实用能力与一键场景预设，明确排除 `R-006` 所列重度非编特性；交互以零命令行门槛与中文防呆为主，将底层 FFmpeg 命令预览与自定义参数默认折叠至“高级/专业模式”开关下。
- Reason: 兼顾图 2 功能完整性与面向大众新手公开发布的易用性，避免复杂非编功能拖垮 V1 交付或暴露命令行吓退普通用户。
- Consequence: 需要构建场景预设库、参数合法性防呆校验层以及 FFmpeg stderr 中文错误转译映射表。
- Related: R-005, R-006, R-007, Q-004, Q-005
- Supersedes: None

## D-005: 安装包内嵌全功能静态 GPL FFmpeg/ffprobe + 硬编自动探测与软编兜底

- Status: Accepted
- Date: 2026-12-09
- Decision: 随安装包按目标平台内嵌全功能静态 FFmpeg/ffprobe 二进制（含 libx264/libx265），并允许高级用户在设置页覆盖自定义路径（开发环境支持系统 PATH 回退）；启动自动探测硬件加速并在不支持或报错时静默回落 libx264 软编；项目遵循 GPL 开源并随包附带许可声明。
- Reason: 面向大众新手公开发布必须离线开箱即用，且 libx264/libx265 组合在跨设备兼容性与画质上最稳健。
- Consequence: 安装包体积增大约 80–100MB，需遵守 GPL 开源与第三方声明合规要求（`K-002`），并实施硬编探测与降级验证（`E-002`）。
- Related: R-008, Q-006, E-002, K-002
- Supersedes: None

## D-006: 采用「完整防呆与工程可续做」持久化与容错策略

- Status: Accepted
- Date: 2026-12-09
- Decision: V1 支持轻量 `.ffpgx` JSON 工程文件（仅保存素材路径与编辑参数，缺失素材支持重定位）与自定义预设持久化；强制禁止覆盖原文件（默认自动加后缀输出）；批量队列支持并发上限调节、单任务失败隔离、随时取消并清理残余临时文件；对 MKV/HEVC 等非 Chromium 原生格式后台自动生成轻量代理预览。定时自动快照与崩溃断点恢复放入 V2 非目标。
- Reason: 在大众用户的防呆安全感、可续做体验与 V1 研发复杂度之间取得最优平衡。
- Consequence: 需要独立管理代理预览缓存目录与容量清理机制，并在 M3 前完成取消/中断无残留验证（`E-003`）。
- Related: R-006, R-009, Q-007, E-001, E-003
- Supersedes: None

## D-007: 采用 M1–M4 分阶段交付与本机 macOS 实测打包 + Windows CI 构建策略

- Status: Accepted
- Date: 2026-12-09
- Decision: V1 按 M1→M4 四个里程碑推进与阶段验收；本机 macOS 完成全链路实测、自动化单测与 `.dmg` 实机打包验收；Windows 交付经校验的 `electron-builder` NSIS 配置与 GitHub Actions `windows-latest` 双端构建工作流，将 Windows 真机冒烟测试与双端代码签名/公证列为正式对外发布前的延后发布门槛。
- Reason: 契合当前 Apple Silicon macOS 本机研发环境，确保每个里程碑可观测、可验证，同时不阻塞双平台交付流水线建设。
- Consequence: 对外正式发布 Windows 安装包及 Apple 公证前需补齐真机冒烟与签名证书（`A-002`、`K-003`）。
- Related: R-010, Q-008, A-002, K-003
- Supersedes: None

## Pending Decisions

- None.
