# ffpgXui Implementation Plan

## 1. Plan Status

- Requirements confidence: 98%（已通过 95% 准备度硬门槛）
- Summary confirmed: `true`（`Q-009`，2026-12-09）
- Blocking product questions: 0
- Deferred engineering validations: `E-001`（M1 前）、`E-002`（M2 前）、`E-003`（M3 前）

## 2. Goal and Success Criteria

- **项目目标**：封装 FFmpeg / ffprobe，构建面向大众与非技术剪辑新手公开发布的跨平台（macOS / Windows）桌面视频后期处理应用 `ffpgXui`（`R-001`、`R-007`）。
- **视觉与形态目标**：高度还原图 1（EditorPro 极简浅色圆角三栏工作台：左侧导航栏、素材库、中央播放器、右侧检视器、底部多轨时间轴与右上角主导出按钮），并以双模式融合工作台完整承载图 2 六大功能域（`R-002`、`R-003`、`R-004`、`D-002`）。
- **可观察成功标准**：
  1. 非技术用户安装即可离线开箱使用，零命令行门槛完成六大模块的高频单文件与批量任务（`R-005`、`R-007`、`R-008`）；
  2. 提供一键场景预设（抖音/快手竖屏、B站高画质、微信/小红书小体积压缩、通用 MP4 兼容等）与可读中文错误引导，底层命令行能力默认折叠隐藏（`R-007`、`D-004`）；
  3. 强制禁止覆盖原文件，支持 `.ffpgx` 工程续做、非原生格式自动后台代理预览与批量单点失败隔离/取消清理（`R-009`、`D-006`）；
  4. M1–M4 每个里程碑均通过对应工程验证（`E-001`–`E-003`）与自动化单测，本机 macOS 完成全链路实测与 `.dmg` 安装包验收，同时交付经校验的 Windows NSIS 与 GitHub Actions 双端构建配置（`R-010`、`D-007`）。

## 3. Users and Core Workflows

- **首要用户**：大众用户与非技术视频剪辑新手（公开发布，中文界面，防呆优先，`R-007`）。
- **核心端到端流程**：
  1. **导入与体检流程**：拖拽或系统弹窗导入音视频 → `ffprobe` 自动解析元数据与缩略图/波形 → 检测若为 Chromium 非原生格式（如 MKV/HEVC/ProRes），后台自动生成轻量代理预览并显示柔和状态提示，用户同时可直接查看「视频信息」树并导出 JSON（`R-005`、`R-009`）。
  2. **单文件轻量多轨编辑流程（图 1 工作台）**：在左侧选择「视频编辑」→ 素材加入底部 V1 视频胶片轨与 A1/A2 彩色音频波形轨 → 时间轴支持分割、裁剪入出点、删除、多段顺序合并与缩放拖动 → 右侧检视器分标签调节变换（缩放/等比缩放/裁切/旋转翻转）、倍速、调色（亮度/对比度/饱和度）、文字/图片水印与音轨混音 → 点击右上角「导出」选择场景预设或自定义参数生成新文件（`R-004`、`R-005`、`R-009`）。
  3. **单模块快捷处理流程**：通过左侧导航直接切入「格式转换」「音频处理」「高级功能」→ 右侧检视器直接展示一键场景预设与可视化参数控件（字幕烧录/封装、目标体积压缩、截帧/GIF；FFmpeg 命令预览与自定义参数默认折叠在“高级/专业模式”开关内）→ 一键导出（`R-005`、`R-007`）。
  4. **批量处理流程**：切入左侧「批量处理（批量视频编辑 / 批量格式转换）」→ 主工作区切换为批量队列视图 → 批量拖入多个视频并统一套用场景预设或编辑模板 → 配置并发上限（默认 2，范围 1–4）启动队列 → 实时展示逐项进度、耗时与速度，单任务失败隔离且展示中文修复建议，支持随时取消并自动清理残余临时文件（`R-004`、`R-005`、`R-009`）。
  5. **工程续做流程**：随时保存/打开 `.ffpgx` 轻量 JSON 工程（仅记录素材路径、时间轴片段与参数，不复制原视频），若检测到素材移动/缺失则弹窗引导一键重定位；支持保存/删除自定义参数预设（`R-009`、`D-006`）。

