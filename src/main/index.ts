import { app } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { applyGlobalUserAgentFallback } from './download/browserHeaders';
import {
  getUpdatesRootDir,
  resolveHotBootPlanSync,
  type HotUpdateBootContext
} from './updater/hotUpdateState';

interface AppMainModule {
  startApp?: (bootContext: HotUpdateBootContext) => Promise<void>;
}

function resolveShellVersion(): string {
  if (!app.isPackaged) {
    const candidates = [
      join(app.getAppPath(), 'package.json'),
      join(__dirname, '../../package.json'),
      join(process.cwd(), 'package.json')
    ];
    for (const candidate of candidates) {
      if (!existsSync(candidate)) continue;
      try {
        const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as {
          name?: unknown;
          version?: unknown;
        };
        if (
          parsed.name === 'ffpgxui' &&
          typeof parsed.version === 'string' &&
          parsed.version.trim().length > 0
        ) {
          return parsed.version.trim();
        }
      } catch {
        // Ignore unreadable candidate and try next fallback.
      }
    }
  }
  return app.getVersion();
}

/**
 * Thin immutable bootstrap shell.
 * Resolves either a verified hot-update bundle in `userData/updates/` or the built-in `out/main/app.js`,
 * rolling back automatically if a newly staged hot bundle throws or crashes on startup.
 */
async function bootstrapShell(): Promise<void> {
  await app.whenReady();
  applyGlobalUserAgentFallback(app);

  const shellVersion = resolveShellVersion();
  const allowHotLoad =
    app.isPackaged || process.env['FFPGX_ENABLE_HOT_UPDATE_DEV'] === '1';
  const updatesRootDir = getUpdatesRootDir(app.getPath('userData'));
  const bundledAppEntry = join(__dirname, 'app.js');

  const plan = resolveHotBootPlanSync({
    updatesRootDir,
    bundledAppEntry,
    shellVersion,
    allowHotLoad
  });

  const dynamicRequire = createRequire(__filename);
  const bootFromEntry = async (
    entryPath: string,
    bootContext: HotUpdateBootContext
  ): Promise<void> => {
    const loaded = dynamicRequire(entryPath) as AppMainModule;
    if (typeof loaded.startApp !== 'function') {
      throw new Error(`Invalid main entry at ${entryPath}: missing startApp()`);
    }
    await loaded.startApp(bootContext);
  };

  try {
    await bootFromEntry(plan.entryPath, plan.bootContext);
  } catch (err) {
    if (plan.bootContext.isHotLoaded) {
      const fallback = plan.recordFailureAndGetFallback(err);
      await bootFromEntry(fallback.entryPath, fallback.bootContext);
    } else {
      throw err;
    }
  }
}

void bootstrapShell();
