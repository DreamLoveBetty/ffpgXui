#!/usr/bin/env node
/**
 * Generates ffpgXui desktop application icons using the flat G2 "f" lettermark:
 * white rounded square (#FFFFFF) with crisp light border (#E5E7EB),
 * deep ink (#111827) vertical stem + top hook, and warm orange (#EA580C) horizontal bar.
 *
 * Outputs:
 * - build/icon.png (1024x1024 RGBA PNG)
 * - build/icon.icns (macOS Apple icon bundle)
 * - build/icon.ico (Windows multi-size icon: 16, 32, 48, 64, 128, 256)
 * - build/trayTemplate.png (18x18 monochrome template icon for macOS menu bar)
 * - build/trayTemplate@2x.png (36x36 monochrome template icon for Retina macOS menu bar)
 */
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { deflateSync } from 'node:zlib';

const execFileAsync = promisify(execFile);

const ROOT_DIR = resolve(import.meta.dirname, '..');
const BUILD_DIR = join(ROOT_DIR, 'build');

// CRC-32 lookup table for PNG chunk encoding
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePngRgba(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0 (None)
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0))
  ]);
}

function sdRoundedBox(px, py, cx, cy, halfW, halfH, radius) {
  const dx = Math.abs(px - cx) - (halfW - radius);
  const dy = Math.abs(py - cy) - (halfH - radius);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return outside + inside - radius;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  const t = lenSq > 0 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq)) : 0;
  return Math.hypot(wx - t * vx, wy - t * vy);
}

function sdTopLeftQuarterArc(px, py, cx, cy, radius) {
  if (px <= cx && py <= cy) {
    return Math.abs(Math.hypot(px - cx, py - cy) - radius);
  }
  const dStart = Math.hypot(px - (cx - radius), py - cy);
  const dEnd = Math.hypot(px - cx, py - (cy - radius));
  return Math.min(dStart, dEnd);
}

function smoothstepCoverage(signedDist, aaWidth) {
  const half = aaWidth * 0.5;
  const t = Math.max(0, Math.min(1, (half - signedDist) / aaWidth));
  return t * t * (3 - 2 * t);
}

function blendOver(dstR, dstG, dstB, dstA, srcR, srcG, srcB, srcA) {
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 1e-6) {
    return [0, 0, 0, 0];
  }
  const r = (srcR * srcA + dstR * dstA * (1 - srcA)) / outA;
  const g = (srcG * srcA + dstG * dstA * (1 - srcA)) / outA;
  const b = (srcB * srcA + dstB * dstA * (1 - srcA)) / outA;
  return [r, g, b, outA];
}

function renderMasterIconRgba(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = 512 / size;
  const aa = Math.max(0.75, 1.0 * scale);

  for (let y = 0; y < size; y++) {
    const vy = (y + 0.5) * scale;
    for (let x = 0; x < size; x++) {
      const vx = (x + 0.5) * scale;
      const idx = (y * size + x) * 4;

      // 1. White rounded card (29.5, 29.5, 453x453, rx=106.5) + #E5E7EB 3px centered border
      const dCard = sdRoundedBox(vx, vy, 256, 256, 226.5, 226.5, 106.5);
      const outerAlpha = smoothstepCoverage(dCard - 1.5, aa);
      if (outerAlpha <= 0) {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
        continue;
      }

      const fillAlpha = smoothstepCoverage(dCard, aa);
      let [r, g, b, a] = [255, 255, 255, fillAlpha];

      const borderAlpha = smoothstepCoverage(Math.abs(dCard) - 1.5, aa);
      if (borderAlpha > 0) {
        [r, g, b, a] = blendOver(r, g, b, a, 229, 231, 235, borderAlpha);
      }

      // 2. Deep ink (#111827) vertical stem + top hook (strokeWidth=64 -> radius=32)
      const dStem = sdSegment(vx, vy, 240, 376, 240, 196);
      const dArc = sdTopLeftQuarterArc(vx, vy, 300, 196, 60);
      const dTail = sdSegment(vx, vy, 300, 136, 324, 136);
      const dHook = Math.min(dStem, dArc, dTail) - 32;
      const hookAlpha = smoothstepCoverage(dHook, aa);
      if (hookAlpha > 0) {
        [r, g, b, a] = blendOver(r, g, b, a, 17, 24, 39, hookAlpha);
      }

      // 3. Warm orange (#EA580C) horizontal bar layered on top of stem
      const dBar = sdSegment(vx, vy, 176, 254, 328, 254) - 32;
      const barAlpha = smoothstepCoverage(dBar, aa);
      if (barAlpha > 0) {
        [r, g, b, a] = blendOver(r, g, b, a, 234, 88, 12, barAlpha);
      }

      rgba[idx] = Math.round(Math.max(0, Math.min(255, r)));
      rgba[idx + 1] = Math.round(Math.max(0, Math.min(255, g)));
      rgba[idx + 2] = Math.round(Math.max(0, Math.min(255, b)));
      rgba[idx + 3] = Math.round(Math.max(0, Math.min(255, a * 255)));
    }
  }

  return rgba;
}

