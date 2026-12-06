/**
 * BestEx dither engine. Pure, client-safe, framework-free.
 *
 * Convention: a grayscale buffer holds INK COVERAGE in [0, 1] (1 = full ink).
 * Output bitmaps hold 1 where a pixel is inked, 0 where paper shows through.
 */

/** Recursive Bayer index matrix of size n (power of two). Values are a permutation of 0..n²-1. */
export function bayerMatrix(n: number): number[][] {
  if (n < 2 || (n & (n - 1)) !== 0) throw new Error("Bayer size must be a power of two >= 2");
  let m = [
    [0, 2],
    [3, 1],
  ];
  while (m.length < n) {
    const s = m.length;
    const next: number[][] = Array.from({ length: s * 2 }, () => new Array<number>(s * 2).fill(0));
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const v = 4 * m[y][x];
        next[y][x] = v;
        next[y][x + s] = v + 2;
        next[y + s][x] = v + 3;
        next[y + s][x + s] = v + 1;
      }
    }
    m = next;
  }
  return m;
}

const cache = new Map<number, number[][]>();
function matrix(n: number) {
  let m = cache.get(n);
  if (!m) cache.set(n, (m = bayerMatrix(n)));
  return m;
}

/** Threshold in (0, 1) for pixel (x, y) under an n×n Bayer matrix. */
export function bayerThreshold(x: number, y: number, n = 8): number {
  const m = matrix(n);
  return (m[y % n][x % n] + 0.5) / (n * n);
}

/** Ordered (Bayer) dithering. */
export function orderedDither(gray: Float32Array, w: number, h: number, n = 8): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      out[i] = gray[i] > bayerThreshold(x, y, n) ? 1 : 0;
    }
  }
  return out;
}

/** Floyd–Steinberg error diffusion (serpentine scan). Does not mutate the input. */
export function floydSteinberg(gray: Float32Array, w: number, h: number): Uint8Array {
  const buf = Float32Array.from(gray);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const ltr = y % 2 === 0;
    for (let k = 0; k < w; k++) {
      const x = ltr ? k : w - 1 - k;
      const i = y * w + x;
      const old = buf[i];
      const v = old >= 0.5 ? 1 : 0;
      out[i] = v;
      const err = old - v;
      const dir = ltr ? 1 : -1;
      const xn = x + dir;
      const xp = x - dir;
      if (xn >= 0 && xn < w) buf[i + dir] += (err * 7) / 16;
      if (y + 1 < h) {
        if (xp >= 0 && xp < w) buf[i + w - dir] += (err * 3) / 16;
        buf[i + w] += (err * 5) / 16;
        if (xn >= 0 && xn < w) buf[i + w + dir] += (err * 1) / 16;
      }
    }
  }
  return out;
}

/** A procedural image: returns ink coverage in [0, 1] for pixel (x, y) of a w×h raster. */
export type Field = (x: number, y: number, w: number, h: number) => number;

export function rasterize(field: Field, w: number, h: number): Float32Array {
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = clamp01(field(x, y, w, h));
  return g;
}

/** Ink coverage of an image's luminance (dark pixels on light paper become ink when `invert`). */
export function luminanceToGray(rgba: Uint8ClampedArray, w: number, h: number, invert = false): Float32Array {
  const g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const l = (0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2]) / 255;
    g[i] = invert ? 1 - l : l;
  }
  return g;
}

/**
 * Bayer tile as an SVG data URI: an n×n cell pattern where exactly
 * round(level·n²) cells are inked, in Bayer order. Scale it with
 * background-size / mask-size; crispEdges keeps pixels hard.
 */
export function bayerTile(level: number, n = 4, ink = "#000"): string {
  const m = matrix(n);
  const count = Math.round(clamp01(level) * n * n);
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m[y][x] < count) d += `M${x} ${y}h1v1h-1z`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${n}" height="${n}" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><path fill="${ink}" d="${d || "M0 0"}"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/** Every Bayer density step for an n×n matrix: index k has k/n² coverage. */
export function bayerTiles(n = 4, ink = "#000"): string[] {
  return Array.from({ length: n * n + 1 }, (_, k) => bayerTile(k / (n * n), n, ink));
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function smoothstep(a: number, b: number, v: number): number {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** Deterministic hash noise in [0, 1). */
export function hashNoise(x: number, y: number, seed = 0): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
