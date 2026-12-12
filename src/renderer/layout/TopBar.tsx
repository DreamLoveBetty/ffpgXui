import { useEffect, useRef, useState } from 'react';
import { ArrowUpCircle, Check, Cpu, FolderOpen, RotateCw, Save, Settings, Upload } from 'lucide-react';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';
import { BrandMark } from '@renderer/components/common/BrandMark';

export function TopBar() {
  const projectName = useWorkspaceStore((s) => s.timeline.projectName);
  const setProjectName = useWorkspaceStore((s) => s.setProjectName);
  const hwAccel = useWorkspaceStore((s) => s.hwAccel);
  const binaryStatus = useWorkspaceStore((s) => s.binaryStatus);
  const setSettingsOpen = useWorkspaceStore((s) => s.setSettingsOpen);
  const setExportOpen = useWorkspaceStore((s) => s.setExportOpen);
  const updateStatus = useWorkspaceStore((s) => s.updateStatus);
  const restartAppToApplyUpdate = useWorkspaceStore((s) => s.restartAppToApplyUpdate);
  const saveProjectFile = useWorkspaceStore((s) => s.saveProjectFile);
  const openProjectFile = useWorkspaceStore((s) => s.openProjectFile);

  const [isEditingName, setIsEditingName] = useState(false);
  const [draftName, setDraftName] = useState(projectName);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraftName(projectName);
  }, [projectName]);

  useEffect(() => {
    if (isEditingName) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [isEditingName]);

  const commitName = () => {
    setProjectName(draftName);
    setIsEditingName(false);
  };

  const hwBadgeLabel = (() => {
    if (binaryStatus && !binaryStatus.resolved) {
      return '未检测到 FFmpeg';
    }
    if (!hwAccel) {
      return '硬件加速检测中';
    }
    if (hwAccel.hardwareAvailable) {
      const backendMap: Record<string, string> = {
        videotoolbox: 'VideoToolbox 硬编就绪',
        nvenc: 'NVENC 硬编就绪',
        qsv: 'QSV 硬编就绪',
        amf: 'AMF 硬编就绪'
      };
      return backendMap[hwAccel.activeBackend] ?? '硬件加速就绪';
    }
    return '兼容软件编码 (x264)';
  })();

  const isWarning = Boolean(binaryStatus && !binaryStatus.resolved);
  const isHwReady = Boolean(hwAccel?.hardwareAvailable && !isWarning);

  return (
    <header className="app-drag-region glass-bar mx-2.5 mt-2.5 flex h-[50px] shrink-0 items-center justify-between px-3.5">
      {/* Left: Brand Logo + Lightweight .ffpgx Project Controls */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          <BrandMark size={30} className="shrink-0" />
          <div className="flex items-baseline gap-1.5">
            <span className="text-[15px] font-bold tracking-tight text-ink">ffpgXui</span>
            <span className="glass-chip rounded-md px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
              桌面剪辑台
            </span>
          </div>
        </div>

        <div className="app-no-drag glass-chip hidden items-center gap-0.5 rounded-full p-0.5 sm:flex">
          <button
            type="button"
            title="保存为 .ffpgx 轻量工程文件"
            onClick={() => void saveProjectFile()}
            className="app-no-drag pressable flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-ink-3 hover:bg-surface/85 hover:text-ink"
          >
            <Save className="h-3 w-3" />
            <span>保存工程</span>
          </button>
          <button
            type="button"
            title="打开已保存的 .ffpgx 工程文件"
            onClick={() => void openProjectFile()}
            className="app-no-drag pressable flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-ink-3 hover:bg-surface/85 hover:text-ink"
          >
            <FolderOpen className="h-3 w-3" />
            <span>打开工程</span>
          </button>
        </div>
      </div>

      {/* Center: Editable Project Name */}
      <div className="flex flex-1 items-center justify-center px-3">
        {isEditingName ? (
          <div className="app-no-drag glass-input flex items-center gap-1.5 rounded-xl px-2.5 py-1">
            <input
              ref={inputRef}
              type="text"
              aria-label="项目名称"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitName();
                if (e.key === 'Escape') {
                  setDraftName(projectName);
                  setIsEditingName(false);
                }
              }}
              className="app-no-drag w-52 bg-transparent text-center text-[13px] font-medium text-ink focus:outline-none"
            />
            <button
              type="button"
              aria-label="确认项目名称"
              onMouseDown={(e) => e.preventDefault()}
              onClick={commitName}
              className="app-no-drag rounded-md p-0.5 text-ink hover:bg-line/10"
            >
              <Check className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            title="点击重命名项目"
            onClick={() => setIsEditingName(true)}
            className="app-no-drag rounded-xl px-3 py-1 text-[13px] font-medium text-ink transition-colors hover:bg-surface/60"
          >
            {projectName}
          </button>
        )}
      </div>

      {/* Right: Update Pill, HW Accel Badge, Settings & Primary Export Pill */}
      <div className="flex items-center justify-end gap-2">
        {updateStatus?.phase === 'ready-to-restart' && (
          <button
            type="button"
            onClick={() => void restartAppToApplyUpdate()}
            title="热更新已下载就绪，点击重启应用生效"
            className="app-no-drag pressable flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/12 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
          >
            <RotateCw className="h-3 w-3" />
            <span>重启更新 v{updateStatus.availableVersion}</span>
          </button>
        )}
        {updateStatus?.phase === 'available' && (
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title="发现新版本热更新包，打开设置查看详情"
            className="app-no-drag pressable flex items-center gap-1 rounded-full border border-[#EA580C]/30 bg-[#EA580C]/10 px-2.5 py-1 text-[11px] font-semibold text-[#C2410C] hover:bg-[#EA580C]/18 dark:text-[#FB923C]"
          >
            <ArrowUpCircle className="h-3 w-3" />
            <span>新版本 v{updateStatus.availableVersion}</span>
          </button>
        )}
        {updateStatus?.phase === 'shell-upgrade-required' && (
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title="当前基础壳版本过低，请前往设置页下载完整安装包"
            className="app-no-drag pressable flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/12 px-2.5 py-1 text-[11px] font-semibold text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
          >
            <ArrowUpCircle className="h-3 w-3" />
            <span>新版安装包 v{updateStatus.availableVersion}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title={hwAccel?.summaryLabel ?? '查看 FFmpeg 与硬件加速状态'}
          className={`app-no-drag pressable flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium backdrop-blur-sm ${
            isWarning
              ? 'border-rose-500/25 bg-rose-500/10 text-rose-800 hover:bg-rose-500/15'
              : isHwReady
                ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-800 hover:bg-emerald-500/15'
                : 'glass-chip text-ink-3 hover:text-ink'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isWarning ? 'bg-rose-500' : isHwReady ? 'bg-emerald-500' : 'bg-line-stronger'
            }`}
          />
          <Cpu className="h-3 w-3 opacity-80" />
          <span>{hwBadgeLabel}</span>
        </button>

        <button
          type="button"
          aria-label="导出"
          onClick={() => setExportOpen(true)}
          className="app-no-drag pressable flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-[12px] font-semibold text-on-primary shadow-card hover:bg-primary-hover"
        >
          <Upload className="h-3.5 w-3.5" />
          <span>导出</span>
        </button>

        <button
          type="button"
          aria-label="打开设置"
          title="引擎与偏好设置"
          onClick={() => setSettingsOpen(true)}
          className="app-no-drag pressable glass-chip flex h-8 w-8 items-center justify-center rounded-full text-ink-2 hover:bg-surface/90 hover:text-ink"
        >
          <Settings className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
