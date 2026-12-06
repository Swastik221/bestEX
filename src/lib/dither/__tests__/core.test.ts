import { describe, expect, it } from "vitest";
import { bayerMatrix, bayerThreshold, bayerTile, bayerTiles, floydSteinberg, orderedDither, rasterize } from "../core";
import { heroScene } from "../scenes";

const mean = (a: ArrayLike<number>) => Array.from(a).reduce((s, v) => s + v, 0) / a.length;

describe("Bayer matrices", () => {
  it.each([2, 4, 8])("size %i is a permutation of 0..n²-1", (n) => {
    const m = bayerMatrix(n);
    const flat = m.flat().sort((a, b) => a - b);
    expect(flat).toEqual(Array.from({ length: n * n }, (_, i) => i));
  });
  it("matches the classic 4x4 matrix", () => {
    expect(bayerMatrix(4)).toEqual([
      [0, 8, 2, 10],
      [12, 4, 14, 6],
      [3, 11, 1, 9],
      [15, 7, 13, 5],
    ]);
  });
  it("rejects non powers of two", () => expect(() => bayerMatrix(3)).toThrow());
  it("thresholds lie strictly inside (0, 1)", () => {
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const t = bayerThreshold(x, y, 8);
      expect(t).toBeGreaterThan(0);
      expect(t).toBeLessThan(1);
    }
  });
});

describe("dithering preserves tone", () => {
  it.each([0, 0.25, 0.5, 0.75, 1])("ordered dither of flat %f inks the same fraction", (level) => {
    const w = 64;
    const out = orderedDither(new Float32Array(w * w).fill(level), w, w, 8);
    expect(mean(out)).toBeCloseTo(level, 1);
  });
  it.each([0.1, 0.33, 0.5, 0.9])("Floyd–Steinberg of flat %f inks the same fraction", (level) => {
    const w = 80;
    const out = floydSteinberg(new Float32Array(w * w).fill(level), w, w);
    expect(Math.abs(mean(out) - level)).toBeLessThan(0.02);
  });
  it("does not mutate its input", () => {
    const g = new Float32Array(16).fill(0.4);
    floydSteinberg(g, 4, 4);
    expect(Array.from(g).every((v) => Math.abs(v - 0.4) < 1e-6)).toBe(true);
  });
  it("renders the hero scene with real tonal range", () => {
    const g = rasterize(heroScene, 160, 120);
    const bits = floydSteinberg(g, 160, 120);
    const m = mean(bits);
    expect(m).toBeGreaterThan(0.08);
    expect(m).toBeLessThan(0.6);
  });
});

describe("Bayer tiles", () => {
  it("ink exactly round(level·n²) cells", () => {
    const count = (uri: string) => (decodeURIComponent(uri).match(/h1v1h-1z/g) ?? []).length;
    expect(count(bayerTile(0.5, 4))).toBe(8);
    expect(count(bayerTile(1, 8))).toBe(64);
    expect(bayerTiles(4).map(count)).toEqual(Array.from({ length: 17 }, (_, i) => i));
  });
});
