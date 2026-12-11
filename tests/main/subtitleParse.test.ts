import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  decodeSubtitleBuffer,
  parseSubtitleContent
} from '@main/ffmpeg/subtitleBurnInFallback';
import type { IpcContext, IpcRouter } from '@main/ipc';
import { createMediaIpcRegistrar } from '@main/ipc/mediaIpc';
import { MediaRuntime } from '@main/media/mediaRuntime';
import { IpcChannels, type IpcChannelName, type IpcResult } from '@shared/ipc';
import { SubtitleParseResponseSchema } from '@shared/schemas';
import type { SubtitleParseResponse } from '@shared/types';

describe('Subtitle Parsing, Encoding Compatibility & media:parseSubtitle IPC', () => {
  const tempDirs: string[] = [];
  const runtimes: MediaRuntime[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ffpgx-sub-'));
    tempDirs.push(dir);
    return dir;
  }

  async function createHarness() {
    const userDataDir = await makeTempDir();
    const runtime = new MediaRuntime({
      userDataDir,
      isPackaged: false,
      resourcesPath: process.cwd(),
      appRootPath: process.cwd()
    });
    runtimes.push(runtime);

    const handlers = new Map<IpcChannelName, (event: unknown, ...args: unknown[]) => unknown>();
    const router: IpcRouter = {
      handle(ch, handler) {
        handlers.set(ch, handler as (event: unknown, ...args: unknown[]) => unknown);
      }
    };
    const ctx: IpcContext = {
      getMainWindow: () => null,
      registerCleanup: () => () => undefined,
      emitToRenderer: () => undefined
    };

    await createMediaIpcRegistrar({ getRuntime: async () => runtime })(router, ctx);

    async function parseViaIpc(filePath: unknown): Promise<IpcResult<SubtitleParseResponse>> {
      return (await handlers.get(IpcChannels.MEDIA_PARSE_SUBTITLE)!({}, filePath)) as IpcResult<SubtitleParseResponse>;
    }

    return { userDataDir, parseViaIpc };
  }

  afterEach(async () => {
    await Promise.all(runtimes.splice(0).map((r) => r.shutdown()));
    await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });

  it('decodes UTF-8 BOM, UTF-16LE BOM, and UTF-16BE BOM subtitle buffers accurately', () => {
    const sample = '1\n00:00:00,500 --> 00:00:02,000\n中文字幕测试\n';

    const utf8Bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(sample, 'utf8')]);
    expect(decodeSubtitleBuffer(utf8Bom)).toBe(sample);

    const utf16Le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(sample, 'utf16le')]);
    expect(decodeSubtitleBuffer(utf16Le)).toBe(sample);

    const leBody = Buffer.from(sample, 'utf16le');
    const beBody = Buffer.allocUnsafe(leBody.length);
    for (let i = 0; i < leBody.length; i += 2) {
      beBody[i] = leBody[i + 1]!;
      beBody[i + 1] = leBody[i]!;
    }
    const utf16Be = Buffer.concat([Buffer.from([0xfe, 0xff]), beBody]);
    expect(decodeSubtitleBuffer(utf16Be)).toBe(sample);
  });

  it('parses standard SRT/VTT and sorts out-of-order ASS events ascending with 1-based indexes', async () => {
    const { userDataDir, parseViaIpc } = await createHarness();

    // 1. Standard SRT
    const srtRes = await parseViaIpc('/tmp/ffpgxui-fixtures/sample_sub.srt');
    expect(srtRes.ok).toBe(true);
    if (srtRes.ok) {
      expect(() => SubtitleParseResponseSchema.parse(srtRes.data)).not.toThrow();
      expect(srtRes.data.format).toBe('srt');
      expect(srtRes.data.totalCount).toBe(3);
      expect(srtRes.data.firstCueStartSec).toBe(0.2);
      expect(srtRes.data.lastCueEndSec).toBe(3.8);
      expect(srtRes.data.cues[0]?.index).toBe(1);
    }

    // 2. WebVTT via UTF-8 BOM
    const vttPath = join(userDataDir, 'sample.vtt');
    const vttContent =
      'WEBVTT\n\n00:00:01.000 --> 00:00:02.500 align:center\n<b>Hello</b> 世界\n';
    await writeFile(
      vttPath,
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(vttContent, 'utf8')])
    );
    const vttRes = await parseViaIpc(vttPath);
    expect(vttRes.ok).toBe(true);
    if (vttRes.ok) {
      expect(vttRes.data.format).toBe('vtt');
      expect(vttRes.data.cues[0]?.text).toBe('Hello 世界');
    }

    // 3. Out-of-order ASS saved as UTF-16LE BOM
    const assPath = join(userDataDir, 'unsorted.ass');
    const assContent = [
      '[Script Info]',
      'Title: Test',
      '',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: 0,0:00:05.00,0:00:07.00,Default,,0,0,0,,第三句',
      'Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\pos(100,100)}第一句\\N换行',
      'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,同起点更短'
    ].join('\n');
    await writeFile(
      assPath,
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(assContent, 'utf16le')])
    );

    const assRes = await parseViaIpc(assPath);
    expect(assRes.ok).toBe(true);
    if (assRes.ok) {
      expect(assRes.data.format).toBe('ass');
      expect(assRes.data.totalCount).toBe(3);
      expect(assRes.data.cues.map((c) => c.index)).toEqual([1, 2, 3]);
      expect(assRes.data.cues.map((c) => c.text)).toEqual([
        '同起点更短',
        '第一句\n换行',
        '第三句'
      ]);
      expect(assRes.data.firstCueStartSec).toBe(1);
      expect(assRes.data.lastCueEndSec).toBe(7);
    }

    // Direct pure parseSubtitleContent also sorts ascending
    const pureCues = parseSubtitleContent(assContent, 'direct.ass');
    expect(pureCues.map((c) => c.startSec)).toEqual([1, 1, 5]);
    expect(pureCues.map((c) => c.index)).toEqual([1, 2, 3]);
  });

  it('rejects invalid arguments, missing files, directories, empty subtitles, and >5MB files', async () => {
    const { userDataDir, parseViaIpc } = await createHarness();

    const emptyArg = await parseViaIpc('   ');
    expect(emptyArg.ok).toBe(false);
    if (!emptyArg.ok) expect(emptyArg.error.code).toBe('INVALID_ARGUMENT');

    const missing = await parseViaIpc(join(userDataDir, 'missing.srt'));
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe('FILE_NOT_FOUND');

    const dirRes = await parseViaIpc(userDataDir);
    expect(dirRes.ok).toBe(false);
    if (!dirRes.ok) expect(dirRes.error.code).toBe('INVALID_FILE_TARGET');

    const invalidSrt = join(userDataDir, 'empty.srt');
    await writeFile(invalidSrt, 'not a valid subtitle file', 'utf8');
    const invalidRes = await parseViaIpc(invalidSrt);
    expect(invalidRes.ok).toBe(false);
    if (!invalidRes.ok) expect(invalidRes.error.code).toBe('SUBTITLE_EMPTY_OR_INVALID');

    const oversizedPath = join(userDataDir, 'huge.srt');
    await writeFile(oversizedPath, Buffer.alloc(5 * 1024 * 1024 + 64, 0x41));
    const oversizedRes = await parseViaIpc(oversizedPath);
    expect(oversizedRes.ok).toBe(false);
    if (!oversizedRes.ok) {
      expect(oversizedRes.error.code).toBe('SUBTITLE_FILE_TOO_LARGE');
      expect(oversizedRes.error.message).toContain('5 MB');
    }
  });
});
