"use client";

/**
 * Motion primitives. All respect prefers-reduced-motion (in CSS and in JS)
 * and are triggered by genuine changes only, so polling never replays them.
 *
 *   DitherReveal    content appears through a 4×4 Bayer mask stepping 0 → 16/16
 *   PixelTransition same dissolve, played only when `trigger` changes (not on mount)
 *   GlitchText      brief RGB-split slice glitch for headings and stamps (never numbers)
 *   MotionReveal    staggered rise for initial page composition
 *   FlashOnChange   short orange mark on a value that just changed; never tweens numbers
 *   ScanlineOverlay fixed CRT scanlines, paper noise and a slow, faint roll bar
 */
import { createElement, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { bayerTiles } from "@/lib/dither/core";
import { prefersReducedMotion, useChangeCount } from "./hooks";

const MASKS = bayerTiles(4, "#000");
const LAST = MASKS.length - 1;

function setMask(el: HTMLElement, k: number, cell: number) {
  const size = `${cell * 4}px ${cell * 4}px`;
  el.style.setProperty("-webkit-mask-image", MASKS[k]);
  el.style.setProperty("mask-image", MASKS[k]);
  el.style.setProperty("-webkit-mask-size", size);
  el.style.setProperty("mask-size", size);
}
function clearMask(el: HTMLElement) {
  el.style.removeProperty("-webkit-mask-image");
  el.style.removeProperty("mask-image");
}

type RevealProps = {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  delay?: number;
  duration?: number;
  /** Mask cell size in CSS px. */
  cell?: number;
  trigger?: unknown;
  /** Skip the initial mount; play only when `trigger` changes. */
  replayOnly?: boolean;
};

export function DitherReveal({
  children, className = "", style, delay = 0, duration = 640, cell = 5, trigger, replayOnly = false,
}: RevealProps) {
  const ref = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const first = !mounted.current;
    mounted.current = true;
    // Skip when reduced motion is requested or the page is not visible (rAF would never fire).
    if ((first && replayOnly) || prefersReducedMotion() || document.visibilityState !== "visible") {
      clearMask(el);
      return;
    }
    let raf = 0;
    const start = performance.now() + delay;
    setMask(el, 0, cell);
    const tick = (now: number) => {
      const t = (now - start) / duration;
      if (t >= 1) return clearMask(el);
      if (t >= 0) setMask(el, Math.min(LAST, Math.max(0, Math.floor(t * LAST))), cell);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clearMask(el);
    };
  }, [trigger, replayOnly, delay, duration, cell]);

  // Hidden from the first paint (fully masked) unless this only replays; CSS lifts it under reduced motion.
  const initial: CSSProperties = replayOnly
    ? {}
    : { WebkitMaskImage: MASKS[0], maskImage: MASKS[0], WebkitMaskSize: `${cell * 4}px`, maskSize: `${cell * 4}px` };
  return (
    <div ref={ref} className={`bx-dr ${className}`} style={{ ...initial, ...style }}>
      {children}
    </div>
  );
}

export function PixelTransition(props: Omit<RevealProps, "replayOnly"> & { trigger: unknown }) {
  return <DitherReveal {...props} replayOnly duration={props.duration ?? 420} />;
}

export function GlitchText({
  text, trigger, playOnMount = false, className = "", as = "span",
}: { text: string; trigger?: unknown; playOnMount?: boolean; className?: string; as?: "span" | "h1" | "h2" | "div" }) {
  const [on, setOn] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    const first = !mounted.current;
    mounted.current = true;
    if ((first && !playOnMount) || prefersReducedMotion()) return;
    const a = setTimeout(() => setOn(true), 0);
    const b = setTimeout(() => setOn(false), 460);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [trigger, playOnMount]);
  return createElement(as, { className: `bx-glitch ${on ? "is-on" : ""} ${className}`, "data-text": text }, text);
}

export function MotionReveal({
  i = 0, delay = 0, children, className = "", as = "div",
}: { i?: number; delay?: number; children: ReactNode; className?: string; as?: "div" | "section" | "li" | "span" }) {
  return createElement(as, { className: `bx-rise ${className}`, style: { "--i": i, "--d": `${delay}ms` } as CSSProperties }, children);
}

export function FlashOnChange({ value, children, className = "" }: { value: unknown; children: ReactNode; className?: string }) {
  const n = useChangeCount(value);
  return (
    <span key={n} className={`${n > 0 ? "bx-flash" : ""} ${className}`}>
      {children}
    </span>
  );
}

export function ScanlineOverlay() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[60]">
      <div className="bx-scanlines absolute inset-0" />
      <div className="bx-noise absolute inset-0" />
      <div className="bx-rollbar absolute inset-x-0 top-0 h-40" />
    </div>
  );
}