function downsampleRgba(srcRgba, srcSize, dstSize) {
  const dst = Buffer.alloc(dstSize * dstSize * 4);
  const scale = srcSize / dstSize;

  for (let dy = 0; dy < dstSize; dy++) {
    const sy0 = Math.floor(dy * scale);
    const sy1 = Math.max(sy0 + 1, Math.min(srcSize, Math.ceil((dy + 1) * scale)));

    for (let dx = 0; dx < dstSize; dx++) {
      const sx0 = Math.floor(dx * scale);
      const sx1 = Math.max(sx0 + 1, Math.min(srcSize, Math.ceil((dx + 1) * scale)));

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let count = 0;

      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const sIdx = (sy * srcSize + sx) * 4;
          const a = srcRgba[sIdx + 3];
          sumR += srcRgba[sIdx] * a;
          sumG += srcRgba[sIdx + 1] * a;
          sumB += srcRgba[sIdx + 2] * a;
          sumA += a;
          count++;
        }
      }

      const dIdx = (dy * dstSize + dx) * 4;
      if (sumA > 0) {
        dst[dIdx] = Math.round(sumR / sumA);
        dst[dIdx + 1] = Math.round(sumG / sumA);
        dst[dIdx + 2] = Math.round(sumB / sumA);
        dst[dIdx + 3] = Math.round(sumA / count);
      }
    }
  }

  return dst;
}

function encodeIco(pngEntries) {
  const count = pngEntries.length;
  const headerSize = 6;
  const dirEntrySize = 16;
  const dirTotal = headerSize + count * dirEntrySize;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: 1 = ICO
  header.writeUInt16LE(count, 4);

  const dirBuffers = [];
  const dataBuffers = [];
  let offset = dirTotal;

  for (const { size, png } of pngEntries) {
    const entry = Buffer.alloc(dirEntrySize);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0; // palette count
    entry[3] = 0; // reserved
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirBuffers.push(entry);
    dataBuffers.push(png);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirBuffers, ...dataBuffers]);
}

function encodeIcnsFallback(entries) {
  const chunks = [];
  let totalLen = 8;
  for (const { type, png } of entries) {
    const chunk = Buffer.alloc(8 + png.length);
    chunk.write(type, 0, 'ascii');
    chunk.writeUInt32BE(8 + png.length, 4);
    png.copy(chunk, 8);
    chunks.push(chunk);
    totalLen += chunk.length;
  }
  const header = Buffer.alloc(8);
  header.write('icns', 0, 'ascii');
  header.writeUInt32BE(totalLen, 4);
  return Buffer.concat([header, ...chunks]);
}

