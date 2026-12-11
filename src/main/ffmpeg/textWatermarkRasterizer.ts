import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import type { WatermarkSettings } from '../../shared/types';
import { createErrorInfo } from './errorTranslator';

const execFileAsync = promisify(execFile);

const MACOS_FONT_CANDIDATES = [
  '/System/Library/Fonts/PingFang.ttc',
  '/System/Library/Fonts/STHeiti Medium.ttc',
  '/System/Library/Fonts/Hiragino Sans GB.ttc',
  '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
  '/Library/Fonts/Arial Unicode.ttf',
  '/System/Library/Fonts/Supplemental/Songti.ttc',
  '/System/Library/Fonts/Helvetica.ttc'
];

const WINDOWS_FONT_CANDIDATES = [
  'C:\\Windows\\Fonts\\msyh.ttc',
  'C:\\Windows\\Fonts\\msyhbd.ttc',
  'C:\\Windows\\Fonts\\simhei.ttf',
  'C:\\Windows\\Fonts\\simsun.ttc',
  'C:\\Windows\\Fonts\\arial.ttf'
];

const LINUX_FONT_CANDIDATES = [
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
];

/**
 * Resolves an existing CJK-capable system font path for FFmpeg `drawtext` / Pillow rendering.
 */
export function resolveSystemFontFile(
  platform: NodeJS.Platform = process.platform,
  existsFn: (filePath: string) => boolean = existsSync
): string | null {
  const candidates =
    platform === 'darwin'
      ? MACOS_FONT_CANDIDATES
      : platform === 'win32'
        ? WINDOWS_FONT_CANDIDATES
        : LINUX_FONT_CANDIDATES;

  for (const candidate of candidates) {
    try {
      if (existsFn(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore permission errors on individual paths
    }
  }
  return null;
}

const filterCapabilityCache = new Map<string, Set<string>>();

/**
 * Queries and caches whether an FFmpeg binary includes a given filter (e.g. `drawtext`).
 */
export async function ffmpegSupportsFilter(
  ffmpegPath: string | null,
  filterName: string
): Promise<boolean> {
  if (!ffmpegPath) {
    return false;
  }

  let cached = filterCapabilityCache.get(ffmpegPath);
  if (!cached) {
    cached = new Set<string>();
    try {
      const { stdout } = await execFileAsync(ffmpegPath, ['-hide_banner', '-filters'], {
        timeout: 3000,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024
      });
      for (const line of stdout.split(/\r?\n/)) {
        const match = line.match(/^\s*[T.][S.][C.]?\s+([^\s]+)/);
        if (match?.[1]) {
          cached.add(match[1]);
        }
      }
      filterCapabilityCache.set(ffmpegPath, cached);
    } catch {
      return false;
    }
  }

  return cached.has(filterName);
}

/**
 * Renders a transparent RGBA PNG for text watermarks when the active FFmpeg build lacks `drawtext`
 * (such as Homebrew's default macOS `ffmpeg` bottle without `libfreetype`).
 */
export async function rasterizeTextWatermarkPng(
  watermark: WatermarkSettings,
  outputPngPath: string,
  platform: NodeJS.Platform = process.platform
): Promise<string> {
  const text = (watermark.text ?? '').trim();
  if (!text) {
    throw createErrorInfo(
      'WATERMARK_TEXT_EMPTY',
      '文字水印内容不能为空',
      '请输入水印文字或关闭水印开关后重试。'
    );
  }

  await mkdir(dirname(outputPngPath), { recursive: true });
  const fontSize = Math.max(12, Math.min(200, Math.round(watermark.fontSize ?? 28)));
  const hexColor = normalizeHexColor(watermark.fontColor ?? '#FFFFFF');
  const fontFile = resolveSystemFontFile(platform);

  const pythonScript = `
import math, sys
from PIL import Image, ImageDraw, ImageFont

text, out_path, font_path, size_str, hex_color = sys.argv[1:6]
font_size = int(size_str)
r = int(hex_color[1:3], 16)
g = int(hex_color[3:5], 16)
b = int(hex_color[5:7], 16)

font = None
if font_path:
    try:
        font = ImageFont.truetype(font_path, font_size)
    except Exception:
        font = None
if font is None:
    font = ImageFont.load_default()

probe = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
draw = ImageDraw.Draw(probe)
bbox = draw.textbbox((0, 0), text, font=font)
w = max(8, int(math.ceil(bbox[2] - bbox[0])) + 16)
h = max(8, int(math.ceil(bbox[3] - bbox[1])) + 16)

img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
draw2 = ImageDraw.Draw(img)
# Subtle drop shadow for legibility on bright frames
draw2.text((int(round(8 - bbox[0])) + 1, int(round(8 - bbox[1])) + 1), text, font=font, fill=(0, 0, 0, 110))
draw2.text((int(round(8 - bbox[0])), int(round(8 - bbox[1]))), text, font=font, fill=(r, g, b, 255))
img.save(out_path, "PNG")
`;

  try {
    await execFileAsync(
      'python3',
      ['-c', pythonScript, text, outputPngPath, fontFile ?? '', String(fontSize), hexColor],
      { timeout: 5000, windowsHide: true }
    );
    return outputPngPath;
  } catch (err) {
    throw createErrorInfo(
      'WATERMARK_RASTERIZE_FAILED',
      '当前 FFmpeg 未内置 drawtext 滤镜，且生成文字水印图层失败',
      '请改用图片水印，或在设置中使用带 libfreetype/drawtext 支持的完整版 FFmpeg。',
      err instanceof Error ? err.message : String(err)
    );
  }
}

function normalizeHexColor(raw: string): string {
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed;
  }
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return '#FFFFFF';
}
