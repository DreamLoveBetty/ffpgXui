import { existsSync, statSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, resolve } from 'node:path';
import { ProjectFileV1Schema } from '../../shared/schemas';
import type { ProjectFileV1 } from '../../shared/types';
import { createErrorInfo } from '../ffmpeg/errorTranslator';

export interface MissingProjectAsset {
  assetId: string;
  filePath: string;
  fileName: string;
}

export interface ProjectOpenResult {
  filePath: string;
  project: ProjectFileV1;
  missingAssets: MissingProjectAsset[];
}

export function normalizeProjectSavePath(targetPath: string): string {
  const resolved = resolve(targetPath.trim());
  return extname(resolved).toLowerCase() === '.ffpgx'
    ? resolved
    : `${resolved}.ffpgx`;
}

/**
 * Validates and atomically persists lightweight `.ffpgx` JSON v1 projects.
 */
export class ProjectStore {
  async saveProject(
    project: ProjectFileV1,
    targetPath: string
  ): Promise<{ savedPath: string; project: ProjectFileV1 }> {
    const savedPath = normalizeProjectSavePath(targetPath);
    const candidate: ProjectFileV1 = {
      ...project,
      schemaVersion: 1,
      updatedAt: new Date().toISOString()
    };

    const parsed = ProjectFileV1Schema.safeParse(candidate);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw createErrorInfo(
        'INVALID_PROJECT_FILE',
        `工程文件数据结构无效（${issue?.path.join('.') || 'project'}）：${issue?.message ?? '校验失败'}`,
        '请检查工程名称、素材列表与时间轴数据后再保存。'
      );
    }

    await mkdir(dirname(savedPath), { recursive: true });
    const tmpPath = `${savedPath}.tmp.${process.pid}.${Date.now()}`;
    await writeFile(tmpPath, `${JSON.stringify(parsed.data, null, 2)}\n`, 'utf8');
    await rename(tmpPath, savedPath);

    return { savedPath, project: parsed.data };
  }

  async openProject(filePath: string): Promise<ProjectOpenResult> {
    const resolved = resolve(filePath.trim());
    let rawText: string;
    try {
      rawText = await readFile(resolved, 'utf8');
    } catch (err) {
      throw createErrorInfo(
        'PROJECT_READ_FAILED',
        `无法读取工程文件：${basename(resolved)}`,
        '请确认该 .ffpgx 工程文件存在且有读取权限。',
        err instanceof Error ? err.message : String(err)
      );
    }

    let json: unknown;
    try {
      json = JSON.parse(rawText);
    } catch (err) {
      throw createErrorInfo(
        'PROJECT_JSON_INVALID',
        `工程文件 ${basename(resolved)} 格式损坏，无法解析 JSON`,
        '请确认文件未损坏或未用文本编辑器误改格式。',
        err instanceof Error ? err.message : String(err)
      );
    }

    const parsed = ProjectFileV1Schema.safeParse(json);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw createErrorInfo(
        'PROJECT_SCHEMA_UNSUPPORTED',
        `工程文件结构不受支持或已损坏（${issue?.path.join('.') || 'schema'}）`,
        '请确认这是 ffpgXui v1 生成的 .ffpgx 工程文件。'
      );
    }

    const missingAssets: MissingProjectAsset[] = [];
    for (const asset of parsed.data.assets) {
      let exists = false;
      try {
        exists = existsSync(asset.filePath) && statSync(asset.filePath).isFile();
      } catch {
        exists = false;
      }
      if (!exists) {
        missingAssets.push({
          assetId: asset.id,
          filePath: asset.filePath,
          fileName: asset.fileName
        });
      }
    }

    return {
      filePath: resolved,
      project: parsed.data,
      missingAssets
    };
  }
}

/**
 * Updates `recentProjects` keeping most-recent first and capping at 10 unique paths.
 */
export function appendRecentProject(
  current: string[],
  projectPath: string,
  limit = 10
): string[] {
  const normalized = resolve(projectPath);
  const filtered = current.filter((p) => resolve(p) !== normalized);
  return [normalized, ...filtered].slice(0, limit);
}
