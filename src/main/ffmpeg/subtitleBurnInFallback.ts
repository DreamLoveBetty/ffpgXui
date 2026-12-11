import { execFile } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import type { SubtitleCue } from '../../shared/types';
import { createErrorInfo } from './errorTranslator';
import { resolveSystemFontFile } from './textWatermarkRasterizer';

const execFileAsync = promisify(execFile);

export type { SubtitleCue };

export interface RenderedSubtitleCue extends SubtitleCue {
  pngPath: string;
}

/**
 * Decodes subtitle file bytes supporting UTF-8 (with or without BOM),
 * UTF-16LE (`0xFF 0xFE`), and UTF-16BE (`0xFE 0xFF`).
 */
export function decodeSubtitleBuffer(buf: Buffer): string {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const payload = buf.subarray(2);
    const evenLen = payload.length - (payload.length % 2);
    const swapped = Buffer.allocUnsafe(evenLen);
    for (let i = 0; i < evenLen; i += 2) {
      swapped[i] = payload[i + 1]!;
      swapped[i + 1] = payload[i]!;
    }
    return swapped.toString('utf16le');
  }
  return buf.toString('utf8');
}

/**
 * Parses `.srt`, `.vtt`, `.ass`, or `.ssa` subtitle content into time-sorted,
 * 1-based indexed timeline cues.
 */
export function parseSubtitleContent(rawContent: string, filePath = 'sub.srt'): SubtitleCue[] {
  const ext = extname(filePath).toLowerCase();
  const content = rawContent.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

  const rawCues =
    ext === '.ass' || ext === '.ssa'
      ? parseAssContent(content)
      : parseSrtOrVttContent(content);

  rawCues.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
  return rawCues.map((cue, idx) => ({
    ...cue,
    index: idx + 1
  }));
}

function parseSrtOrVttContent(content: string): SubtitleCue[] {
  const blocks = content.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];
  const timePattern =
    /(\d{1,2}:)?\d{2}:\d{2}[,.]\d{3}\s*-->\s*(\d{1,2}:)?\d{2}:\d{2}[,.]\d{3}/;

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.length > 0);
    if (lines.length === 0) continue;

    const timingIdx = lines.findIndex((line) => timePattern.test(line));
    if (timingIdx === -1) continue;

    const timingLine = lines[timingIdx]!;
    const [startRaw, endRaw] = timingLine.split('-->').map((part) => part.trim().split(/\s+/)[0] ?? '');
    const startSec = parseTimestampSec(startRaw);
    const endSec = parseTimestampSec(endRaw);
    if (startSec === null || endSec === null || endSec <= startSec) {
      continue;
    }

    const textLines = lines
      .slice(timingIdx + 1)
      .map((line) => line.replace(/<[^>]+>/g, '').trim())
      .filter(Boolean);

    if (textLines.length === 0) continue;

    cues.push({
      index: cues.length + 1,
      startSec,
      endSec,
      text: textLines.join('\n')
    });
  }

  return cues;
}

function parseAssContent(content: string): SubtitleCue[] {
  const lines = content.split('\n');
  let formatColumns: string[] = [
    'Layer',
    'Start',
    'End',
    'Style',
    'Name',
    'MarginL',
    'MarginR',
    'MarginV',
    'Effect',
    'Text'
  ];
  let inEvents = false;
  const cues: SubtitleCue[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^\[.+\]$/.test(line)) {
      inEvents = line.toLowerCase() === '[events]';
      continue;
    }
    if (!inEvents && !line.startsWith('Dialogue:')) {
      continue;
    }
    if (line.startsWith('Format:')) {
      formatColumns = line
        .slice('Format:'.length)
        .split(',')
        .map((c) => c.trim());
      continue;
    }
    if (!line.startsWith('Dialogue:')) {
      continue;
    }

    const payload = line.slice('Dialogue:'.length).trim();
    const parts: string[] = [];
    let rest = payload;
    for (let i = 0; i < formatColumns.length - 1; i++) {
      const comma = rest.indexOf(',');
      if (comma === -1) break;
      parts.push(rest.slice(0, comma).trim());
      rest = rest.slice(comma + 1);
    }
    parts.push(rest.trim());

    const startIdx = formatColumns.findIndex((c) => c.toLowerCase() === 'start');
    const endIdx = formatColumns.findIndex((c) => c.toLowerCase() === 'end');
    const textIdx = formatColumns.findIndex((c) => c.toLowerCase() === 'text');
    if (startIdx === -1 || endIdx === -1 || textIdx === -1) continue;

    const startSec = parseTimestampSec(parts[startIdx] ?? '');
    const endSec = parseTimestampSec(parts[endIdx] ?? '');
    if (startSec === null || endSec === null || endSec <= startSec) continue;

    const cleanedText = (parts[textIdx] ?? '')
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\N|\\n/g, '\n')
      .replace(/\\h/g, ' ')
      .trim();

    if (!cleanedText) continue;

    cues.push({
      index: cues.length + 1,
      startSec,
      endSec,
      text: cleanedText
    });
  }

  return cues;
}