## 4. Confirmed Scope

### Included (V1「全模块实用核心版」)

- **跨平台桌面基座**：Electron + React/TypeScript（macOS / Windows），原生文件对话框、系统目录定位与拖拽导入（`R-001`、`D-001`、`D-003`）。
- **图 1 极简浅色 UI 与双模式工作台**：浅灰画布底色 + 纯白圆角卡片 + 左侧图标栏 + 素材库 + 播放器 + 上下文检视器 + 底部视频/多音轨时间轴 + 批量队列模式（`R-002`、`R-004`、`D-002`）。
- **六大功能模块（`R-003`、`R-005`）**：
  1. `视频信息`：`ffprobe` 全量封装/视频轨/音频轨/字幕轨/元数据树形展示、核心参数摘要徽章与 JSON 导出；
  2. `视频编辑`：时间轴入出点裁剪/分割/多段合并、缩放（含等比缩放开关）/裁切/旋转翻转、倍速（音画同步 `setpts` + `atempo` 链）、基础调色（亮度/对比度/饱和度）、文字与图片水印、单视频轨 + 多音轨混音；
  3. `格式转换`：MP4/MOV/MKV/WebM/GIF 封装，H.264/H.265/VP9/AV1 编码与硬件加速，分辨率/帧率/CRF/码率控制，一键消费级场景预设（抖音/快手竖屏、B站高画质、微信/小红书小体积压缩、通用 MP4 兼容等，`R-007`）；
  4. `音频处理`：提取音频（MP3/AAC/WAV/FLAC）、视频静音、替换原声与混入 BGM（含原声/配乐音量比例）、音量增益与响度归一化（`loudnorm`）、淡入淡出（`afade`）；
  5. `高级功能`：SRT/ASS 字幕烧录与软封装、按目标文件大小（MB）智能压缩（自动计算目标码率 + 两遍编码/限码率）、关键帧/按间隔序列截帧与高质量调色板 GIF 制作（`palettegen` + `paletteuse`）、默认折叠在专业开关下的 FFmpeg 命令实时预览与自定义附加参数（`R-005`、`R-007`）；
  6. `批量处理`：批量视频编辑（统一参数/模板套用多文件）与批量格式转换并发队列。
- **FFmpeg 分发、持久化与防呆**：安装包内嵌全功能静态 GPL FFmpeg/ffprobe + 硬编探测与软编自动回落 + 设置页自定义路径 + GPL 许可声明（`R-008`、`D-005`）；`.ffpgx` JSON 工程 + 自定义预设 + 强制禁止覆盖原文件 + 非原生格式自动代理预览 + 中文错误转译（`R-007`、`R-009`、`D-006`）。

### Non-Goals (明确延后至 V2，`R-006`、`D-006`)

- 视频转场效果（淡化/推拉/溶解等片段间过渡滤镜）；
- 多视频轨画中画（PiP）与混合模式（Blend Mode）；
- 属性关键帧动画曲线；
- 可视化滤镜图节点连线编排；
- 编辑态定时自动快照与软件异常退出后未完成批量队列的自动断点恢复。

## 5. Constraints and Dependencies

