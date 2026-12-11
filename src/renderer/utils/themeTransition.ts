import { flushSync } from 'react-dom';
import type { AppTheme } from '@shared/ipc';
import { syncNativeTheme, useThemeStore } from '@renderer/stores/useThemeStore';

export interface RippleOrigin {
  x: number;
  y: number;
}

export type Point2D = [number, number];

interface ViewTransitionLike {
  ready?: Promise<unknown>;
  finished?: Promise<unknown>;
  skipTransition?: () => void;
}

interface AnimationLike {
  currentTime: number | CSSNumericValue | null;
  pause?: () => void;
  cancel?: () => void;
}

interface RippleDriver {
  frame: (progress: number, eased: number, seconds: number) => void;
  dispose: () => void;
  isReady?: () => boolean;
}

interface ActiveThemeRun {
  id: number;
  ripple: RippleDriver;
  frameId: number;
  finished: boolean;
  targetTheme: AppTheme;
  duration: number;
}

export const RIPPLE_DURATION_MS = 1400;
export const HOLD_MARGIN_MS = 600;
export const READY_TIMEOUT_MS = 3000;
export const EDGE_TRANSITION_NAME = 'theme-ripple-edge';

export const POINTS = 64;
export const CLIP_POINTS = 56;
export const CLIP_KEYFRAMES = 60;
export const MAX_AMPLITUDE = 80;
export const AMPLITUDE_RATIO = 0.16;
export const BAND_STEPS = 3;
export const BAND_REACH = 28;

export const WAVES = [
  { frequency: 2, weight: 0.5, speed: 4.6 },
  { frequency: 3, weight: 0.32, speed: -6.8 },
  { frequency: 7, weight: 0.18, speed: 10.2 }
] as const;

let activeRun: ActiveThemeRun | null = null;
let runSequence = 0;
let deferredCleanupFrameId = 0;

function cancelDeferredCleanup(): void {
  if (deferredCleanupFrameId) {
    if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(deferredCleanupFrameId);
    }
    deferredCleanupFrameId = 0;
  }
}

/**
 * Cubic ease-in-out curve so the wobbling water edge lingers cleanly across the viewport.
 */
export function easeThemeReveal(t: number): number {
  const p = Math.min(1, Math.max(0, t));
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(2 - 2 * p, 3) / 2;
}

export function amplitudeFor(base: number): number {
  return Math.min(MAX_AMPLITUDE, Math.max(0, base) * AMPLITUDE_RATIO);
}

export function radiusAt(
  theta: number,
  seconds: number,
  base: number,
  phases: readonly number[]
): number {
  let offset = 0;
  for (let index = 0; index < WAVES.length; index += 1) {
    const wave = WAVES[index]!;
    const phase = phases[index] ?? 0;
    offset += wave.weight * Math.sin(wave.frequency * theta + phase + wave.speed * seconds);
  }
  return Math.max(0, base + amplitudeFor(base) * offset);
}

export function computeOutline(
  origin: RippleOrigin,
  base: number,
  seconds: number,
  phases: readonly number[],
  count = POINTS
): Point2D[] {
  const points: Point2D[] = [];
  for (let index = 0; index < count; index += 1) {
    const theta = (index / count) * Math.PI * 2;
    const radius = radiusAt(theta, seconds, base, phases);
    points.push([origin.x + Math.cos(theta) * radius, origin.y + Math.sin(theta) * radius]);
  }
  return points;
}

function fixed(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Closed quadratic spline through midpoints so the wave outline stays smooth at any radius.
 */
export function blobPath(points: readonly Point2D[]): string {
  if (points.length === 0) return '';
  const mid = (a: Point2D, b: Point2D): Point2D => [
    fixed((a[0] + b[0]) / 2),
    fixed((a[1] + b[1]) / 2)
  ];
  const last = points[points.length - 1]!;
  let path = `M${mid(last, points[0]!).join(' ')}`;
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index]!;
    const next = points[(index + 1) % points.length]!;
    path += `Q${fixed(point[0])} ${fixed(point[1])} ${mid(point, next).join(' ')}`;
  }
  return `${path}Z`;
}

/**
 * Viewport rectangle minus the wave blob (evenodd winding).
 */
export function holePath(width: number, height: number, points: readonly Point2D[]): string {
  return `M0 0H${fixed(width)}V${fixed(height)}H0Z${blobPath(points)}`;
}

/**
 * Band opacity fades in as the wave leaves the click origin and fades out at full coverage.
 */
export function bandStrength(progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  return Math.min(1, p / 0.12, (1 - p) / 0.22);
}

export function reachFor(endRadius: number): number {
  return endRadius + MAX_AMPLITUDE;
}

