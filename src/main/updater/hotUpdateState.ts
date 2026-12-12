import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { join } from 'node:path';

export interface HotUpdateStateFile {
  schemaVersion: 1;
  activeVersion: string | null;
  pendingVersion: string | null;
  bootAttempts: number;
  lastGoodVersion: string | null;
  blockedVersions: string[];
  lastRollbackReason?: string;
  updatedAt: string;
}

export interface HotUpdateBundleMeta {
  schemaVersion: 1;
  version: string;
  minShellVersion: string;
  builtAt: string;
}

export interface HotUpdateBootContext {
  shellVersion: string;
  activeVersion: string;
  isHotLoaded: boolean;
  activeBundleDir: string | null;
  updatesRootDir: string;
  markBootHealthy: () => void;
  lastRollbackNotice?: string;
}

export interface ResolveHotBootPlanInput {
  updatesRootDir: string;
  bundledAppEntry: string;
  shellVersion: string;
  allowHotLoad: boolean;
}

export interface HotBootPlan {
  entryPath: string;
  bootContext: HotUpdateBootContext;
  recordFailureAndGetFallback: (err: unknown) => {
    entryPath: string;
    bootContext: HotUpdateBootContext;
  };
}

const DEFAULT_STATE: HotUpdateStateFile = {
  schemaVersion: 1,
  activeVersion: null,
  pendingVersion: null,
  bootAttempts: 0,
  lastGoodVersion: null,
  blockedVersions: [],
  updatedAt: ''
};

function parseSemverTuple(raw: string): [number, number, number] {
  const match = raw.trim().match(/^v?(\d+)\.(\d+)\.(\d+)/i);
  if (!match) {
    return [0, 0, 0];
  }
  return [
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10),
    Number.parseInt(match[3], 10)
  ];
}

/**
 * Compares two `x.y.z` (optional `v` prefix) semantic versions.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemverTuple(a);
  const pb = parseSemverTuple(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] < pb[i]) return -1;
    if (pa[i] > pb[i]) return 1;
  }
  return 0;
}

export function getUpdatesRootDir(userDataDir: string): string {
  return join(userDataDir, 'updates');
}

export function getVersionBundleDir(updatesRootDir: string, version: string): string {
  return join(updatesRootDir, 'versions', version);
}

export function readHotUpdateStateSync(updatesRootDir: string): HotUpdateStateFile {
  const statePath = join(updatesRootDir, 'state.json');
  try {
    if (!existsSync(statePath)) {
      return { ...DEFAULT_STATE, blockedVersions: [] };
    }
    const raw = JSON.parse(readFileSync(statePath, 'utf8')) as Partial<HotUpdateStateFile>;
    return {
      schemaVersion: 1,
      activeVersion: typeof raw.activeVersion === 'string' && raw.activeVersion ? raw.activeVersion : null,
      pendingVersion:
        typeof raw.pendingVersion === 'string' && raw.pendingVersion ? raw.pendingVersion : null,
      bootAttempts:
        typeof raw.bootAttempts === 'number' && Number.isFinite(raw.bootAttempts)
          ? Math.max(0, Math.floor(raw.bootAttempts))
          : 0,
      lastGoodVersion:
        typeof raw.lastGoodVersion === 'string' && raw.lastGoodVersion ? raw.lastGoodVersion : null,
      blockedVersions: Array.isArray(raw.blockedVersions)
        ? raw.blockedVersions.filter((v): v is string => typeof v === 'string' && v.length > 0)
        : [],
      ...(typeof raw.lastRollbackReason === 'string' && raw.lastRollbackReason
        ? { lastRollbackReason: raw.lastRollbackReason }
        : {}),
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : ''
    };
  } catch {
    return { ...DEFAULT_STATE, blockedVersions: [] };
  }
}

export function writeHotUpdateStateSync(updatesRootDir: string, state: HotUpdateStateFile): void {
  mkdirSync(updatesRootDir, { recursive: true });
  const statePath = join(updatesRootDir, 'state.json');
  const tmpPath = `${statePath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmpPath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  renameSync(tmpPath, statePath);
}

/**
 * Verifies an extracted bundle directory contains valid entrypoints and satisfies `minShellVersion`.
 */
