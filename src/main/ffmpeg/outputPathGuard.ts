import { existsSync } from 'node:fs';
import { join, parse, resolve } from 'node:path';
import type { JobSpec } from '../../shared/types';
import { createErrorInfo } from './errorTranslator';

export interface SafeOutputPathOptions {
  inputPaths: string[];
  desiredOutputPath: string;
  extraSourcePaths?: string[];
  existsFn?: (candidatePath: string) => boolean;
  platform?: NodeJS.Platform;
}

export interface SafeOutputPathResolution {
  safeOutputPath: string;
  renamedFromCollision: boolean;
  reason?: string;
}

/**
 * Normalizes a file path for overwrite collision comparison.
 * macOS (APFS/HFS+ default) and Windows (NTFS) are treated case-insensitively.
 */
export function normalizePathForComparison(
  filePath: string,
  platform: NodeJS.Platform = process.platform
): string {
  const resolved = resolve(filePath);
  return platform === 'darwin' || platform === 'win32'
    ? resolved.toLowerCase()
    : resolved;
}

/**
 * Collects all source file paths referenced by a `JobSpec` (primary inputs, timeline mediaSources,
 * watermark image, BGM audio, and subtitle files) to forbid overwriting any input file.
 */
export function collectProtectedInputPaths(
  spec: Pick<
    JobSpec,
    'inputPaths' | 'mediaSources' | 'watermark' | 'audioOptions' | 'subtitleOptions'
  >,
  extraSourcePaths: string[] = []
): string[] {
  const rawPaths: Array<string | undefined> = [
    ...spec.inputPaths,
    ...Object.values(spec.mediaSources ?? {}).map((s) => s.filePath),
    spec.watermark?.imagePath,
    spec.audioOptions?.bgmPath,
    spec.subtitleOptions?.subtitlePath,
    ...extraSourcePaths
  ];

  const seen = new Set<string>();
  const collected: string[] = [];
  for (const item of rawPaths) {
    if (typeof item !== 'string' || item.trim().length === 0) {
      continue;
    }
    const resolved = resolve(item.trim());
    if (!seen.has(resolved)) {
      seen.add(resolved);
      collected.push(resolved);
    }
  }
  return collected;
}

/**
 * Returns true when `candidatePath` matches any protected source path.
 */
export function isPathCollidingWithInputs(
  candidatePath: string,
  inputPaths: string[],
  platform: NodeJS.Platform = process.platform
): boolean {
  const candidateNorm = normalizePathForComparison(candidatePath, platform);
  return inputPaths.some(
    (src) => normalizePathForComparison(src, platform) === candidateNorm
  );
}

/**
 * Hard guard executed immediately before FFmpeg invocation to guarantee no source file is ever overwritten.
 */
export function assertSafeOutputPath(
  outputPath: string,
  inputPaths: string[],
  platform: NodeJS.Platform = process.platform
): void {
  if (isPathCollidingWithInputs(outputPath, inputPaths, platform)) {
    throw createErrorInfo(
      'OVERWRITE_FORBIDDEN',
      '安全保护已阻止导出：输出路径与输入源文件相同，禁止覆盖原文件',
      '请更改输出文件名或导出目录后重试。'
    );
  }
}

/**
 * Resolves a guaranteed non-colliding, non-overwriting output path.
 * Appends `_已处理` first, then `_1`, `_2`, ... if collisions or existing files remain.
 */
export function resolveSafeOutputPath(
  options: SafeOutputPathOptions
): SafeOutputPathResolution {
  const platform = options.platform ?? process.platform;
  const existsFn = options.existsFn ?? existsSync;

  const trimmedDesired = options.desiredOutputPath?.trim();
  if (!trimmedDesired) {
    throw createErrorInfo(
      'INVALID_OUTPUT_PATH',
      '输出文件路径不能为空',
      '请选择有效的导出保存位置。'
    );
  }

  const protectedSources = [
    ...options.inputPaths,
    ...(options.extraSourcePaths ?? [])
  ]
    .filter((p) => typeof p === 'string' && p.trim().length > 0)
    .map((p) => resolve(p.trim()));

  const desiredResolved = resolve(trimmedDesired);
  const collidesDesired = isPathCollidingWithInputs(
    desiredResolved,
    protectedSources,
    platform
  );
  const existsDesired = safeExists(existsFn, desiredResolved);

  if (!collidesDesired && !existsDesired) {
    return {
      safeOutputPath: desiredResolved,
      renamedFromCollision: false
    };
  }

  const parsed = parse(desiredResolved);
  const hasProcessedSuffix = parsed.name.endsWith('_已处理');
  const baseStem = hasProcessedSuffix ? parsed.name : `${parsed.name}_已处理`;

  if (!hasProcessedSuffix) {
    const firstCandidate = join(parsed.dir, `${baseStem}${parsed.ext}`);
    if (
      !isPathCollidingWithInputs(firstCandidate, protectedSources, platform) &&
      !safeExists(existsFn, firstCandidate)
    ) {
      return {
        safeOutputPath: firstCandidate,
        renamedFromCollision: true,
        reason: collidesDesired
          ? '输出路径与输入源文件重名，已自动追加 _已处理 后缀'
          : '目标文件已存在，已自动追加 _已处理 后缀防止覆盖'
      };
    }
  }

  for (let index = 1; index <= 9999; index++) {
    const candidate = join(parsed.dir, `${baseStem}_${index}${parsed.ext}`);
    if (
      !isPathCollidingWithInputs(candidate, protectedSources, platform) &&
      !safeExists(existsFn, candidate)
    ) {
      return {
        safeOutputPath: candidate,
        renamedFromCollision: true,
        reason: collidesDesired
          ? '输出路径与输入源文件重名，已自动递增命名保护原文件'
          : '目标文件已存在，已自动递增命名防止覆盖'
      };
    }
  }

  throw createErrorInfo(
    'OUTPUT_PATH_EXHAUSTED',
    '无法在目标目录生成不重名的输出文件路径',
    '请手动更换导出文件名或目标文件夹。'
  );
}

function safeExists(existsFn: (p: string) => boolean, targetPath: string): boolean {
  try {
    return existsFn(targetPath);
  } catch {
    return false;
  }
}
