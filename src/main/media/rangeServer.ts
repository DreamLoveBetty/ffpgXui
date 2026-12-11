import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, realpathSync, statSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, resolve } from 'node:path';

const MIME_MAP: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
  '.flv': 'video/x-flv',
  '.ts': 'video/mp2t',
  '.mts': 'video/mp2t',
  '.m2ts': 'video/mp2t',
  '.wmv': 'video/x-ms-wmv',
  '.mpg': 'video/mpeg',
  '.mpeg': 'video/mpeg',
  '.3gp': 'video/3gpp',
  '.mp3': 'audio/mpeg',
  '.aac': 'audio/aac',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wma': 'audio/x-ms-wma',
  '.aiff': 'audio/aiff',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif'
};

export function getMimeType(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  return MIME_MAP[ext] ?? 'application/octet-stream';
}

export interface ParsedByteRange {
  start: number;
  end: number;
}

/**
 * Parses an HTTP `Range: bytes=...` header against a known total file size.
 * Returns `'unsatisfiable'` on invalid or out-of-bounds ranges.
 */
export function parseRangeHeader(
  rangeHeader: string | undefined,
  fileSize: number
): ParsedByteRange | 'none' | 'unsatisfiable' {
  if (!rangeHeader) {
    return 'none';
  }
  const trimmed = rangeHeader.trim();
  if (!trimmed.toLowerCase().startsWith('bytes=')) {
    return 'unsatisfiable';
  }

  const spec = trimmed.slice(6).trim();
  // Reject multi-range requests or empty range specs
  if (!spec || spec.includes(',')) {
    return 'unsatisfiable';
  }

  const dashIndex = spec.indexOf('-');
  if (dashIndex === -1) {
    return 'unsatisfiable';
  }

  const startStr = spec.slice(0, dashIndex).trim();
  const endStr = spec.slice(dashIndex + 1).trim();

  if (fileSize <= 0) {
    return 'unsatisfiable';
  }

  if (startStr === '') {
    // Suffix byte-range: bytes=-N
    if (!/^\d+$/.test(endStr)) {
      return 'unsatisfiable';
    }
    const suffixLen = Number(endStr);
    if (!Number.isSafeInteger(suffixLen) || suffixLen <= 0) {
      return 'unsatisfiable';
    }
    const start = Math.max(0, fileSize - suffixLen);
    return { start, end: fileSize - 1 };
  }

  if (!/^\d+$/.test(startStr)) {
    return 'unsatisfiable';
  }
  const start = Number(startStr);
  if (!Number.isSafeInteger(start) || start < 0 || start >= fileSize) {
    return 'unsatisfiable';
  }

  if (endStr === '') {
    return { start, end: fileSize - 1 };
  }

  if (!/^\d+$/.test(endStr)) {
    return 'unsatisfiable';
  }
  const requestedEnd = Number(endStr);
  if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) {
    return 'unsatisfiable';
  }

  return {
    start,
    end: Math.min(requestedEnd, fileSize - 1)
  };
}

/**
 * Local loopback-only HTTP Range media server bound to `127.0.0.1` on an ephemeral port.
 * Enforces a per-session secret token and strict allowlisted file IDs to prevent arbitrary file reads
 * and path traversal.
 */
export class RangeMediaServer {
  private server: Server | null = null;
  private port: number | null = null;
  private readonly sessionToken: string;
  private readonly allowedFiles = new Map<string, string>();
  private startPromise: Promise<{ port: number; token: string }> | null = null;

  constructor(sessionToken?: string) {
    this.sessionToken = sessionToken ?? randomBytes(24).toString('hex');
  }

  getToken(): string {
    return this.sessionToken;
  }

  getPort(): number | null {
    return this.port;
  }

  isRunning(): boolean {
    return this.server !== null && this.port !== null;
  }