export function validateExtractedBundleDirSync(
  bundleDir: string,
  expectedVersion: string | null,
  shellVersion: string
): HotUpdateBundleMeta | null {
  try {
    const appEntry = join(bundleDir, 'main', 'app.js');
    const preloadEntry = join(bundleDir, 'preload', 'index.js');
    const rendererEntry = join(bundleDir, 'renderer', 'index.html');
    const metaPath = join(bundleDir, 'bundle.json');

    if (
      !existsSync(appEntry) ||
      !existsSync(preloadEntry) ||
      !existsSync(rendererEntry) ||
      !existsSync(metaPath)
    ) {
      return null;
    }

    const parsed = JSON.parse(readFileSync(metaPath, 'utf8')) as Partial<HotUpdateBundleMeta>;
    if (
      parsed.schemaVersion !== 1 ||
      typeof parsed.version !== 'string' ||
      !parsed.version.trim() ||
      typeof parsed.minShellVersion !== 'string' ||
      !parsed.minShellVersion.trim()
    ) {
      return null;
    }

    if (expectedVersion && parsed.version !== expectedVersion) {
      return null;
    }

    if (compareSemver(shellVersion, parsed.minShellVersion) < 0) {
      return null;
    }

    return {
      schemaVersion: 1,
      version: parsed.version,
      minShellVersion: parsed.minShellVersion,
      builtAt: typeof parsed.builtAt === 'string' ? parsed.builtAt : ''
    };
  } catch {
    return null;
  }
}

