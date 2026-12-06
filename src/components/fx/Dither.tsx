/**
 * CSS-side dithering (no canvas): ordered Bayer tiles used as backgrounds,
 * hover-density overlays and stepped dither gradients between sections.
 */
import type { CSSProperties } from "react";
import { bayerTile } from "@/lib/dither/core";

/** Bayer-pattern overlay. `hoverLevel` changes density when an ancestor `.group` is hovered. */
export function DitherOverlay({
  level, hoverLevel, n = 4, ink = "#F1EEE5", scale = 3, className = "",
}: { level: number; hoverLevel?: number; n?: number; ink?: string; scale?: number; className?: string }) {
  const style = {
    "--d0": bayerTile(level, n, ink),
    "--d1": bayerTile(hoverLevel ?? level, n, ink),
    backgroundSize: `${n * scale}px ${n * scale}px`,
  } as CSSProperties;
  return <div aria-hidden className={`bx-dither pointer-events-none ${className}`} style={style} />;
}

/**
 * Stepped ordered-dither gradient: `bands` strips of increasing Bayer density,
 * from transparent (paper = whatever is behind) to solid `ink`.
 */
export function DitherGradient({
  ink, bands = 8, n = 4, scale = 3, height = 48, reverse = false, className = "",
}: { ink: string; bands?: number; n?: number; scale?: number; height?: number; reverse?: boolean; className?: string }) {
  const strips = Array.from({ length: bands }, (_, i) => (i + 0.5) / bands);
  if (reverse) strips.reverse();
  return (
    <div aria-hidden className={`flex flex-col ${className}`} style={{ height }}>
      {strips.map((lvl, i) => (
        <div
          key={i}
          className="flex-1"
          style={{ backgroundImage: bayerTile(lvl, n, ink), backgroundSize: `${n * scale}px ${n * scale}px`, imageRendering: "pixelated" }}
        />
      ))}
    </div>
  );
}

/** A solid Bayer fill at a fixed density, for surfaces and chart regions. */
export function bayerFill(level: number, ink: string, n = 4, scale = 2): CSSProperties {
  return { backgroundImage: bayerTile(level, n, ink), backgroundSize: `${n * scale}px ${n * scale}px` };
}
