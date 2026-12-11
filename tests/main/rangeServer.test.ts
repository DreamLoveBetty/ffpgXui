import { request as httpRequest } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { afterEach, describe, expect, it } from 'vitest';
import { getMimeType, parseRangeHeader, RangeMediaServer } from '@main/media/rangeServer';

const FIXTURES_DIR = '/tmp/ffpgxui-fixtures';

describe('RangeMediaServer (including E-001 Range latency)', () => {
  const servers: RangeMediaServer[] = [];

  async function createStartedServer(): Promise<RangeMediaServer> {
    const server = new RangeMediaServer();
    await server.start();
    servers.push(server);
    return server;
  }

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.stop()));
  });

  it('parses RFC 7233 single byte ranges accurately and rejects invalid ranges', () => {
    expect(parseRangeHeader(undefined, 1000)).toBe('none');
    expect(parseRangeHeader('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 });
    expect(parseRangeHeader('bytes=500-', 1000)).toEqual({ start: 500, end: 999 });
    expect(parseRangeHeader('bytes=900-99999', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRangeHeader('bytes=-200', 1000)).toEqual({ start: 800, end: 999 });
    expect(parseRangeHeader('bytes=1000-1200', 1000)).toBe('unsatisfiable');
    expect(parseRangeHeader('bytes=200-100', 1000)).toBe('unsatisfiable');
    expect(parseRangeHeader('bytes=0-10,20-30', 1000)).toBe('unsatisfiable');
    expect(parseRangeHeader('items=0-5', 1000)).toBe('unsatisfiable');
  });

  it('maps media MIME types correctly', () => {
    expect(getMimeType('clip.mp4')).toBe('video/mp4');
    expect(getMimeType('clip.mkv')).toBe('video/x-matroska');
    expect(getMimeType('clip.mov')).toBe('video/quicktime');
    expect(getMimeType('bgm.mp3')).toBe('audio/mpeg');
    expect(getMimeType('frame.jpg')).toBe('image/jpeg');
  });

  it('binds 127.0.0.1, enforces session token, and blocks path traversal / unregistered files', async () => {
    const server = await createStartedServer();
    const { url, token } = server.getStreamUrl(`${FIXTURES_DIR}/sample_1080p.mp4`);
    const parsed = new URL(url);

    expect(parsed.hostname).toBe('127.0.0.1');
    expect(Number(parsed.port)).toBeGreaterThan(0);

    // 1. Missing token -> 401
    const noTokenRes = await fetch(`${parsed.origin}${parsed.pathname}`);
    expect(noTokenRes.status).toBe(401);

    // 2. Wrong token -> 401
    const badTokenRes = await fetch(`${parsed.origin}${parsed.pathname}?token=wrong-token`);
    expect(badTokenRes.status).toBe(401);

    // 3. Header token works
    const headerRes = await fetch(`${parsed.origin}${parsed.pathname}`, {
      method: 'HEAD',
      headers: { 'X-FFPGX-Token': token }
    });
    expect(headerRes.status).toBe(200);
    expect(headerRes.headers.get('accept-ranges')).toBe('bytes');
    expect(headerRes.headers.get('content-type')).toBe('video/mp4');

    // 4. Path traversal rejected (raw wire '..' / '%2e%2e' -> 400, URL-normalized -> 403)
    const rawStatus = await new Promise<number>((resolveStatus, rejectStatus) => {
      const req = httpRequest(
        {
          hostname: '127.0.0.1',
          port: Number(parsed.port),
          path: `/stream/%2e%2e/%2e%2e/etc/passwd?token=${token}`,
          method: 'GET'
        },
        (res) => {
          res.resume();
          resolveStatus(res.statusCode ?? 0);
        }
      );
      req.on('error', rejectStatus);
      req.end();
    });
    expect(rawStatus).toBe(400);

    const normalizedTraversalRes = await fetch(
      `${parsed.origin}/stream/../../etc/passwd?token=${token}`
    );
    expect(normalizedTraversalRes.status).toBe(403);

    // 5. Unregistered valid hex ID -> 403
    const unregisteredRes = await fetch(
      `${parsed.origin}/stream/abcdef0123456789abcdef01?token=${token}`
    );
    expect(unregisteredRes.status).toBe(403);
  });

  it('serves exact 206 Partial Content slices and satisfies 416 boundaries', async () => {
    const server = await createStartedServer();
    const filePath = `${FIXTURES_DIR}/sample_1080p.mp4`;
    const { url } = server.getStreamUrl(filePath);
    const fullBytes = await readFile(filePath);

    // First 2048 bytes
    const res1 = await fetch(url, { headers: { Range: 'bytes=0-2047' } });
    expect(res1.status).toBe(206);
    expect(res1.headers.get('content-range')).toBe(`bytes 0-2047/${fullBytes.length}`);
    expect(res1.headers.get('content-length')).toBe('2048');
    const slice1 = Buffer.from(await res1.arrayBuffer());
    expect(slice1.equals(fullBytes.subarray(0, 2048))).toBe(true);

    // Mid-file slice
    const midStart = Math.floor(fullBytes.length / 2);
    const midEnd = midStart + 4095;
    const res2 = await fetch(url, { headers: { Range: `bytes=${midStart}-${midEnd}` } });
    expect(res2.status).toBe(206);
    const slice2 = Buffer.from(await res2.arrayBuffer());
    expect(slice2.equals(fullBytes.subarray(midStart, midEnd + 1))).toBe(true);

    // Suffix slice
    const res3 = await fetch(url, { headers: { Range: 'bytes=-512' } });
    expect(res3.status).toBe(206);
    const slice3 = Buffer.from(await res3.arrayBuffer());
    expect(slice3.equals(fullBytes.subarray(fullBytes.length - 512))).toBe(true);

    // Out-of-range -> 416
    const res416 = await fetch(url, {
      headers: { Range: `bytes=${fullBytes.length + 100}-` }
    });
    expect(res416.status).toBe(416);
    expect(res416.headers.get('content-range')).toBe(`bytes */${fullBytes.length}`);
  });

  it('E-001 benchmark: serves 1080p & 4K MP4 Range seek slices in < 300ms', async () => {
    const server = await createStartedServer();
    const targets = [`${FIXTURES_DIR}/sample_1080p.mp4`, `${FIXTURES_DIR}/sample_4k.mp4`];

    for (const filePath of targets) {
      const { url } = server.getStreamUrl(filePath);
      const { size } = await stat(filePath);
      const chunkBytes = 256 * 1024;
      const seekOffsets = [0, 0.15, 0.35, 0.5, 0.72, 0.9].map((ratio) =>
        Math.min(size - 1, Math.floor(size * ratio))
      );

      const durationsMs: number[] = [];
      for (const start of seekOffsets) {
        const end = Math.min(size - 1, start + chunkBytes - 1);
        const t0 = performance.now();
        const res = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } });
        expect(res.status).toBe(206);
        const buf = await res.arrayBuffer();
        const elapsed = performance.now() - t0;
        expect(buf.byteLength).toBe(end - start + 1);
        expect(elapsed).toBeLessThan(300);
        durationsMs.push(elapsed);
      }

      const maxMs = Math.max(...durationsMs);
      const avgMs = durationsMs.reduce((a, b) => a + b, 0) / durationsMs.length;
      console.info(
        `[E-001 Range] ${filePath}: avg=${avgMs.toFixed(2)}ms max=${maxMs.toFixed(2)}ms`
      );
      expect(maxMs).toBeLessThan(300);
    }
  });
});