function pruneOldVersionDirsSync(updatesRootDir: string, keepVersions: Set<string>): void {
  const versionsDir = join(updatesRootDir, 'versions');
  if (!existsSync(versionsDir)) return;
  try {
    for (const entry of readdirSync(versionsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (keepVersions.has(entry.name)) continue;
      rmSync(join(versionsDir, entry.name), { recursive: true, force: true });
    }
  } catch {
    // Best-effort cleanup
  }
}

function findValidLastGoodVersion(
  updatesRootDir: string,
  state: HotUpdateStateFile,
  shellVersion: string,
  blocked: Set<string>,
  excludeVersion: string
): string | null {
  const candidate = state.lastGoodVersion;
  if (!candidate || candidate === excludeVersion || blocked.has(candidate)) {
    return null;
  }
  if (compareSemver(candidate, shellVersion) <= 0) {
    return null;
  }
  const candidateDir = getVersionBundleDir(updatesRootDir, candidate);
  return validateExtractedBundleDirSync(candidateDir, candidate, shellVersion) ? candidate : null;
}

/**
 * Resolves whether to boot from the built-in shell `app.js` or a validated hot bundle in `userData/updates/`.
 * Automatically detects incomplete prior trial boots (`bootAttempts >= 1` while `pendingVersion === activeVersion`)
 * and rolls back safely to `lastGoodVersion` or the immutable built-in bundle.
 */
export function resolveHotBootPlanSync(input: ResolveHotBootPlanInput): HotBootPlan {
  const { updatesRootDir, bundledAppEntry, shellVersion, allowHotLoad } = input;

  const builtInContext: HotUpdateBootContext = {
    shellVersion,
    activeVersion: shellVersion,
    isHotLoaded: false,
    activeBundleDir: null,
    updatesRootDir,
    markBootHealthy: () => {
      // Nothing to clear on clean built-in boot
    }
  };

  if (!allowHotLoad) {
    return {
      entryPath: bundledAppEntry,
      bootContext: builtInContext,
      recordFailureAndGetFallback: () => ({
        entryPath: bundledAppEntry,
        bootContext: builtInContext
      })
    };
  }

  let state = readHotUpdateStateSync(updatesRootDir);
  let dirty = false;
  const blocked = new Set(state.blockedVersions);

  // If user installed a full shell >= cached hot bundle version, retire older hot state
  if (state.activeVersion && compareSemver(shellVersion, state.activeVersion) >= 0) {
    state = {
      ...state,
      activeVersion: null,
      pendingVersion: null,
      bootAttempts: 0,
      lastGoodVersion:
        state.lastGoodVersion && compareSemver(state.lastGoodVersion, shellVersion) > 0
          ? state.lastGoodVersion
          : null,
      updatedAt: new Date().toISOString()
    };
    dirty = true;
  }

  // Detect prior trial crash before markBootHealthy() ran
  if (
    state.activeVersion &&
    state.pendingVersion === state.activeVersion &&
    state.bootAttempts >= 1
  ) {
    const failedVer = state.activeVersion;
    blocked.add(failedVer);
    const fallbackVer = findValidLastGoodVersion(
      updatesRootDir,
      state,
      shellVersion,
      blocked,
      failedVer
    );
    state = {
      ...state,
      activeVersion: fallbackVer,
      pendingVersion: null,
      bootAttempts: 0,
      blockedVersions: Array.from(blocked),
      lastRollbackReason: `热更新版本 v${failedVer} 启动异常，已自动回滚到稳定版本`,
      updatedAt: new Date().toISOString()
    };
    dirty = true;
  }

  let selectedDir: string | null = null;
  let selectedVersion: string | null = null;

  if (
    state.activeVersion &&
    !blocked.has(state.activeVersion) &&
    compareSemver(state.activeVersion, shellVersion) > 0
  ) {
    const candidateDir = getVersionBundleDir(updatesRootDir, state.activeVersion);
    if (validateExtractedBundleDirSync(candidateDir, state.activeVersion, shellVersion)) {
      selectedDir = candidateDir;
      selectedVersion = state.activeVersion;
    } else {
      blocked.add(state.activeVersion);
      const fallbackVer = findValidLastGoodVersion(
        updatesRootDir,
        state,
        shellVersion,
        blocked,
        state.activeVersion
      );
      if (fallbackVer) {
        selectedDir = getVersionBundleDir(updatesRootDir, fallbackVer);
        selectedVersion = fallbackVer;
      }
      state = {
        ...state,
        activeVersion: fallbackVer,
        pendingVersion: null,
        bootAttempts: 0,
        blockedVersions: Array.from(blocked),
        lastRollbackReason: `热更新版本 v${state.activeVersion} 文件校验失败，已自动回滚到稳定版本`,
        updatedAt: new Date().toISOString()
      };
      dirty = true;
    }
  }

  // Record trial boot attempt BEFORE loading hot code so a hard crash triggers rollback next launch
  if (selectedVersion && state.pendingVersion === selectedVersion) {
    state = {
      ...state,
      bootAttempts: state.bootAttempts + 1,
      updatedAt: new Date().toISOString()
    };
    dirty = true;
  }

  if (dirty) {
    writeHotUpdateStateSync(updatesRootDir, state);
  }

  if (!selectedDir || !selectedVersion) {
    return {
      entryPath: bundledAppEntry,
      bootContext: {
        ...builtInContext,
        ...(state.lastRollbackReason ? { lastRollbackNotice: state.lastRollbackReason } : {}),
        markBootHealthy: () => {
          const latest = readHotUpdateStateSync(updatesRootDir);
          if (latest.lastRollbackReason) {
            writeHotUpdateStateSync(updatesRootDir, {
              ...latest,
              lastRollbackReason: undefined,
              updatedAt: new Date().toISOString()
            });
          }
          pruneOldVersionDirsSync(updatesRootDir, new Set());
        }
      },
      recordFailureAndGetFallback: () => ({
        entryPath: bundledAppEntry,
        bootContext: builtInContext
      })
    };
  }

  let markedHealthy = false;
  const activeBundleEntry = join(selectedDir, 'main', 'app.js');
  const activeVersion = selectedVersion;

  const bootContext: HotUpdateBootContext = {
    shellVersion,
    activeVersion,
    isHotLoaded: true,
    activeBundleDir: selectedDir,
    updatesRootDir,
    ...(state.lastRollbackReason ? { lastRollbackNotice: state.lastRollbackReason } : {}),
    markBootHealthy: () => {
      if (markedHealthy) return;
      markedHealthy = true;
      const latest = readHotUpdateStateSync(updatesRootDir);
      const keep = new Set<string>([activeVersion]);
      if (latest.lastGoodVersion) keep.add(latest.lastGoodVersion);
      if (latest.pendingVersion) keep.add(latest.pendingVersion);

      if (
        latest.pendingVersion === activeVersion ||
        latest.bootAttempts !== 0 ||
        latest.lastGoodVersion !== activeVersion ||
        latest.lastRollbackReason
      ) {
        writeHotUpdateStateSync(updatesRootDir, {
          ...latest,
          activeVersion,
          pendingVersion: null,
          bootAttempts: 0,
          lastGoodVersion: activeVersion,
          lastRollbackReason: undefined,
          updatedAt: new Date().toISOString()
        });
      }
      pruneOldVersionDirsSync(updatesRootDir, keep);
    }
  };

  return {
    entryPath: activeBundleEntry,
    bootContext,
    recordFailureAndGetFallback: (err: unknown) => {
      const latest = readHotUpdateStateSync(updatesRootDir);
      const nextBlocked = Array.from(new Set([...latest.blockedVersions, activeVersion]));
      const reasonDetail = err instanceof Error ? err.message : String(err);
      const notice = `热更新版本 v${activeVersion} 启动失败（${reasonDetail.slice(0, 80)}），已自动回滚到内置版本`;
      writeHotUpdateStateSync(updatesRootDir, {
        ...latest,
        activeVersion: null,
        pendingVersion: null,
        bootAttempts: 0,
        lastGoodVersion:
          latest.lastGoodVersion === activeVersion ? null : latest.lastGoodVersion,
        blockedVersions: nextBlocked,
        lastRollbackReason: notice,
        updatedAt: new Date().toISOString()
      });
      return {
        entryPath: bundledAppEntry,
        bootContext: {
          ...builtInContext,
          lastRollbackNotice: notice
        }
      };
    }
  };
}