export function randomPhases(): number[] {
  return WAVES.map(() => Math.random() * Math.PI * 2);
}

/**
 * Precomputes fixed-topology SVG path() clip keyframes for ::view-transition-new(root).
 */
export function buildClipKeyframes(
  origin: RippleOrigin,
  reach: number,
  duration: number,
  phases: readonly number[],
  steps = CLIP_KEYFRAMES,
  ease: (t: number) => number = easeThemeReveal
): Array<{ clipPath: string }> {
  const frames: Array<{ clipPath: string }> = [];
  for (let step = 0; step <= steps; step += 1) {
    const progress = step / steps;
    const points = computeOutline(
      origin,
      reach * ease(progress),
      (progress * duration) / 1000,
      phases,
      CLIP_POINTS
    );
    frames.push({ clipPath: `path("${blobPath(points)}")` });
  }
  return frames;
}

function createRippleEdge(options: {
  fromTheme: AppTheme;
  width: number;
  height: number;
}) {
  const { fromTheme, width, height } = options;
  const canvas = document.createElement('canvas');
  canvas.className = 'theme-ripple-edge';
  canvas.dataset.from = fromTheme;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));

  let context: CanvasRenderingContext2D | null = null;
  try {
    context = canvas.getContext('2d');
  } catch {
    context = null;
  }

  let colors: { shade: string; glint: string; rim: string } | null = null;

  function readColors() {
    const style = getComputedStyle(canvas);
    return {
      shade:
        style.getPropertyValue('--theme-ripple-shade').trim() || 'rgba(20, 24, 30, 0.28)',
      glint:
        style.getPropertyValue('--theme-ripple-glint').trim() || 'rgba(255, 255, 255, 0.14)',
      rim:
        style.getPropertyValue('--theme-ripple-rim').trim() || 'rgba(255, 255, 255, 0.55)'
    };
  }

  function paint(points: readonly Point2D[], strength: number): void {
    if (!context || !canvas.isConnected) return;
    colors ||= readColors();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, width, height);
    if (strength <= 0 || typeof Path2D !== 'function') return;

    const blob = new Path2D(blobPath(points));
    const outside = new Path2D(holePath(width, height, points));
    const regions: Array<[Path2D, string]> = [
      [outside, colors.shade],
      [blob, colors.glint]
    ];

    for (const [region, color] of regions) {
      context.save();
      context.clip(region, 'evenodd');
      context.strokeStyle = color;
      context.globalAlpha = strength / BAND_STEPS;
      for (let step = 1; step <= BAND_STEPS; step += 1) {
        context.lineWidth = (2 * BAND_REACH * step) / BAND_STEPS;
        context.stroke(blob);
      }
      context.restore();
    }

    context.globalAlpha = strength;
    context.lineWidth = 1.25;
    context.strokeStyle = colors.rim;
    context.stroke(blob);
    context.globalAlpha = 1;
  }

  function dispose(): void {
    canvas.remove();
  }

  return { canvas, paint, dispose };
}

function supportsClipPathPath(): boolean {
  try {
    if (typeof window.CSS?.supports === 'function') {
      return window.CSS.supports('clip-path', 'path(evenodd, "M0 0H1V1Z")');
    }
  } catch {
    return false;
  }
  return true;
}

function supportsSnapshotPath(
  doc: Document & { startViewTransition?: (cb: () => void) => ViewTransitionLike }
): boolean {
  return (
    typeof doc.startViewTransition === 'function' &&
    typeof document.documentElement?.animate === 'function' &&
    supportsClipPathPath()
  );
}

function cleanupStrayRippleDom(options?: { keepTransitioning?: boolean }): void {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.theme-ripple-edge, .theme-reveal-overlay').forEach((el) => el.remove());
  delete document.documentElement.dataset.themeRipple;
  if (options?.keepTransitioning !== true) {
    delete document.documentElement.dataset.themeTransitioning;
  }
}