async function buildIcns(masterPngPath, masterRgba, masterSize) {
  const icnsOut = join(BUILD_DIR, 'icon.icns');
  if (process.platform === 'darwin') {
    const tempDir = await mkdtemp(join(tmpdir(), 'ffpgxui-iconset-'));
    const iconsetDir = join(tempDir, 'icon.iconset');
    await mkdir(iconsetDir, { recursive: true });
    try {
      const specs = [
        [16, 'icon_16x16.png'],
        [32, 'icon_16x16@2x.png'],
        [32, 'icon_32x32.png'],
        [64, 'icon_32x32@2x.png'],
        [128, 'icon_128x128.png'],
        [256, 'icon_128x128@2x.png'],
        [256, 'icon_256x256.png'],
        [512, 'icon_256x256@2x.png'],
        [512, 'icon_512x512.png'],
        [1024, 'icon_512x512@2x.png']
      ];
      for (const [px, filename] of specs) {
        const dest = join(iconsetDir, filename);
        if (px === masterSize) {
          await writeFile(dest, await readFile(masterPngPath));
        } else {
          await execFileAsync('sips', ['-z', String(px), String(px), masterPngPath, '--out', dest]);
        }
      }
      await execFileAsync('iconutil', ['-c', 'icns', iconsetDir, '-o', icnsOut]);
      return icnsOut;
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  }

  const icnsSpecs = [
    ['icp4', 16],
    ['icp5', 32],
    ['icp6', 64],
    ['ic07', 128],
    ['ic08', 256],
    ['ic09', 512],
    ['ic10', 1024],
    ['ic11', 32],
    ['ic12', 64],
    ['ic13', 256],
    ['ic14', 512]
  ];
  const icnsEntries = icnsSpecs.map(([type, px]) => {
    const rgba = px === masterSize ? masterRgba : downsampleRgba(masterRgba, masterSize, px);
    return { type, png: encodePngRgba(px, px, rgba) };
  });
  await writeFile(icnsOut, encodeIcnsFallback(icnsEntries));
  return icnsOut;
}

function renderTrayTemplateRgba(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const inset = size * 0.05;
  const span = size * 0.9;
  const aa = (1.0 / span) * 24;

  for (let y = 0; y < size; y++) {
    const vy = (((y + 0.5) - inset) / span) * 24;
    for (let x = 0; x < size; x++) {
      const vx = (((x + 0.5) - inset) / span) * 24;
      const idx = (y * size + x) * 4;

      const dStem = sdSegment(vx, vy, 11, 20, 11, 8.8);
      const dArc = sdTopLeftQuarterArc(vx, vy, 14.8, 8.8, 3.8);
      const dTail = sdSegment(vx, vy, 14.8, 5, 16.5, 5);
      const dBar = sdSegment(vx, vy, 7.5, 12.5, 16.2, 12.5);
      const dAll = Math.min(dStem, dArc, dTail, dBar) - 1.5;

      const alpha = smoothstepCoverage(dAll, aa);
      rgba[idx] = 0;
      rgba[idx + 1] = 0;
      rgba[idx + 2] = 0;
      rgba[idx + 3] = Math.round(alpha * 255);
    }
  }

  return rgba;
}

async function main() {
  await mkdir(BUILD_DIR, { recursive: true });
  const masterSize = 1024;
  const masterRgba = renderMasterIconRgba(masterSize);
  const masterPng = encodePngRgba(masterSize, masterSize, masterRgba);
  const masterPngPath = join(BUILD_DIR, 'icon.png');
  await writeFile(masterPngPath, masterPng);

  const icoSizes = [16, 32, 48, 64, 128, 256];
  const icoEntries = icoSizes.map((size) => {
    const rgba = downsampleRgba(masterRgba, masterSize, size);
    return { size, png: encodePngRgba(size, size, rgba) };
  });
  const icoPath = join(BUILD_DIR, 'icon.ico');
  await writeFile(icoPath, encodeIco(icoEntries));

  const icnsPath = await buildIcns(masterPngPath, masterRgba, masterSize);

  const tray1xPath = join(BUILD_DIR, 'trayTemplate.png');
  const tray2xPath = join(BUILD_DIR, 'trayTemplate@2x.png');
  await writeFile(tray1xPath, encodePngRgba(18, 18, renderTrayTemplateRgba(18)));
  await writeFile(tray2xPath, encodePngRgba(36, 36, renderTrayTemplateRgba(36)));

  console.log(
    JSON.stringify(
      {
        ok: true,
        png: masterPngPath,
        icns: icnsPath,
        ico: icoPath,
        trayTemplate: tray1xPath,
        trayTemplate2x: tray2xPath,
        icoSizes
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error('[generate-icons] Failed:', err);
  process.exit(1);
});
