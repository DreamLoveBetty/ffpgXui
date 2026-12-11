import { execFile } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import type { HwAccelCapabilities, HwEncoderKind } from '../../shared/types';

const execFileAsync = promisify(execFile);

interface PlatformCandidateRule {
  kind: Exclude<HwEncoderKind, 'software'>;
  h264: string;
  hevc: string;
  label: string;
}

const PLATFORM_RULES: Record<string, PlatformCandidateRule[]> = {
  darwin: [
    {
      kind: 'videotoolbox',
      h264: 'h264_videotoolbox',
      hevc: 'hevc_videotoolbox',
      label: 'VideoToolbox 硬件加速'
    }
  ],
  win32: [
    {
      kind: 'nvenc',
      h264: 'h264_nvenc',
      hevc: 'hevc_nvenc',
      label: 'NVIDIA NVENC 硬件加速'
    },
    {
      kind: 'qsv',
      h264: 'h264_qsv',
      hevc: 'hevc_qsv',
      label: 'Intel QSV 硬件加速'
    },
    {
      kind: 'amf',
      h264: 'h264_amf',
      hevc: 'hevc_amf',
      label: 'AMD AMF 硬件加速'
    }
  ],
  linux: [
    {
      kind: 'nvenc',
      h264: 'h264_nvenc',
      hevc: 'hevc_nvenc',
      label: 'NVIDIA NVENC 硬件加速'
    },
    {
      kind: 'qsv',
      h264: 'h264_qsv',
      hevc: 'hevc_qsv',
      label: 'Intel QSV 硬件加速'
    }
  ]
};

export interface HwAccelDetectorOptions {
  platform?: NodeJS.Platform;
  arch?: string;
  probeTimeoutMs?: number;
}

/**
 * Rapidly detects usable hardware video encoders (< 500ms target) and caches results.
 */
export class HwAccelDetector {
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly probeTimeoutMs: number;
  private cachedFfmpegPath: string | null = null;
  private cachedResult: HwAccelCapabilities | null = null;

  constructor(options: HwAccelDetectorOptions = {}) {
    this.platform = options.platform ?? process.platform;
    this.arch = options.arch ?? process.arch;
    this.probeTimeoutMs = options.probeTimeoutMs ?? 1200;
  }

  invalidateCache(): void {
    this.cachedFfmpegPath = null;
    this.cachedResult = null;
  }

