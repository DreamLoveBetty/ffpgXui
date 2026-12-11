# Requirements

## Status

- Discovery phase: `implementation`
- Understanding confidence: 98%

## Confirmed Requirements

| ID | Requirement | Status | Source |
|---|---|---|---|
| R-001 | 封装 FFmpeg / ffprobe 构建跨平台桌面端视频后期处理应用（支持 macOS / Windows，独立原生窗口、本地文件系统直连、可打包分发）。 | Confirmed | 初始需求 & Q-001 (2026-12-09) |
| R-002 | UI 视觉风格参考图 1（EditorPro 极简浅色圆角卡片布局：左侧导航栏 + 素材库 + 中央视频播放器 + 右侧检视器 + 底部多轨时间轴 + 右上角导出按钮）。 | Confirmed | 初始需求 (2026-12-09) |
| R-003 | 功能域覆盖图 2 六大模块：视频信息、视频编辑、格式转换、音频处理、高级功能、批量处理（含批量视频编辑与批量格式转换）。 | Confirmed | 初始需求 (2026-12-09) |
| R-004 | 采用双模式融合工作台：左侧导航统筹素材与六大功能模块；单文件编辑保留视频/多音轨时间轴与右侧检视器；批量处理切换为批量任务队列视图。 | Confirmed | Q-002 (2026-12-09) |
| R-005 | V1 功能深度锁定「全模块实用核心版」：视频信息（ffprobe 树形参数与 JSON 导出）；视频编辑（时间轴裁剪/分段合并、缩放裁切旋转翻转、变速、亮度/对比度/饱和度调色、文字/图片水印、单视频+多音轨混音）；格式转换（MP4/MOV/MKV/WebM/GIF、H.264/H.265/VP9/AV1/硬件加速、分辨率/帧率/CRF/码率预设）；音频处理（提取 MP3/AAC/WAV/FLAC、静音/替换/混入 BGM、音量增益与响度归一化、淡入淡出）；高级功能（SRT/ASS 字幕烧录与封装、按目标文件大小智能压缩、关键帧/序列截帧与 GIF 制作、FFmpeg 命令预览与自定义参数）；批量处理（批量视频编辑模板套用 + 批量格式转换并发队列）。 | Confirmed | Q-004 (2026-12-09) |
| R-006 | V1 明确非目标（延后至 V2）：视频转场效果、多视频轨画中画/混合模式、属性关键帧动画、可视化滤镜图节点编排、定时自动快照及软件崩溃后未完成队列自动恢复。 | Confirmed | Q-004 & Q-007 (2026-12-09) |
| R-007 | 面向大众/非技术剪辑新手公开发布：采用全中文消费级文案、零命令行门槛、内置一键场景预设（抖音/快手竖屏、B站高画质、微信/小红书体积压缩、通用 MP4 兼容等）、中文错误转译引导与向导式防呆；`R-005` 中的底层 FFmpeg 命令预览与自定义参数默认折叠隐藏在“高级/专业模式”展开区下，不干扰新手主路径。 | Confirmed | Q-005 (2026-12-09) |
| R-008 | 安装包内嵌全功能静态 FFmpeg / ffprobe 二进制（含 libx264/libx265）实现离线开箱即用；运行时按「设置页自定义路径 → 应用内嵌二进制 → 开发态系统 PATH」解析；启动自动探测硬件加速（macOS VideoToolbox / Windows NVENC·QSV·AMF），不可用或硬编失败时静默回落 libx264 软编；项目遵循 GPL 开源并随安装包附带 FFmpeg 许可与源码说明。 | Confirmed | Q-006 (2026-12-09) |
| R-009 | 数据持久化与容错防呆：支持轻量 `.ffpgx` JSON 工程文件保存/重开（仅存素材路径与编辑参数，不复制原视频，缺失素材支持重定位）与自定义预设管理；导出强制禁止覆盖原文件（默认自动追加后缀输出至目标目录）；批量队列支持并发上限调节、单任务失败隔离不中断其余任务、随时取消并安全清理残余临时文件；对 MKV/HEVC 等非 Chromium 原生格式自动后台生成轻量代理预览并管理缓存目录。 | Confirmed | Q-007 (2026-12-09) |
| R-010 | V1 按 M1–M4 分阶段交付验收：M1（工作台骨架、图 1 浅色 UI、视频信息与 Range 流预览，验收 `E-001`）、M2（时间轴视频编辑、格式转换与一键预设、硬编探测软兜底，验收 `E-002`）、M3（音频处理、高级功能、批量队列、自动代理预览与 `.ffpgx` 工程，验收 `E-003`）、M4（中文防呆/错误转译打磨、自动化测试、本机 macOS DMG 实机打包验收 + Windows NSIS 与 GitHub Actions 双端构建配置）。 | Confirmed | Q-008 (2026-12-09) |

## Assumptions

| ID | Assumption | Risk | Validation or decision |
|---|---|---|---|
| A-001 | 本地开发环境具备 FFmpeg 9.0.1（支持 VideoToolbox/x264/x265/SVT-AV1/libopus）与 Node v24.15.0，可直接开展 Electron + React/TypeScript 开发与 macOS 本地验证。 | Low | 已于 2026-12-09 本地命令行实测验证 |
| A-002 | 当前开发机无 Windows 真机与商业代码签名证书，Windows 安装包通过 electron-builder NSIS 与 GitHub Actions `windows-latest` 产出，Windows 真机冒烟与双端签名/公证作为正式对外发布前的延后门槛。 | Medium | Q-008 已确认接受，记录于 `D-007` |

