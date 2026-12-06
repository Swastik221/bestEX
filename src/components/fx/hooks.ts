"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

function subscribe(cb: () => void) {
  const mq = window.matchMedia(QUERY);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

/** True when the user asked for reduced motion. Server render assumes motion is allowed. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia(QUERY).matches;
}

/**
 * Counts genuine changes of `value` after mount (0 = never changed). Use it as
 * an animation trigger: re-rendering with an unchanged value never re-fires,
 * so polling cannot replay an effect.
 */
export function useChangeCount(value: unknown): number {
  const [count, setCount] = useState(0);
  const prev = useRef(value);
  useEffect(() => {
    if (Object.is(prev.current, value)) return;
    prev.current = value;
    const t = setTimeout(() => setCount((c) => c + 1), 0);
    return () => clearTimeout(t);
  }, [value]);
  return count;
}