  async start(): Promise<{ port: number; token: string }> {
    if (this.server && this.port !== null) {
      return { port: this.port, token: this.sessionToken };
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = new Promise<{ port: number; token: string }>((resolveStart, rejectStart) => {
      const server = createServer((req, res) => {
        void this.handleRequest(req, res);
      });

      server.once('error', (err) => {
        this.startPromise = null;
        rejectStart(err);
      });

      server.listen(0, '127.0.0.1', () => {
        const address = server.address() as AddressInfo | null;
        if (!address || typeof address.port !== 'number') {
          this.startPromise = null;
          rejectStart(new Error('Failed to obtain ephemeral port for RangeMediaServer'));
          return;
        }
        this.server = server;
        this.port = address.port;
        this.startPromise = null;
        resolveStart({ port: address.port, token: this.sessionToken });
      });
    });

    return this.startPromise;
  }

  async stop(): Promise<void> {
    this.startPromise = null;
    const srv = this.server;
    this.server = null;
    this.port = null;
    this.allowedFiles.clear();

    if (!srv) {
      return;
    }

    await new Promise<void>((resolveStop) => {
      srv.close(() => resolveStop());
      if (typeof srv.closeAllConnections === 'function') {
        srv.closeAllConnections();
      }
    });
  }

  /**
   * Registers an existing local file on the allowlist and returns its tokenized stream URL.
   */
  getStreamUrl(filePath: string): { url: string; token: string; fileId: string } {
    if (!this.isRunning() || this.port === null) {
      throw new Error('RangeMediaServer has not been started');
    }

    const resolved = resolve(filePath);
    const realPath = realpathSync(resolved);
    const info = statSync(realPath);
    if (!info.isFile()) {
      throw new Error(`Target is not a regular file: ${resolved}`);
    }

    const fileId = createHash('sha256').update(realPath).digest('hex').slice(0, 24);
    this.allowedFiles.set(fileId, realPath);

    return {
      url: `http://127.0.0.1:${this.port}/stream/${fileId}?token=${this.sessionToken}`,
      token: this.sessionToken,
      fileId
    };
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    this.setCorsHeaders(res);

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    const rawUrl = req.url ?? '/';
    // Explicit path traversal & control-char rejection on raw request target
    if (
      rawUrl.includes('..') ||
      rawUrl.includes('\\') ||
      rawUrl.includes('\0') ||
      /%2e%2e/i.test(rawUrl) ||
      /%5c/i.test(rawUrl)
    ) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Invalid path');
      return;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Malformed URL');
      return;
    }

    const headerToken = req.headers['x-ffpgx-token'];
    const providedToken =
      parsedUrl.searchParams.get('token') ??
      (typeof headerToken === 'string' ? headerToken : undefined);

    if (!this.isValidToken(providedToken)) {
      res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Unauthorized');
      return;
    }

    // Only allow `/stream/<hexFileId>`
    const match = parsedUrl.pathname.match(/^\/stream\/([a-f0-9]{16,64})$/i);
    if (!match?.[1]) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    const fileId = match[1];
    const targetPath = this.allowedFiles.get(fileId);
    if (!targetPath) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden: unregistered media target');
      return;
    }

    let fileStat;
    try {
      fileStat = await stat(targetPath);
      if (!fileStat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const fileSize = fileStat.size;
    const mimeType = getMimeType(targetPath);
    const rangeResult = parseRangeHeader(req.headers.range, fileSize);

    if (rangeResult === 'unsatisfiable') {
      res.writeHead(416, {
        'Content-Range': `bytes */${fileSize}`,
        'Accept-Ranges': 'bytes'
      });
      res.end();
      return;
    }

    if (rangeResult === 'none') {
      res.writeHead(200, {
        'Content-Type': mimeType,
        'Content-Length': fileSize,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store'
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      this.pipeFileSlice(targetPath, 0, Math.max(0, fileSize - 1), fileSize === 0, req, res);
      return;
    }

    const { start, end } = rangeResult;
    const contentLength = end - start + 1;
    res.writeHead(206, {
      'Content-Type': mimeType,
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Content-Length': contentLength,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store'
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    this.pipeFileSlice(targetPath, start, end, false, req, res);
  }

  private pipeFileSlice(
    filePath: string,
    start: number,
    end: number,
    isEmpty: boolean,
    req: IncomingMessage,
    res: ServerResponse
  ): void {
    if (isEmpty) {
      res.end();
      return;
    }

    const stream = createReadStream(filePath, {
      start,
      end,
      highWaterMark: 256 * 1024
    });

    const cleanup = (): void => {
      if (!stream.destroyed) {
        stream.destroy();
      }
    };

    req.once('aborted', cleanup);
    res.once('close', cleanup);
    stream.once('error', () => {
      cleanup();
      if (!res.headersSent) {
        res.writeHead(500);
      }
      if (!res.writableEnded) {
        res.end();
      }
    });

    stream.pipe(res);
  }

  private setCorsHeaders(res: ServerResponse): void {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Range, X-FFPGX-Token, Content-Type');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Range, Content-Length, Accept-Ranges, Content-Type'
    );
  }

  private isValidToken(candidate: string | undefined): boolean {
    if (!candidate) {
      return false;
    }
    const expectedBuf = Buffer.from(this.sessionToken, 'utf8');
    const actualBuf = Buffer.from(candidate, 'utf8');
    if (expectedBuf.length !== actualBuf.length) {
      return false;
    }
    return timingSafeEqual(expectedBuf, actualBuf);
  }
}