## Open Product Questions

| ID | Question | Impact | Status |
|---|---|---|---|
| Q-001 | 产品形态与运行平台（跨平台桌面端 / 仅 macOS / 本地 Web）？ | 决定整体技术栈与本地文件/打包架构 | Resolved |
| Q-002 | 图 1（多轨时间轴）与图 2（六大 FFmpeg 模块）的融合定位？ | 决定主信息架构、时间轴深度与批量视图形态 | Resolved |
| Q-003 | 桌面端底层技术框架选择（Tauri v2 vs Electron）？ | 决定后端语言、安装包体积、跨平台视频预览一致性与迭代效率 | Resolved |
| Q-004 | 图 2 六大模块与图 1 时间轴在 V1 的功能档位与非目标？ | 划定 V1 交付边界，控制滤镜图与前端时间轴复杂度 | Resolved |
| Q-005 | 首要目标用户画像与 V1 核心成功标准？ | 决定场景预设、文案防呆深度、错误处理与验收口径 | Resolved |
| Q-006 | 面向大众公开发布，FFmpeg / ffprobe 的打包分发与开源许可策略？ | 决定开箱即用体验、安装包体积与 LGPL/GPL 合规边界 | Resolved |
| Q-007 | 工程与预设持久化、原文件防覆盖、非原生格式预览降级与批量任务容错策略？ | 决定数据安全、大文件预览体验与批量队列稳定性 | Resolved |
| Q-008 | V1 交付里程碑与 macOS / Windows 打包验收标准？ | 决定开发阶段划分与最终验收环境要求 | Resolved |
| Q-009 | 最终理解摘要对齐确认（Alignment Gate）？ | 确认无误后解锁 `plan-ready` 并生成 `docs/IMPLEMENTATION_PLAN.md` | Resolved |

## Engineering Validation Questions

| ID | Unknown fact | Experiment | Pass criteria | Required before |
|---|---|---|---|---|
| E-001 | Electron 下大文件及非 Chromium 原生格式（MKV/MOV/HEVC）的本地 Range 流播放、WebAudio 波形、缩略图提取与后台轻量代理转码预览性能。 | 搭建 M1 Electron 原型加载 1080p/4K MP4 及 MKV/HEVC 样本，实测本地 Range 流拖动延迟、缩略图生成耗时与后台代理生成可用性。 | Range 流拖动响应 < 300ms、无内存泄漏、非原生格式可无缝生成轻量代理并播放。 | M1 原型验收前 |
| E-002 | macOS VideoToolbox 与 Windows NVENC/QSV/AMF 硬件编码器可用性探测及不可用/报错时静默回落 libx264 软编的稳定性。 | 运行硬件探测命令并对不存在/报错的硬编目标做故障注入，验证自动降级重跑与中文状态提示。 | 探测耗时 < 500ms；硬编失败自动回落 libx264 软编并成功输出可播放视频，无任务崩溃。 | M2 编码管线验收前 |
| E-003 | 批量并发队列在运行中取消（SIGTERM/SIGKILL）或单任务异常失败时，子进程彻底回收且不留残余临时输出文件与孤儿代理缓存。 | 构造 5 个并发任务队列，对运行中任务执行取消并注入 1 个损坏输入文件，校验进程表、临时目录与其余任务产出。 | 无僵尸 FFmpeg 进程、已取消任务残余文件清零、其余正常任务全部成功完成。 | M3 批量队列验收前 |

## Risks

| ID | Risk | Impact | Mitigation |
|---|---|---|---|
| K-001 | 复杂滤镜组合（裁剪 + 变速 + 调色 + 水印 + 多音轨混音 + 烧录字幕）产生非法或顺序错误的 `filter_complex` 图导致 FFmpeg 失败。 | High | 引入结构化任务描述符 + 纯函数 `FilterGraphBuilder` + 完整单元测试矩阵 + 常见错误中文转译映射。 |
| K-002 | 内嵌全功能静态 FFmpeg（macOS arm64/x64 + Windows x64）使安装包体积增大至 ~180–220MB，且需严格遵守 GPL 许可条款。 | Medium | 打包脚本按目标架构仅打入单架构静态二进制，随安装包附带 `LICENSE`、`THIRD_PARTY_NOTICES.md` 与源码获取说明。 |
| K-003 | 无 Windows 真机与代码签名证书时，Windows 实机硬编及系统 SmartScreen/Gatekeeper 体验存在未实测盲区。 | Medium | 在 M4 提供 `electron-builder` NSIS 与 GitHub Actions `windows-latest` 自动构建验证，将 Windows 真机冒烟与签名/公证登记为正式发布前门槛。 |

## Non-Goals

- 视频转场效果（V2，`R-006`）。
- 多视频轨画中画与混合模式（V2，`R-006`）。
- 属性关键帧动画（V2，`R-006`）。
- 可视化滤镜图节点编排（V2，`R-006`）。
- 定时自动快照与软件异常退出后的崩溃断点队列自动恢复（V2，`R-006`、`D-006`）。
