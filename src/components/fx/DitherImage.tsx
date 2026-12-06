"use client";

/**
 * Canvas artwork rendered through the dither engine. Modes:
 *   fs        Floyd–Steinberg error diffusion (photographic, photocopied)
 *   bayer     ordered dithering (vintage 1-bit, regular texture)
 *   halftone  AM halftone dots sized by ink coverage (print)
 * Source is a procedural Field or a same-origin image (`src`). Re-renders only
 * on resize or prop change; pixels stay hard via image-rendering: pixelated.
 */
import { useEffect, useRef } from "react";
import { floydSteinberg, luminanceToGray, orderedDither, rasterize, type Field } from "@/lib/dither/core";

type Props = {
  field?: Field;
  src?: string;
  /** For `src`: treat dark image areas as ink. */
  invert?: boolean;
  mode?: "fs" | "bayer" | "halftone";
  /** CSS pixels per dither pixel (or per halftone cell). */
  pixel?: number;
  bayerSize?: number;
  ink?: string;
  /** Paper colour; omit for transparent paper. */
  paper?: string;
  /** Multiplies ink coverage before dithering (tone curve). */
  gain?: number;
  label?: string;
  className?: string;
};

function rgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const v = parseInt(h.length === 3 ? h.replace(/./g, "$&$&") : h, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export function DitherImage({
  field, src, invert = false, mode = "fs", pixel = 3, bayerSize = 8, ink = "#F1EEE5", paper, gain = 1, label, className = "",
}: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = wrap.current;
    const cv = canvas.current;
    if (!el || !cv) return;
    let cancelled = false;
    let raf = 0;
    let image: HTMLImageElement | null = null;

    const gray = (w: number, h: number): Float32Array | null => {
      if (field) return rasterize(field, w, h);
      if (!image) return null;
      const off = document.createElement("canvas");
      off.width = w;
      off.height = h;
      const octx = off.getContext("2d", { willReadFrequently: true });
      if (!octx) return null;
      octx.drawImage(image, 0, 0, w, h);
      return luminanceToGray(octx.getImageData(0, 0, w, h).data, w, h, invert);
    };

    const draw = () => {
      if (cancelled) return;
      const { width, height } = el.getBoundingClientRect();
      if (width < 2 || height < 2) return;
      const ctx = cv.getContext("2d");
      if (!ctx) return;
      const [ir, ig, ib] = rgb(ink);

      if (mode === "halftone") {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        cv.width = Math.round(width * dpr);
        cv.height = Math.round(height * dpr);
        const cols = Math.max(1, Math.floor(width / pixel));
        const rows = Math.max(1, Math.floor(height / pixel));
        const g = gray(cols, rows);
        if (!g) return;
        ctx.clearRect(0, 0, cv.width, cv.height);
        if (paper) {
          ctx.fillStyle = paper;
          ctx.fillRect(0, 0, cv.width, cv.height);
        }
        ctx.fillStyle = `rgb(${ir},${ig},${ib})`;
        const cw = cv.width / cols;
        const ch = cv.height / rows;
        for (let y = 0; y < rows; y++) {
          for (let x = 0; x < cols; x++) {
            const c = Math.min(1, g[y * cols + x] * gain);
            if (c < 0.02) continue;
            const r = (Math.min(cw, ch) / 2) * Math.sqrt(c) * 1.22;
            ctx.beginPath();
            ctx.arc((x + 0.5) * cw, (y + 0.5) * ch, r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        return;
      }

      const w = Math.max(1, Math.floor(width / pixel));
      const h = Math.max(1, Math.floor(height / pixel));
      const g = gray(w, h);
      if (!g) return;
      if (gain !== 1) for (let i = 0; i < g.length; i++) g[i] = Math.min(1, g[i] * gain);
      const bits = mode === "fs" ? floydSteinberg(g, w, h) : orderedDither(g, w, h, bayerSize);
      cv.width = w;
      cv.height = h;
      const img = ctx.createImageData(w, h);
      const p = paper ? rgb(paper) : null;
      for (let i = 0; i < bits.length; i++) {
        const o = i * 4;
        if (bits[i]) {
          img.data[o] = ir;
          img.data[o + 1] = ig;
          img.data[o + 2] = ib;
          img.data[o + 3] = 255;
        } else if (p) {
          img.data[o] = p[0];
          img.data[o + 1] = p[1];
          img.data[o + 2] = p[2];
          img.data[o + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    };

    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(draw);
    };

    if (src && !field) {
      image = new Image();
      image.decoding = "async";
      image.onload = draw;
      image.src = src;
    } else {
      // Draw synchronously: rAF is paused in hidden tabs and must not block the first render.
      draw();
    }
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [field, src, invert, mode, pixel, bayerSize, ink, paper, gain]);

  return (
    // Positioning comes from `className` (callers use absolute inset-0); default to relative only if none is given.
    <div
      ref={wrap}
      className={`overflow-hidden ${/\b(absolute|fixed|relative|sticky)\b/.test(className) ? "" : "relative"} ${className}`}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <canvas ref={canvas} className="absolute inset-0 h-full w-full [image-rendering:pixelated]" />
    </div>
  );
}