function parseTimestampSec(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  const match = cleaned.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (!match) return null;
  const hours = Number(match[1] ?? 0);
  const mins = Number(match[2]);
  const secs = Number(match[3]);
  if (!Number.isFinite(hours) || !Number.isFinite(mins) || !Number.isFinite(secs)) {
    return null;
  }
  return Math.round((hours * 3600 + mins * 60 + secs) * 1000) / 1000;
}

/**
 * Reads a subtitle file and rasterizes each cue into a transparent RGBA PNG for FFmpeg `overlay`
 * fallback when `libass` / `subtitles` filter is not compiled into FFmpeg.
 */
export async function rasterizeSubtitleCues(options: {
  subtitlePath: string;
  outputDir: string;
  fontSize?: number;
  fontColor?: string;
  platform?: NodeJS.Platform;
}): Promise<RenderedSubtitleCue[]> {
  let rawText: string;
  try {
    const rawBuf = await readFile(options.subtitlePath);
    rawText = decodeSubtitleBuffer(rawBuf);
  } catch (err) {
    throw createErrorInfo(
      'SUBTITLE_READ_FAILED',
      `无法读取字幕文件：${options.subtitlePath}`,
      '请确认字幕文件存在且编码为 UTF-8 或 UTF-16。',
      err instanceof Error ? err.message : String(err)
    );
  }

  const cues = parseSubtitleContent(rawText, options.subtitlePath);
  if (cues.length === 0) {
    throw createErrorInfo(
      'SUBTITLE_EMPTY_OR_INVALID',
      '未在字幕文件中解析到有效的时间轴对白条目',
      '请确认字幕文件为标准的 SRT / ASS / VTT 格式且包含有效起止时间。'
    );
  }

  await mkdir(options.outputDir, { recursive: true });
  const fontSize = Math.max(14, Math.min(96, Math.round(options.fontSize ?? 28)));
  const hexColor = normalizeHexColor(options.fontColor ?? '#FFFFFF');
  const fontFile = resolveSystemFontFile(options.platform ?? process.platform);

  const manifest = cues.map((cue, idx) => ({
    ...cue,
    pngPath: join(options.outputDir, `cue_${String(idx).padStart(4, '0')}.png`)
  }));

  const pythonScript = `
import json, math, sys
from PIL import Image, ImageDraw, ImageFont

cues_json, font_path, size_str, hex_color = sys.argv[1:5]
cues = json.loads(cues_json)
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
probe_draw = ImageDraw.Draw(probe)

for cue in cues:
    text = cue["text"]
    bbox = probe_draw.multiline_textbbox((0, 0), text, font=font, align="center", spacing=6)
    pad_x = 24
    pad_y = 14
    w = max(32, int(math.ceil(bbox[2] - bbox[0])) + pad_x * 2)
    h = max(24, int(math.ceil(bbox[3] - bbox[1])) + pad_y * 2)

    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    # Soft dark backdrop pill for readability + outline stroke
    draw.rounded_rectangle([(0, 0), (w - 1, h - 1)], radius=10, fill=(0, 0, 0, 128))
    tx = int(round(pad_x - bbox[0]))
    ty = int(round(pad_y - bbox[1]))
    draw.multiline_text(
        (tx, ty),
        text,
        font=font,
        fill=(r, g, b, 255),
        align="center",
        spacing=6,
        stroke_width=2,
        stroke_fill=(0, 0, 0, 220),
    )
    img.save(cue["pngPath"], "PNG")
`;

  try {
    await execFileAsync(
      'python3',
      ['-c', pythonScript, JSON.stringify(manifest), fontFile ?? '', String(fontSize), hexColor],
      { timeout: 15000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 }
    );
    return manifest;
  } catch (err) {
    throw createErrorInfo(
      'SUBTITLE_RASTERIZE_FAILED',
      '当前 FFmpeg 未内置 subtitles/libass 滤镜，且生成中文字幕图层失败',
      '请改用「软封装进容器」模式，或使用完整版静态 FFmpeg。',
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