  async detect(
    ffmpegPath: string | null,
    forceRefresh = false
  ): Promise<HwAccelCapabilities> {
    if (
      !forceRefresh &&
      this.cachedResult &&
      this.cachedFfmpegPath === ffmpegPath
    ) {
      return { ...this.cachedResult };
    }

    const startedAt = performance.now();
    const checkedAt = new Date().toISOString();

    if (!ffmpegPath) {
      const missingResult: HwAccelCapabilities = {
        checkedAt,
        probeDurationMs: Math.round(performance.now() - startedAt),
        platform: this.platform,
        arch: this.arch,
        availableEncoders: [],
        preferredH264Encoder: 'libx264',
        preferredHevcEncoder: 'libx265',
        hardwareAvailable: false,
        activeBackend: 'software',
        summaryLabel: '未就绪（缺少 FFmpeg）',
        notes: '未找到可用的 FFmpeg 可执行文件'
      };
      return missingResult;
    }

    const rules = PLATFORM_RULES[this.platform] ?? [];
    const verifiedHw = new Set<string>();
    let compiledEncoders: Set<string>;

    if (rules.length === 1) {
      // Single-backend platform (e.g. macOS VideoToolbox): run encoder listing and
      // combined 1-frame HW probe in parallel to avoid two serial ffmpeg spawns.
      const primaryRule = rules[0]!;
      const [encoders, batchOk] = await Promise.all([
        this.listVideoEncoders(ffmpegPath),
        this.probeEncodersBatch(ffmpegPath, [primaryRule.h264, primaryRule.hevc])
      ]);
      compiledEncoders = encoders;

      if (batchOk) {
        verifiedHw.add(primaryRule.h264);
        verifiedHw.add(primaryRule.hevc);
      } else {
        const listedCandidates = [primaryRule.h264, primaryRule.hevc].filter((enc) =>
          compiledEncoders.has(enc)
        );
        const individual = await Promise.all(
          listedCandidates.map(async (encoder) => ({
            encoder,
            ok: await this.probeEncodersBatch(ffmpegPath, [encoder])
          }))
        );
        for (const entry of individual) {
          if (entry.ok) {
            verifiedHw.add(entry.encoder);
          }
        }
      }
    } else {
      compiledEncoders = await this.listVideoEncoders(ffmpegPath);
      const listedRules = rules
        .map((rule) => ({
          rule,
          candidates: [rule.h264, rule.hevc].filter((enc) => compiledEncoders.has(enc))
        }))
        .filter((entry) => entry.candidates.length > 0);

      await Promise.all(
        listedRules.map(async ({ candidates }) => {
          if (await this.probeEncodersBatch(ffmpegPath, candidates)) {
            for (const enc of candidates) {
              verifiedHw.add(enc);
            }
          } else if (candidates.length > 1) {
            await Promise.all(
              candidates.map(async (enc) => {
                if (await this.probeEncodersBatch(ffmpegPath, [enc])) {
                  verifiedHw.add(enc);
                }
              })
            );
          }
        })
      );
    }

    const softH264 = compiledEncoders.has('libx264') ? 'libx264' : 'h264';
    const softHevc = compiledEncoders.has('libx265') ? 'libx265' : 'hevc';

    let activeBackend: HwEncoderKind = 'software';
    let preferredH264Encoder = softH264;
    let preferredHevcEncoder = softHevc;
    let summaryLabel = 'CPU 软件编码 (x264)';
    let hardwareAvailable = false;

    for (const rule of rules) {
      const hasH264 = verifiedHw.has(rule.h264);
      const hasHevc = verifiedHw.has(rule.hevc);
      if (hasH264 || hasHevc) {
        activeBackend = rule.kind;
        hardwareAvailable = true;
        preferredH264Encoder = hasH264 ? rule.h264 : softH264;
        preferredHevcEncoder = hasHevc ? rule.hevc : softHevc;
        summaryLabel = rule.label;
        break;
      }
    }

    const availableEncoders = [
      ...Array.from(verifiedHw),
      ...[softH264, softHevc].filter((enc) => compiledEncoders.has(enc))
    ];

    const probeDurationMs = Math.max(1, Math.round(performance.now() - startedAt));
    const result: HwAccelCapabilities = {
      checkedAt,
      probeDurationMs,
      platform: this.platform,
      arch: this.arch,
      availableEncoders,
      preferredH264Encoder,
      preferredHevcEncoder,
      hardwareAvailable,
      activeBackend,
      summaryLabel,
      notes: hardwareAvailable
        ? `已检测到可用硬件加速编码器：${Array.from(verifiedHw).join(', ')}`
        : '当前环境未检测到可用硬件编码器，将使用高兼容软件编码'
    };

    this.cachedFfmpegPath = ffmpegPath;
    this.cachedResult = result;
    return { ...result };
  }

  private async listVideoEncoders(ffmpegPath: string): Promise<Set<string>> {
    try {
      const { stdout } = await execFileAsync(ffmpegPath, ['-hide_banner', '-encoders'], {
        timeout: this.probeTimeoutMs,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024
      });
      const encoders = new Set<string>();
      for (const line of stdout.split(/\r?\n/)) {
        const match = line.match(/^\s*V[A-Z.]{5}\s+([^\s]+)/);
        if (match?.[1]) {
          encoders.add(match[1]);
        }
      }
      return encoders;
    } catch {
      return new Set<string>();
    }
  }

  private async probeEncodersBatch(ffmpegPath: string, encoders: string[]): Promise<boolean> {
    if (encoders.length === 0) {
      return false;
    }
    const outputArgs = encoders.flatMap((encoder) => [
      '-frames:v',
      '1',
      '-c:v',
      encoder,
      '-f',
      'null',
      '-'
    ]);
    try {
      await execFileAsync(
        ffmpegPath,
        [
          '-v',
          'error',
          '-threads',
          '1',
          '-f',
          'lavfi',
          '-i',
          'color=c=black:s=64x64:d=0.04',
          ...outputArgs
        ],
        {
          timeout: this.probeTimeoutMs,
          windowsHide: true,
          maxBuffer: 256 * 1024
        }
      );
      return true;
    } catch {
      return false;
    }
  }
}