- **目标平台**：macOS（Apple Silicon 实机验证 + x64 构建支持）与 Windows（x64 NSIS 自动化打包配置与 CI 验证，`R-001`、`D-007`、`A-002`）。
- **技术栈与本机工具链**：Electron + `electron-vite` + React + TypeScript + Tailwind CSS + Zustand + Vitest；本机已实测 Node v24.15.0、pnpm/npm 与 Homebrew FFmpeg 9.0.1 / ffprobe（`D-003`、`A-001`）。
- **二进制与开源合规**：内嵌全功能静态 FFmpeg/ffprobe（含 `libx264`/`libx265`），受 GPL 约束；项目采用 GPLv3 开源协议，安装包与仓库随附 `LICENSE`、`THIRD_PARTY_NOTICES.md` 与对应版本 FFmpeg 构建配置/源码获取说明（`R-008`、`D-005`、`K-002`）。
- **体积与性能边界**：打包脚本按目标平台仅打入对应单架构静态二进制，控制单安装包体量在 ~180–220MB；大视频播放走本地 Range 流，不将整视频读入渲染进程内存（`E-001`、`K-002`）。

## 6. Architecture Direction

### 目录分层与进程边界

```text
ffpgXui/
├── src/
│   ├── main/                      # Electron 主进程（Node.js）
│   │   ├── index.ts               # 窗口生命周期、协议/服务初始化与退出清理
│   │   ├── ipc/                   # 按域拆分 IPC Handlers（media/job/batch/project/settings）
│   │   ├── ffmpeg/
│   │   │   ├── binaryResolver.ts  # 自定义路径 -> 内嵌二进制 -> 开发态 PATH 解析
│   │   │   ├── hwAccelDetector.ts # 启动探测 VideoToolbox/NVENC/QSV/AMF 与可用性缓存
│   │   │   ├── probeService.ts    # ffprobe JSON 封装与结构化媒体模型映射
│   │   │   ├── filterGraphBuilder.ts # 纯函数构建视频/多音轨/水印/字幕 filter_complex
│   │   │   ├── commandCompiler.ts # 统一 JobSpec -> argv[] 编译与人类可读预览
│   │   │   ├── processRunner.ts   # spawn + -progress pipe:1 解析 + SIGTERM/SIGKILL 取消
│   │   │   └── errorTranslator.ts # FFmpeg stderr 特征匹配 -> 中文提示与修复建议
│   │   ├── media/
│   │   │   ├── rangeServer.ts     # 127.0.0.1 随机端口 + 会话 Token 的 HTTP Range 流服务
│   │   │   ├── thumbnailService.ts# 时间轴胶片缩略图与音频波形峰值抽取缓存
│   │   │   └── proxyService.ts    # MKV/HEVC/ProRes 等非原生格式后台轻量代理转码与 LRU 清理
│   │   ├── queue/
│   │   │   └── batchScheduler.ts  # 并发上限调度、单点失败隔离、临时文件原子替换与清理
│   │   └── storage/
│   │       ├── projectStore.ts    # .ffpgx v1 JSON 工程读写与缺失素材探测
│   │       ├── presetStore.ts     # 内置消费级场景预设 + 用户自定义预设持久化
│   │       └── settingsStore.ts   # 自定义 FFmpeg 路径、默认导出目录、并发数与缓存配额
│   ├── preload/
│   │   └── index.ts               # 严格 contextBridge 白名单 API 暴露
│   ├── shared/                    # 主/渲染进程共享类型、Zod 校验 Schema 与常量
│   └── renderer/                  # React + TypeScript 浅色工作台 UI
│       ├── styles/                # 图 1 极简浅色 Design Tokens（圆角/色板/层级）
│       ├── stores/                # Zustand 状态（素材库/时间轴/检视器/任务队列/设置）
│       ├── layout/                # TopBar + LeftIconRail + AssetDrawer + WorkspaceHost
│       ├── components/
│       │   ├── Player/            # 播放器 + 实时变换/调色/水印叠加预览 + 播放控条
│       │   ├── Timeline/          # 时间标尺、播放头、V1 胶片轨、A1/A2 波形轨与剪刀工具栏
│       │   ├── Inspector/         # 按模块切换的参数检视器 + 场景预设卡片 + 折叠专业命令区
│       │   └── ExportModal/       # 右上角导出主弹窗 + 防覆盖命名预览
│       └── modules/               # 视频信息 / 视频编辑 / 格式转换 / 音频处理 / 高级功能 / 批量队列
├── resources/bin/                 # 按平台打包注入的静态 ffmpeg / ffprobe（gitignored，由脚本准备）
├── scripts/                       # 静态二进制拉取校验脚本、构建验证脚本
├── .github/workflows/build.yml    # macOS + Windows 双平台自动化构建工作流
└── tests/                         # Vitest 单测（编译器/滤镜图/错误转译/防覆盖/队列）与集成测试
```