function createSnapshotRipple(options: {
  doc: Document & { startViewTransition: (cb: () => void) => ViewTransitionLike };
  origin: RippleOrigin;
  endRadius: number;
  fromTheme: AppTheme;
  nextTheme: AppTheme;
  duration: number;
  onExternalFinish: () => void;
}): RippleDriver {
  const { doc, origin, endRadius, fromTheme, nextTheme, duration, onExternalFinish } = options;
  const root = document.documentElement;
  const runPhases = randomPhases();
  const reach = reachFor(endRadius);
  const width = window.innerWidth;
  const height = window.innerHeight;
  const edge = createRippleEdge({ fromTheme, width, height });
  edge.canvas.style.viewTransitionName = EDGE_TRANSITION_NAME;

  let clip: AnimationLike | null = null;
  let hold: AnimationLike | null = null;
  let pending: [number, number, number] | null = null;
  let disposed = false;
  let settled = false;

  function cleanup(): void {
    settled = true;
    try {
      clip?.cancel?.();
    } catch {
      // Ignore animation cancel errors
    }
    try {
      hold?.cancel?.();
    } catch {
      // Ignore animation cancel errors
    }
    edge.dispose();
    if (root.dataset.themeRipple === 'snapshot') {
      delete root.dataset.themeRipple;
    }
  }

  function frame(progress: number, eased: number, seconds: number): void {
    if (disposed) return;
    if (!clip) {
      pending = [progress, eased, seconds];
      return;
    }
    try {
      clip.currentTime = progress * duration;
    } catch {
      // Ignore readonly currentTime mocks in test environments
    }
    edge.paint(
      computeOutline(origin, reach * eased, seconds, runPhases),
      bandStrength(progress)
    );
  }

  root.dataset.themeRipple = 'snapshot';
  root.dataset.themeTransitioning = 'true';

  let transition: ViewTransitionLike;
  try {
    transition = doc.startViewTransition(() => {
      flushSync(() => {
        useThemeStore.getState().setTheme(nextTheme, { syncNative: false });
      });
      if (!disposed) {
        document.body.appendChild(edge.canvas);
      }
    });
  } catch (err) {
    cleanup();
    delete root.dataset.themeTransitioning;
    throw err;
  }

  Promise.resolve(transition?.ready)
    .then(() => {
      if (disposed || settled) return;
      try {
        hold = root.animate([{ opacity: 1 }, { opacity: 1 }], {
          duration: duration + HOLD_MARGIN_MS,
          pseudoElement: '::view-transition-group(root)'
        } as KeyframeAnimationOptions);
      } catch {
        hold = null;
      }

      try {
        clip = root.animate(buildClipKeyframes(origin, reach, duration, runPhases), {
          duration,
          fill: 'both',
          pseudoElement: '::view-transition-new(root)'
        } as KeyframeAnimationOptions);
        clip?.pause?.();
      } catch {
        settled = true;
      }

      if (pending) {
        const queued = pending;
        pending = null;
        frame(...queued);
      }
    })
    .catch(() => {
      settled = true;
    });

  Promise.resolve(transition?.finished)
    .catch(() => undefined)
    .finally(() => {
      cleanup();
      onExternalFinish();
    });

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    try {
      transition?.skipTransition?.();
    } catch {
      // Ignore skipTransition errors
    }
    cleanup();
  }

  return {
    frame,
    dispose,
    isReady: () => clip !== null || settled
  };
}

function createFallbackRipple(options: {
  origin: RippleOrigin;
  endRadius: number;
  fromTheme: AppTheme;
  nextTheme: AppTheme;
}): RippleDriver {
  const { origin, endRadius, fromTheme, nextTheme } = options;
  const runPhases = randomPhases();
  const reach = reachFor(endRadius);
  const width = window.innerWidth;
  const height = window.innerHeight;
  const root = document.documentElement;

  const overlay = document.createElement('div');
  overlay.className = 'theme-reveal-overlay';
  overlay.dataset.theme = fromTheme;
  overlay.style.colorScheme = fromTheme;
  overlay.setAttribute('aria-hidden', 'true');
  document.body.appendChild(overlay);

  const edge = createRippleEdge({ fromTheme, width, height });
  overlay.after(edge.canvas);

  root.dataset.themeTransitioning = 'true';

  function frame(progress: number, eased: number, seconds: number): void {
    const points = computeOutline(origin, reach * eased, seconds, runPhases);
    overlay.style.clipPath = `path(evenodd, "${holePath(width, height, points)}")`;
    edge.paint(points, bandStrength(progress));
  }

  frame(0, 0, 0);
  flushSync(() => {
    useThemeStore.getState().setTheme(nextTheme, { syncNative: false });
  });

  function dispose(): void {
    edge.dispose();
    overlay.remove();
  }

  return { frame, dispose };
}

