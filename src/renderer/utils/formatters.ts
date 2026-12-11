export function formatTimecode(totalSeconds: number, showMillis = false): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return showMillis ? '00:00.0' : '00:00';
  }
  const tenthsTotal = showMillis ? Math.round(totalSeconds * 10) : Math.floor(totalSeconds) * 10;
  const wholeSeconds = Math.floor(tenthsTotal / 10);
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const seconds = wholeSeconds % 60;
  const tenths = tenthsTotal % 10;

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  const base = hours > 0 ? `${String(hours).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`;
  return showMillis ? `${base}.${tenths}` : base;
}

/**
 * Formats seconds as MM:SS:CS (or HH:MM:SS:CS when >= 1 hour), e.g. 0.5 -> 00:00:50.
 */
export function formatCentisecondTimecode(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return '00:00:00';
  }
  const totalCentis = Math.round(totalSeconds * 100);
  const centis = totalCentis % 100;
  const wholeSeconds = Math.floor(totalCentis / 100);
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const seconds = wholeSeconds % 60;

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  const cs = String(centis).padStart(2, '0');
  return hours > 0
    ? `${String(hours).padStart(2, '0')}:${mm}:${ss}:${cs}`
    : `${mm}:${ss}:${cs}`;
}

/**
 * Parses user-entered timecodes: MM:SS:CS (e.g. 00:00:50), HH:MM:SS:CS, HH:MM:SS.frac,
 * MM:SS(.frac), or plain seconds (e.g. 2.5, 3.5s). Returns null for invalid inputs.
 */
export function parseTimecodeInput(raw: string): number | null {
  const normalized = raw.trim().replace(/：/g, ':').replace(/。/g, '.');
  if (!normalized) {
    return null;
  }

  if (normalized.includes(':')) {
    const parts = normalized.split(':').map((p) => p.trim());
    if (parts.some((p) => p.length === 0)) {
      return null;
    }

    if (parts.length === 4) {
      const [hhStr, mmStr, ssStr, csStr] = parts;
      if (
        !/^\d+$/.test(hhStr!) ||
        !/^\d+$/.test(mmStr!) ||
        !/^\d+$/.test(ssStr!) ||
        !/^\d{1,3}$/.test(csStr!)
      ) {
        return null;
      }
      const hh = Number(hhStr);
      const mm = Number(mmStr);
      const ss = Number(ssStr);
      const frac = Number(csStr) / Math.pow(10, csStr!.length);
      if (mm >= 60 || ss >= 60) {
        return null;
      }
      return Number((hh * 3600 + mm * 60 + ss + frac).toFixed(3));
    }

    if (parts.length === 3) {
      const [p0, p1, p2] = parts;
      if (p2!.includes('.')) {
        if (!/^\d+$/.test(p0!) || !/^\d+$/.test(p1!) || !/^\d+(?:\.\d+)?$/.test(p2!)) {
          return null;
        }
        const hh = Number(p0);
        const mm = Number(p1);
        const ss = Number(p2);
        if (!Number.isFinite(ss) || mm >= 60 || ss >= 60) {
          return null;
        }
        return Number((hh * 3600 + mm * 60 + ss).toFixed(3));
      }

      if (!/^\d+$/.test(p0!) || !/^\d+$/.test(p1!) || !/^\d{1,3}$/.test(p2!)) {
        return null;
      }
      const mm = Number(p0);
      const ss = Number(p1);
      const frac = Number(p2) / Math.pow(10, p2!.length);
      if (ss >= 60) {
        return null;
      }
      return Number((mm * 60 + ss + frac).toFixed(3));
    }

    if (parts.length === 2) {
      const [mmStr, ssStr] = parts;
      if (!/^\d+$/.test(mmStr!) || !/^\d+(?:\.\d+)?$/.test(ssStr!)) {
        return null;
      }
      const mm = Number(mmStr);
      const ss = Number(ssStr);
      if (!Number.isFinite(ss) || ss >= 60) {
        return null;
      }
      return Number((mm * 60 + ss).toFixed(3));
    }

    return null;
  }

  const plain = normalized.replace(/\s*(?:s|秒)$/i, '').trim();
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(plain)) {
    return null;
  }
  const value = Number(plain);
  if (!Number.isFinite(value) || value < 0) {
    return null;
  }
  return Number(value.toFixed(3));
}

export function formatDurationChinese(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return '0 秒';
  }
  if (totalSeconds < 60) {
    return `${totalSeconds.toFixed(1)} 秒`;
  }
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.round(totalSeconds % 60);
  if (mins < 60) {
    return `${mins} 分 ${secs} 秒`;
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hours} 小时 ${remMins} 分`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function formatBitrate(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) {
    return '未知';
  }
  if (bps >= 1_000_000) {
    return `${(bps / 1_000_000).toFixed(2)} Mbps`;
  }
  return `${Math.round(bps / 1000)} kbps`;
}

export function formatResolutionBadge(width?: number, height?: number): string {
  if (!width || !height) {
    return '';
  }
  if (height >= 2160 || width >= 3840) return '4K';
  if (height >= 1440 || width >= 2560) return '2K';
  if (height >= 1080) return '1080p';
  if (height >= 720) return '720p';
  if (height >= 480) return '480p';
  return `${width}×${height}`;
}

export function formatResolutionFull(width?: number, height?: number): string {
  if (!width || !height) {
    return '无画面';
  }
  const badge = formatResolutionBadge(width, height);
  return `${width} × ${height}${badge ? ` (${badge})` : ''}`;
}

type FileWithOptionalPath = File & { path?: string };
type BridgeAppWithPath = {
  getPathForFile?: (file: File) => string;
};

export function extractDroppedFilePaths(dataTransfer: DataTransfer | null): string[] {
  if (!dataTransfer) return [];
  const files = Array.from(dataTransfer.files ?? []);
  const appApi = (window.ffpgx?.app ?? undefined) as BridgeAppWithPath | undefined;

  const paths: string[] = [];
  for (const file of files) {
    let resolvedPath = '';
    if (appApi && typeof appApi.getPathForFile === 'function') {
      try {
        resolvedPath = appApi.getPathForFile(file);
      } catch {
        resolvedPath = '';
      }
    }
    if (!resolvedPath) {
      resolvedPath = (file as FileWithOptionalPath).path ?? '';
    }
    if (resolvedPath && !paths.includes(resolvedPath)) {
      paths.push(resolvedPath);
    }
  }
  return paths;
}

export function getRevealInFolderLabel(
  platform?: string | null,
  verb: 'show' | 'locate' = 'show'
): string {
  const isWin = platform === 'win32';
  if (verb === 'locate') {
    return isWin ? '在资源管理器中定位' : '在访达中定位';
  }
  return isWin ? '在资源管理器中显示' : '在访达中显示';
}
