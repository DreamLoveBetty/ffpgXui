import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { PresetSchema } from '../../shared/schemas';
import type { Preset } from '../../shared/types';
import { createErrorInfo } from '../ffmpeg/errorTranslator';

export const BUILT_IN_PRESETS: Preset[] = [
  {
    id: 'preset-universal-mp4',
    name: '通用 MP4 高兼容 H.264',
    description: 'H.264 + AAC 通用封装，手机、微信、电视与浏览器全平台直接播放',
    category: 'platform',
    module: 'format-convert',
    badge: '推荐',
    isBuiltIn: true,
    jobTemplate: {
      kind: 'format-convert',
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      qualityMode: 'crf',
      crf: 21,
      audioBitrateKbps: 128,
      pixelFormat: 'yuv420p',
      preferHardwareAccel: true
    }
  },
  {
    id: 'preset-douyin-vertical',
    name: '抖音 / 快手竖屏',
    description: '竖屏 1080×1920 · 60fps 高清流媒体，横屏素材自动安全黑边适配',
    category: 'platform',
    module: 'format-convert',
    badge: '1080×1920',
    isBuiltIn: true,
    jobTemplate: {
      kind: 'format-convert',
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      qualityMode: 'crf',
      crf: 20,
      width: 1080,
      height: 1920,
      fps: 60,
      audioBitrateKbps: 128,
      pixelFormat: 'yuv420p',
      preferHardwareAccel: true
    }
  },
  {
    id: 'preset-bilibili-hq',
    name: 'B站高画质 1080p60',
    description: '1920×1080 · 60fps 高保真画质与 192k 立体声，保留暗部与运动细节',
    category: 'quality',
    module: 'format-convert',
    badge: '1080p60',
    isBuiltIn: true,
    jobTemplate: {
      kind: 'format-convert',
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      qualityMode: 'crf',
      crf: 18,
      width: 1920,
      height: 1080,
      fps: 60,
      audioBitrateKbps: 192,
      pixelFormat: 'yuv420p',
      preferHardwareAccel: true
    }
  },
  {
    id: 'preset-wechat-compact',
    name: '微信 / 小红书小体积压缩',
    description: '720p H.264 轻量化压缩，兼顾清晰度与快速上传分享',
    category: 'size',
    module: 'format-convert',
    badge: '小体积',
    isBuiltIn: true,
    jobTemplate: {
      kind: 'format-convert',
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      qualityMode: 'crf',
      crf: 27,
      width: 1280,
      height: 720,
      audioBitrateKbps: 96,
      pixelFormat: 'yuv420p',
      preferHardwareAccel: true
    }
  },
  {
    id: 'preset-hevc-compact',
    name: '高效 HEVC 省空间',
    description: 'H.265 / HEVC 编码，同画质下比 H.264 节省约 35% 存储空间',
    category: 'size',
    module: 'format-convert',
    badge: 'H.265',
    isBuiltIn: true,
    jobTemplate: {
      kind: 'format-convert',
      container: 'mp4',
      videoCodec: 'h265',
      audioCodec: 'aac',
      qualityMode: 'crf',
      crf: 24,
      audioBitrateKbps: 128,
      pixelFormat: 'yuv420p',
      preferHardwareAccel: true
    }
  },
  {
    id: 'preset-webm-vp9',
    name: '网页轻量 WebM VP9',
    description: 'VP9 + Opus 开源网页格式，适合博客嵌入与现代浏览器直接播放',
    category: 'platform',
    module: 'format-convert',
    badge: 'WebM',
    isBuiltIn: true,
    jobTemplate: {
      kind: 'format-convert',
      container: 'webm',
      videoCodec: 'vp9',
      audioCodec: 'opus',
      qualityMode: 'crf',
      crf: 30,
      audioBitrateKbps: 128,
      pixelFormat: 'yuv420p',
      preferHardwareAccel: false
    }
  },
  {
    id: 'preset-animated-gif',
    name: '高清动图 GIF',
    description: '640px · 15fps 双调色板优化 GIF 动图，适合微信表情与文档演示',
    category: 'platform',
    module: 'format-convert',
    badge: 'GIF',
    isBuiltIn: true,
    jobTemplate: {
      kind: 'format-convert',
      container: 'gif',
      videoCodec: 'none',
      audioCodec: 'none',
      width: 640,
      fps: 15,
      gifOptions: {
        fps: 15,
        width: 640,
        paletteMode: 'high-quality'
      }
    }
  }
];

export interface PresetStoreOptions {
  configDir: string;
  fileName?: string;
}

/**
 * Provides built-in consumer scenario presets plus persisted user custom presets.
 */
export class PresetStore {
  private readonly filePath: string;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(options: PresetStoreOptions) {
    this.filePath = join(options.configDir, options.fileName ?? 'custom-presets.json');
  }

  getBuiltInPresets(): Preset[] {
    return BUILT_IN_PRESETS.map((preset) => ({
      ...preset,
      jobTemplate: { ...preset.jobTemplate }
    }));
  }

  async listCustomPresets(): Promise<Preset[]> {
    try {
      const text = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(text) as unknown;
      if (!Array.isArray(parsed)) {
        return [];
      }
      const valid: Preset[] = [];
      for (const item of parsed) {
        const res = PresetSchema.safeParse(item);
        if (res.success) {
          valid.push({ ...res.data, isBuiltIn: false });
        }
      }
      return valid;
    } catch {
      return [];
    }
  }

  async listPresets(): Promise<Preset[]> {
    const custom = await this.listCustomPresets();
    return [...this.getBuiltInPresets(), ...custom];
  }

  async saveCustomPreset(preset: Preset): Promise<Preset[]> {
    const normalized: Preset = PresetSchema.parse({
      ...preset,
      isBuiltIn: false,
      category: 'custom',
      createdAt: preset.createdAt ?? new Date().toISOString()
    });

    const existing = await this.listCustomPresets();
    const filtered = existing.filter((item) => item.id !== normalized.id);
    filtered.push(normalized);
    await this.persistCustomPresets(filtered);
    return this.listPresets();
  }

  async deleteCustomPreset(presetId: string): Promise<Preset[]> {
    if (BUILT_IN_PRESETS.some((p) => p.id === presetId)) {
      throw createErrorInfo(
        'BUILTIN_PRESET_READONLY',
        '内置场景预设不可删除',
        '您可以创建或删除自己的自定义预设。'
      );
    }
    const existing = await this.listCustomPresets();
    const next = existing.filter((item) => item.id !== presetId);
    await this.persistCustomPresets(next);
    return this.listPresets();
  }

  private async persistCustomPresets(presets: Preset[]): Promise<void> {
    const serialized = `${JSON.stringify(presets, null, 2)}\n`;
    const run = this.writeChain.then(async () => {
      await mkdir(dirname(this.filePath), { recursive: true });
      const tmpPath = `${this.filePath}.tmp.${process.pid}.${Date.now()}`;
      await writeFile(tmpPath, serialized, 'utf8');
      await rename(tmpPath, this.filePath);
    });
    this.writeChain = run.catch(() => undefined);
    await run;
  }
}