function finishRun(
  run: ActiveThemeRun | null,
  options: { syncNative?: boolean; immediate?: boolean } = {}
): void {
  if (!run || run.finished) return;
  run.finished = true;
  if (run.frameId) {
    window.cancelAnimationFrame(run.frameId);
    run.frameId = 0;
  }
  run.ripple.dispose();
  if (activeRun === run) {
    activeRun = null;
    cancelDeferredCleanup();
    if (options.immediate === true || typeof window.requestAnimationFrame !== 'function') {
      cleanupStrayRippleDom();
      if (options.syncNative !== false) {
        syncNativeTheme(useThemeStore.getState().theme);
      }
    } else {
      cleanupStrayRippleDom({ keepTransitioning: true });
      deferredCleanupFrameId = window.requestAnimationFrame(() => {
        deferredCleanupFrameId = 0;
        if (activeRun) return;
        delete document.documentElement.dataset.themeTransitioning;
        if (options.syncNative !== false) {
          syncNativeTheme(useThemeStore.getState().theme);
        }
      });
    }
  }
}

export function cancelThemeTransition(): void {
  cancelDeferredCleanup();
  if (activeRun) {
    finishRun(activeRun, { syncNative: true, immediate: true });
  } else {
    cleanupStrayRippleDom();
  }
}

export function transitionThemeWithRipple(
  nextTheme: AppTheme,
  origin?: RippleOrigin
): void {
  const previousTheme = useThemeStore.getState().theme;
  if (nextTheme === previousTheme) {
    return;
  }

  if (typeof document === 'undefined' || typeof window === 'undefined') {
    useThemeStore.getState().setTheme(nextTheme);
    return;
  }

  const prefersReducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const doc = document as Document & {
    startViewTransition?: (updateCallback: () => void) => ViewTransitionLike;
  };
  const canAnimate = typeof window.requestAnimationFrame === 'function';
  const canSnapshot = supportsSnapshotPath(doc);
  const canFallback = supportsClipPathPath();

  if (prefersReducedMotion || !canAnimate || (!canSnapshot && !canFallback)) {
    cancelDeferredCleanup();
    cleanupStrayRippleDom();
    useThemeStore.getState().setTheme(nextTheme);
    return;
  }

  cancelDeferredCleanup();
  if (activeRun) {
    finishRun(activeRun, { syncNative: false, immediate: true });
  }
  cleanupStrayRippleDom();

  const resolvedOrigin: RippleOrigin = {
    x: origin && Number.isFinite(origin.x) ? origin.x : 40,
    y:
      origin && Number.isFinite(origin.y)
        ? origin.y
        : Math.max(0, window.innerHeight - 48)
  };
  const endRadius = Math.ceil(
    Math.hypot(
      Math.max(resolvedOrigin.x, window.innerWidth - resolvedOrigin.x),
      Math.max(resolvedOrigin.y, window.innerHeight - resolvedOrigin.y)
    )
  );

  const runId = ++runSequence;
  let run: ActiveThemeRun;

  let ripple: RippleDriver;
  try {
    if (canSnapshot) {
      ripple = createSnapshotRipple({
        doc: doc as Document & { startViewTransition: (cb: () => void) => ViewTransitionLike },
        origin: resolvedOrigin,
        endRadius,
        fromTheme: previousTheme,
        nextTheme,
        duration: RIPPLE_DURATION_MS,
        onExternalFinish: () => {
          if (activeRun === run) {
            finishRun(run, { syncNative: true });
          }
        }
      });
    } else {
      ripple = createFallbackRipple({
        origin: resolvedOrigin,
        endRadius,
        fromTheme: previousTheme,
        nextTheme
      });
    }
  } catch {
    cleanupStrayRippleDom();
    useThemeStore.getState().setTheme(nextTheme);
    return;
  }

  run = {
    id: runId,
    ripple,
    frameId: 0,
    finished: false,
    targetTheme: nextTheme,
    duration: RIPPLE_DURATION_MS
  };
  activeRun = run;

  let startedAt: number | null = null;
  const requestedAt =
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();

  const step = (now: number) => {
    run.frameId = 0;
    if (activeRun !== run || run.finished) {
      return;
    }
    if (run.ripple.isReady?.() === false && now - requestedAt < READY_TIMEOUT_MS) {
      run.frameId = window.requestAnimationFrame(step);
      return;
    }
    if (startedAt === null) {
      startedAt = now;
    }
    const elapsed = Math.max(0, now - startedAt);
    const progress = Math.min(1, elapsed / run.duration);
    try {
      run.ripple.frame(progress, easeThemeReveal(progress), elapsed / 1000);
    } catch {
      finishRun(run, { syncNative: false, immediate: true });
      useThemeStore.getState().setTheme(run.targetTheme);
      return;
    }
    if (progress < 1) {
      run.frameId = window.requestAnimationFrame(step);
    } else {
      run.frameId = window.requestAnimationFrame(() => {
        run.frameId = 0;
        if (activeRun === run && !run.finished) {
          finishRun(run, { syncNative: true });
        }
      });
    }
  };

  run.frameId = window.requestAnimationFrame(step);
}