### 核心架构决策落地要点

- **统一任务描述符（`JobSpec`）**：单文件时间轴导出、各独立工具模块导出及批量任务均编译为统一的强类型 `JobSpec`，由纯函数 `commandCompiler.ts` + `filterGraphBuilder.ts` 生成 `string[]` 参数数组，绝不拼接 shell 字符串，规避中文/空格路径转义与命令注入风险（`D-002`、`K-001`）。
- **渐进披露 UI**：默认只显示一键场景预设与直观中文滑块/开关；「高级功能」中的命令预览与自定义附加参数默认折叠在“专业模式（高级用户）”开关内，打开后仍强制执行原文件防覆盖校验（`D-004`、`R-007`）。

## 7. Data, Permissions, and Integrations

- **Electron 安全边界**：启用 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`，所有文件读写与进程执行严格通过 `preload` 白名单 IPC 通道调用；本地 Range 流服务绑定 `127.0.0.1` 并要求请求携带主进程生成的随机会话 Token，防止同机跨站页面读取本地媒体。
- **文件与持久化模型**：
  - **`.ffpgx` 工程文件（JSON v1）**：包含 `schemaVersion: 1`、素材表（`id`、原始绝对路径、基础元数据摘要）、时间轴轨道与片段列表、各模块参数配置与导出配置；加载时校验所有素材路径是否存在，缺失项弹出“定位缺失素材”引导列表（`R-009`、`D-006`）。
  - **用户配置与自定义预设**：存放在 `app.getPath('userData')/config/`（`settings.json`、`custom-presets.json`）。
  - **临时与缓存目录**：代理预览与缩略图缓存存于 `app.getPath('userData')/cache/`（默认上限 4GB，LRU 清理 + 设置页一键清空）；导出过程先写入目标目录旁或临时目录的 `.ffpgx.tmp.<id>.<ext>`，成功退出码 `0` 后原子重命名为最终输出文件。
- **输出命名与原文件防覆盖**：导出前规范化比对输入路径列表与目标输出路径（`path.resolve` + macOS/Windows 大小写无关比对），若命中任一输入源路径则强制阻止并自动生成 `<原名>_已处理.<ext>` 或递增后缀 `_1`/`_2`（`R-009`）。
- **FFmpeg / ffprobe 解析链路**：
  1. 用户在设置页手动指定且通过可执行校验的路径；
  2. 打包后的 `process.resourcesPath/bin/<platform>-<arch>/ffmpeg(.exe)` 与 `ffprobe(.exe)`；
  3. 仅在开发模式下回退系统 `PATH`（如本机 `/opt/homebrew/bin/ffmpeg`），生产包缺失内嵌二进制时提示明确中文修复指引（`R-008`、`D-005`）。

## 8. Failure, Recovery, Security, and Compatibility

- **硬件加速自动降级**：启动时运行快速探测并缓存可用编码器（macOS `h264_videotoolbox`/`hevc_videotoolbox`，Windows `h264_nvenc`/`h264_qsv`/`h264_amf`）。实际任务若硬编启动失败或返回硬件初始化错误，主进程自动捕获并静默重试一次 `libx264`/`libx265` 软编，在任务完成通知中友好提示“已自动切换兼容模式完成导出”（`R-008`、`D-005`、`E-002`）。
- **常见参数防呆**：导出前自动校验并修正典型 FFmpeg 报错诱因——如 H.264/YUV420p 要求宽高为偶数（自动补齐 `trunc(iw/2)*2:trunc(ih/2)*2`）、像素格式默认补 `-pix_fmt yuv420p` 保证全播放器兼容、MP4 输出默认加 `-movflags +faststart`、目标体积压缩在过低码率时给出清晰中文预警。
- **中文错误转译层（`errorTranslator.ts`）**：内置常见 FFmpeg stderr 正则规则库（文件损坏/`moov atom not found`、磁盘空间不足、目标目录无写入权限、字幕文件编码异常、滤镜参数非法、音频采样率不兼容等），输出“通俗中文原因 + 下一步操作建议”，并将原始日志折叠在“查看技术详情”内便于排查反馈（`R-007`）。
- **批量队列容错与取消清理**：并发队列独立维护每条任务状态（`pending` / `running` / `completed` / `failed` / `cancelled`）；单任务失败仅标记自身并附中文原因，不阻断后续任务，支持一键“重试失败项”；取消任务或应用退出时先发送 `SIGTERM` 优雅中止（超时 3 秒转 `SIGKILL`），随后强制删除对应 `.ffpgx.tmp.*` 临时文件，确保零僵尸进程与零垃圾残留（`R-009`、`E-003`）。
- **非原生格式预览兼容**：导入后依据 `ffprobe` 的容器与编码判断 Chromium 是否原生可播；对 MKV、HEVC（无硬解环境）、ProRes、AVI 等格式自动在后台启动轻量代理转码（720p H.264 ultrafast + AAC MP4）并提示“正在准备流畅预览，可直接导出”，代理就绪后无缝切换播放源，最终导出始终作用于原始高质量源文件（`R-009`、`E-001`）。

## 9. Milestones

### M1：Electron 工作台骨架、图 1 浅色 UI、视频信息与本地流预览（含 `E-001`）

- **目标**：搭建可运行的 Electron + React/TypeScript 桌面工程，落地高还原图 1 的极简浅色圆角三栏布局，打通本地素材导入、`ffprobe`「视频信息」模块、本地 Range 流播放、基础时间轴缩略图/波形展示与非原生格式代理预览原型。
- **前置条件**：本机 Node v24.15.0 与 FFmpeg 9.0.1（`A-001`）；初始化项目依赖与安全 `preload` 通道。
- **实施范围**：
  - 初始化 `electron-vite` + React + TypeScript + Tailwind + Zustand + Vitest 项目骨架与安全窗口配置；
  - 实现图 1 视觉主题 Tokens 与双模式外壳（TopBar、左侧六大模块导航栏、素材导入抽屉、中央播放器、右侧检视器占位、底部时间轴骨架）；
  - 实现 `binaryResolver.ts`、`probeService.ts` 与完整「视频信息」模块（树形视图 + 摘要徽章 + JSON 导出）；
  - 实现 `rangeServer.ts`（带 Token 鉴权）、`thumbnailService.ts` 与 `proxyService.ts` 核心流程，完成 `E-001` 实测验证。
- **可观察验收证据**：
  - `pnpm test` 全部通过（覆盖 `binaryResolver`、`probeService`、`rangeServer` Range 切片逻辑）；
  - 启动 Electron 应用加载 1080p/4K MP4 及 MKV/HEVC 样本视频：拖动播放条响应 < 300ms、缩略图/波形正确呈现、MKV/HEVC 自动生成轻量代理并可流畅播放；
  - 界面截图核对图 1 极简浅色圆角布局与中文文案，「视频信息」可导出有效 JSON 文件。
- **失败或回退策略**：若 Electron 自定义协议存在 Range 拖动卡顿，直接固定使用 loopback HTTP Range 服务（`127.0.0.1`）作为唯一预览源；若某测试样本 WebAudio 解码超时，降级由 FFmpeg 抽取低采样 PCM 峰值数组供 Canvas 绘制波形。
- **人工确认点**：确认图 1 浅色 UI 视觉还原度、左侧六大模块导航体验及 `E-001` 预览流畅度后再推进 M2。

### M2：时间轴视频编辑、格式转换、一键场景预设与硬编探测兜底（含 `E-002`）

- **目标**：完成核心编译引擎（`commandCompiler.ts` + `filterGraphBuilder.ts` + `processRunner.ts`），完整落地「视频编辑」（单视频轨裁剪/分段合并 + 变换/调色/水印/变速 + 多音轨混音）与「格式转换」（主流容器/编码 + 一键场景预设 + 硬件加速自动探测与软编回落）。
- **前置条件**：M1 通过验收且 `E-001` 达标。
- **实施范围**：
  - 实现纯函数 `filterGraphBuilder.ts`、`commandCompiler.ts` 与带 `-progress pipe:1` 实时进度的 `processRunner.ts`；
  - 实现 `hwAccelDetector.ts` 与故障注入自动回落 `libx264` 逻辑，完成 `E-002` 验证；
  - 实现底部时间轴交互（剪刀分割、入出点拖拽、片段排序/删除合并、A1/A2 多音轨加入与起止时间拖拽、缩放）；
  - 实现右侧「视频编辑」与「格式转换」检视器、内置一键场景预设库（抖音/快手竖屏、B站高画质、微信/小红书小体积压缩、通用 MP4 兼容）及右上角导出弹窗（强制原文件防覆盖校验）。
- **可观察验收证据**：
  - Vitest 单测覆盖 `filterGraphBuilder` / `commandCompiler` 组合矩阵（裁剪+分段合并+缩放旋转+变速+调色+水印+双音轨混音）与原文件防覆盖校验；
  - `E-002` 实测记录：macOS VideoToolbox 探测 < 500ms，强制注入错误硬编名后自动回落 `libx264` 并成功输出可播放视频；
  - 使用真实视频跑通「时间轴裁剪分段+加 BGM+调色水印导出」与「抖音/微信场景预设格式转换」，用 `ffprobe` 校验输出分辨率、编码、时长与音画同步。
- **失败或回退策略**：若多片段合并 + 变速 + 独立多音轨在单次 `filter_complex` 出现时间戳偏移，拆分为确定性的两阶段管线（片段规范化 concat → 全局滤镜与混音封装）确保音画严密同步。
- **人工确认点**：抽检核心剪辑与预设导出成品画质/同步性及时间轴交互手感后进入 M3。

### M3：音频处理、高级功能、批量队列与 `.ffpgx` 工程/预设持久化（含 `E-003`）

- **目标**：补全图 2 其余全部业务模块（「音频处理」「高级功能」「批量视频编辑」「批量格式转换」），完善并发批量调度器、取消清理机制及 `.ffpgx` 工程与自定义预设持久化。
- **前置条件**：M2 验收通过且 `E-002` 达标。
- **实施范围**：
  - 实现「音频处理」模块（提取 MP3/AAC/WAV/FLAC、静音、替换原声/混入 BGM、音量增益与 `loudnorm` 归一化、淡入淡出）；
  - 实现「高级功能」模块（SRT/ASS 字幕硬烧录与软封装、按目标 MB 体积自动算码率两遍压缩、关键帧/间隔序列截帧与高质量调色板 GIF、默认折叠在专业开关内的 FFmpeg 命令实时预览与自定义参数）；
  - 实现 `batchScheduler.ts` 与「批量处理」双视图（批量视频编辑模板套用 + 批量格式转换并发队列，支持并发上限 1–4 调节、单点失败隔离、重试失败项、运行中取消与临时文件清理），完成 `E-003` 验证；
  - 实现 `.ffpgx` JSON 工程保存/打开/缺失素材重定位与自定义预设管理、代理缓存目录查看与一键清理。
- **可观察验收证据**：
  - `E-003` 实测通过：5 任务并发队列中取消运行任务并注入 1 个损坏文件，校验无残留 FFmpeg 进程、无 `.ffpgx.tmp.*` 垃圾文件、其余正常任务全部成功；
  - 实测跑通音频提取/归一化、SRT 字幕烧录、目标体积压缩（误差控制在目标体积 ±10% 内）、GIF 生成、批量 3 视频同时转码与 `.ffpgx` 保存重开/素材重定位。
- **失败或回退策略**：若目标体积两遍编码对极短/低码率视频码率下溢，自动拦截并给出中文建议最小体积下限，回落安全 CRF 保底编码。
- **人工确认点**：确认六大模块全链路与批量队列稳定性均满足预期后进入 M4 收口。

### M4：中文防呆打磨、自动化测试、GPL 合规与双端打包/CI 交付

- **目标**：完成大众新手级防呆与中文错误转译打磨、补齐自动化测试与 UI 端到端冒烟，打包并实机验收内嵌静态 FFmpeg 的 macOS `.dmg` 安装包，交付经校验的 Windows NSIS 配置、GPL 许可文件与 GitHub Actions 双端构建流水线。
- **前置条件**：M3 六大模块全链路闭环且 `E-003` 达标。
- **实施范围**：
  - 完善 `errorTranslator.ts` 常见 FFmpeg 错误中文映射、新手空态引导与设置页（自定义 FFmpeg 路径、硬件加速开关、缓存清理、关于与开源许可）；
  - 编写静态 FFmpeg/ffprobe 准备与 SHA-256 校验脚本（`scripts/fetch-ffmpeg.mjs`），补充 `LICENSE`（GPLv3）与 `THIRD_PARTY_NOTICES.md`；
  - 配置 `electron-builder.yml`（macOS DMG arm64/x64、Windows NSIS x64，按平台打包对应静态二进制到 `extraResources`）与 `.github/workflows/build.yml`；
  - 运行全量 Vitest 单测与 Electron Playwright 冒烟测试；在本机 macOS 产出 `.dmg`，挂载安装并断开系统 PATH 依赖验证离线开箱即用。
- **可观察验收证据**：
  - 全量单元与集成测试 100% 通过；
  - 本机成功构建 macOS `.dmg` 安装包，在隔离 `PATH` 环境下启动安装后的 `.app`，离线完成视频信息查看、单文件导出与批量转换；
  - `electron-builder` Windows NSIS 配置与 `.github/workflows/build.yml` 通过语法与 dry-run 校验，仓库包含完整 `LICENSE` 与 `THIRD_PARTY_NOTICES.md`。
- **失败或回退策略**：若外部静态 FFmpeg 下载源不稳定，提供可配置的镜像源参数及本地离线二进制放入 `resources/bin/` 直接打包路径；未签名包安装提示说明写入 `README.md` 发布指引。
- **人工确认点**：最终验收 macOS `.dmg` 离线开箱体验与图 1 视觉品质；登记对外公开发布前的延后发布门槛（Windows 真机冒烟、Apple 公证与 Windows 代码签名）。

## 10. Engineering Validation Plan

| ID | Unknown | Experiment | Pass criteria | Milestone |
|---|---|---|---|---|
| E-001 | Electron 下大文件及非 Chromium 原生格式（MKV/MOV/HEVC）的本地 Range 流播放、WebAudio 波形、缩略图与后台轻量代理转码预览性能。 | 搭建 M1 原型加载 1080p/4K MP4 及 MKV/HEVC 样本，实测本地 Range 流拖动延迟、缩略图生成耗时、内存曲线与后台代理切换播放。 | Range 流拖动响应 < 300ms、无明显内存泄漏、MKV/HEVC 可自动生成代理并平滑播放。 | M1 验收前 |
| E-002 | macOS VideoToolbox 与 Windows NVENC/QSV/AMF 硬件编码器可用性探测及不可用/报错时静默回落 `libx264` 软编的稳定性。 | 运行硬件探测并注入非法/不可用硬编编码器模拟故障，观察自动降级重跑与中文状态提示。 | 探测耗时 < 500ms；硬编失败自动回落 `libx264` 软编并成功输出可播放视频，无任务崩溃。 | M2 验收前 |
| E-003 | 批量并发队列在运行中取消（SIGTERM/SIGKILL）或单任务异常失败时，子进程彻底回收且不留残余临时输出文件与孤儿代理缓存。 | 构造 5 任务并发队列，取消运行中任务并注入 1 个损坏输入文件，检查进程表、临时目录与其余正常任务输出。 | 无僵尸 FFmpeg 进程、已取消任务残余 `.ffpgx.tmp.*` 清零、其余正常任务全部成功完成。 | M3 验收前 |

## 11. Requirement Traceability

| Requirement | Decision | Milestone | Verification |
|---|---|---|---|
| R-001（跨平台桌面端封装 FFmpeg） | D-001, D-003 | M1, M4 | 本机 macOS 启动运行与 DMG 打包验证 + Windows NSIS/CI 配置 |
| R-002（图 1 极简浅色圆角三栏 UI） | D-002, D-003 | M1, M2, M4 | UI 截图逐区核对 + Playwright 冒烟测试 |
| R-003（覆盖图 2 六大功能域） | D-002, D-004 | M1–M3 | 六大模块独立端到端用例实测 |
| R-004（双模式融合工作台） | D-002 | M1–M3 | 单文件多轨时间轴与批量队列视图切换实测 |
| R-005（V1 全模块实用核心版清单） | D-004 | M1–M3 | `commandCompiler`/`filterGraphBuilder` 单测矩阵 + `ffprobe` 产出核验 |
| R-006（V2 非目标边界控制） | D-004, D-006 | M1–M4 | 代码与 UI 范围评审确认无越界引入 |
| R-007（大众新手零命令行/场景预设/中文引导） | D-004 | M2, M3, M4 | 场景预设一键导出实测 + `errorTranslator` 中文转译单测 + 专业区默认折叠检查 |
| R-008（内嵌静态 GPL FFmpeg + 硬编软兜底 + 自定义路径） | D-005 | M1, M2, M4 | `E-002` 故障注入验收 + 隔离 `PATH` 离线启动 DMG 验证 + GPL 许可检查 |
| R-009（.ffpgx 工程/预设/防覆盖/队列容错/代理预览） | D-006 | M1, M3 | `E-001`、`E-003` 验收 + 防覆盖单测 + `.ffpgx` 保存重开与缺失素材重定位实测 |
| R-010（M1–M4 分阶段交付与双端打包配置） | D-007 | M1–M4 | 各里程碑验收记录 + macOS DMG 实机安装 + GitHub Actions CI 配置校验 |

## 12. Remaining Assumptions and Risks

### Assumptions

- `A-001`（已验证）：本机 macOS arm64 环境已具备 Homebrew FFmpeg 9.0.1（支持 VideoToolbox/x264/x265/SVT-AV1/libopus）与 Node v24.15.0，可直接支撑 M1–M4 研发与 macOS 打包实测。
- `A-002`（延后发布门槛）：当前无本地 Windows 真机与商业代码签名证书；V1 交付经校验的 Windows NSIS 与 GitHub Actions 构建配置，Windows 真机冒烟（含 NVENC/QSV/AMF 实机验证）及 Apple 公证/Windows 代码签名作为正式对外分发前的人工发布门槛。

### Risks and Mitigations

- `K-001`（High）：复杂多滤镜组合导致 `filter_complex` 顺序或参数非法 → 通过结构化 `JobSpec` + 纯函数 `FilterGraphBuilder` + 覆盖全部高频组合的 Vitest 单测矩阵 + 中文错误转译兜底缓解。
- `K-002`（Medium）：内嵌全功能静态 FFmpeg 导致安装包达 ~180–220MB 及 GPL 合规要求 → 按目标架构单打包二进制，明确 GPLv3 开源并在仓库及安装包内附带 `LICENSE` 与 `THIRD_PARTY_NOTICES.md`。
- `K-003`（Medium）：缺少 Windows 真机与签名证书导致系统级拦截/驱动兼容存在未实测盲区 → M4 接入 GitHub Actions `windows-latest` 自动构建与基础单测，对外发布前执行延后发布门槛清单。
