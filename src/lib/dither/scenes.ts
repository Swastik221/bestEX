/**
 * Procedural grayscale "photographs" for the BestEx identity. Each is a Field
 * (ink coverage per pixel) that the dither engine turns into 1-bit artwork.
 * No external images: everything is generated and dithered in the browser.
 */
import { clamp01, hashNoise, smoothstep, type Field } from "./core";

type V3 = [number, number, number];
const norm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const LIGHT = norm([-0.55, -0.7, 0.55]);
const HALF = norm([LIGHT[0], LIGHT[1], LIGHT[2] + 1]);

/** Lit sphere shading at normalized offset (dx, dy) from its center, radius 1. Null outside. */
function sphere(dx: number, dy: number, bands = 0): number | null {
  const d2 = dx * dx + dy * dy;
  if (d2 > 1) return null;
  const n: V3 = [dx, dy, Math.sqrt(1 - d2)];
  const lam = Math.max(0, dot(n, LIGHT));
  const spec = Math.pow(Math.max(0, dot(n, HALF)), 28);
  const rim = smoothstep(0.82, 1, Math.sqrt(d2)) * 0.18;
  let v = 0.04 + 0.86 * lam + 0.6 * spec - rim;
  if (bands) v *= 0.86 + 0.14 * Math.sign(Math.sin(Math.asin(dy) * bands + Math.atan2(dx, n[2]) * 0.3));
  return clamp01(v);
}

/**
 * Hero: a lit sphere (the market) floating over a perspective execution grid,
 * with a dithered horizon glow. Aspect-correct for any raster size.
 */
export const heroScene: Field = (x, y, w, h) => {
  const a = w / h;
  const u = x / w;
  const v = y / h;
  const horizon = 0.7;
  const cx = 0.6 * a;
  const cy = 0.4;
  const r = 0.29;
  const s = sphere((u * a - cx) / r, (v - cy) / r, 16);
  if (s !== null) return s;

  if (v > horizon) {
    const z = (v - horizon) / (1 - horizon);
    const depth = 1 / (z + 0.035);
    const k = 0.55;
    // Grid coordinates on the floor plane, with distances converted back to screen space
    // so every line keeps a constant on-screen thickness.
    const gx = (u * a - cx) * depth * k;
    const gz = depth * 0.9;
    const dx = Math.abs(gx - Math.round(gx)) / (depth * k);
    const dz = (Math.abs(gz - Math.round(gz)) * (z + 0.035) ** 2 * (1 - horizon)) / 0.9;
    const lw = 0.0028 + 0.0032 * z;
    const line = dx < lw || dz < lw * 0.85 ? 1 : 0;
    const fog = smoothstep(0, 0.4, z);
    let f = 0.04 + 0.16 * (1 - z) + line * (0.22 + 0.72 * fog);
    // Contact shadow under the sphere.
    const sx = (u * a - cx) / (r * 1.25);
    const sy = (v - (horizon + 0.05)) / 0.035;
    const sh = sx * sx + sy * sy;
    if (sh < 1) f *= 0.15 + 0.85 * sh;
    return clamp01(f);
  }
  // Sky: dark at the top, a dither gradient glowing toward the horizon and around the sphere.
  const halo = Math.exp(-Math.pow(Math.hypot(u * a - cx, v - cy) / (r * 1.9), 2)) * 0.18;
  const glow = Math.pow(v / horizon, 3.2) * 0.42;
  const grain = (hashNoise(x, y, 7) - 0.5) * 0.06;
  return clamp01(0.015 + glow + halo + grain);
};

/** Orange selection slab: solid block dissolving into the field via a horizontal ramp. */
export const selectionSlab: Field = (x, y, w, h) => {
  const u = x / w;
  const v = y / h;
  const body = v > 0.18 && v < 0.82 ? 1 : 0;
  const ramp = 1 - smoothstep(0.32, 1, u);
  return body * ramp;
};

/** Atlas: a gridded globe. */
export const atlasEmblem: Field = (x, y, w, h) => {
  const dx = (x / w - 0.5) / 0.38;
  const dy = (y / h - 0.52) / 0.38;
  const s = sphere(dx, dy);
  if (s === null) return glowBg(dx, dy, 0.1);
  const lat = Math.asin(Math.max(-1, Math.min(1, dy)));
  const lon = Math.atan2(dx, Math.sqrt(Math.max(0, 1 - dx * dx - dy * dy)));
  const grid = Math.abs(Math.sin(lat * 6)) < 0.09 || Math.abs(Math.sin(lon * 5)) < 0.09 ? 0.45 : 0;
  return clamp01(s * 0.85 + grid * s + grid * 0.15);
};

/** Vega: a radiant star with diffraction spikes. */
export const vegaEmblem: Field = (x, y, w, h) => {
  const dx = x / w - 0.5;
  const dy = y / h - 0.52;
  const r = Math.hypot(dx, dy);
  const core = Math.exp(-Math.pow(r / 0.07, 2));
  const halo = Math.exp(-r / 0.16) * 0.55;
  const ang = Math.atan2(dy, dx);
  const spikes = Math.pow(Math.abs(Math.cos(ang * 2)), 60) * Math.exp(-r / 0.32) * 0.9;
  const diag = Math.pow(Math.abs(Math.cos(ang * 2 + Math.PI / 2)), 120) * Math.exp(-r / 0.18) * 0.5;
  return clamp01(core + halo + spikes + diag);
};

/** Orion: three aligned spheres (the belt) in a nebula. */
export const orionEmblem: Field = (x, y, w, h) => {
  const u = x / w;
  const v = y / h;
  const stars: [number, number, number][] = [
    [0.27, 0.66, 0.11],
    [0.5, 0.52, 0.13],
    [0.73, 0.38, 0.11],
  ];
  for (const [cx, cy, r] of stars) {
    const s = sphere((u - cx) / r, (v - cy) / r);
    if (s !== null) return s;
  }
  const neb = Math.exp(-Math.pow(Math.hypot(u - 0.5, (v - 0.52) * 1.6) / 0.42, 2)) * 0.32;
  const dust = hashNoise(Math.floor(x / 3), Math.floor(y / 3), 3) > 0.985 ? 0.9 : 0;
  return clamp01(neb + dust);
};

function glowBg(dx: number, dy: number, k: number) {
  return clamp01(Math.exp(-(dx * dx + dy * dy) / 2.2) * k);
}

/** Vertical ramp (top = 0, bottom = 1), for dither gradient transitions. */
export const verticalRamp: Field = (_x, y, _w, h) => y / Math.max(1, h - 1);

/** Diagonal halftone wash for editorial backgrounds. */
export const diagonalWash: Field = (x, y, w, h) => clamp01(Math.pow((x / w + y / h) / 2, 1.6) * 0.95);
