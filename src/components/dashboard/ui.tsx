import type { ReactNode } from "react";
import type { DisplayStatus } from "@/lib/jobs/display-status";
import { bayerFill } from "../fx/Dither";

export const AGENT_NAMES: Record<string, string> = { "agent-1": "Atlas", "agent-2": "Vega", "agent-3": "Orion" };
export const agentName = (id: unknown) => AGENT_NAMES[String(id)] ?? String(id);
export const agentIndex = (id: unknown) => `A/0${String(id).replace("agent-", "")}`;

/** Editorial section head: index, kicker, oversized title, heavy rule. */
export function SectionHead({ index, kicker, title, aside }: { index: string; kicker: string; title: ReactNode; aside?: ReactNode }) {
  return (
    <header className="mb-6">
      <div className="flex items-end justify-between gap-4 border-b-4 border-fg pb-3">
        <div className="min-w-0">
          <div className="label mb-2 flex items-center gap-3">
            <span className="text-fg">{index}</span>
            <span aria-hidden className="h-px w-8 bg-line" />
            <span>{kicker}</span>
          </div>
          <h2 className="display text-[clamp(40px,6vw,84px)] text-fg">{title}</h2>
        </div>
        {aside && <div className="shrink-0 pb-1">{aside}</div>}
      </div>
    </header>
  );
}

export function ExtLink({ href, children, className = "" }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={`num text-fg underline decoration-line decoration-1 underline-offset-[3px] transition-colors [overflow-wrap:anywhere] hover:text-orange hover:decoration-orange ${className}`}
    >
      {children}
      <span aria-hidden className="ml-1 text-orange">↗</span>
      <span className="sr-only">(opens block explorer)</span>
    </a>
  );
}

export function KV({ label, children, strong = false }: { label: string; children: ReactNode; strong?: boolean }) {
  return (
    // Stacks on narrow screens so long values (hashes, addresses) never squeeze into a sliver.
    <div className="flex flex-col gap-1 border-b border-line/70 py-2 last:border-b-0 min-[480px]:flex-row min-[480px]:items-baseline min-[480px]:justify-between min-[480px]:gap-4">
      <dt className="label shrink-0">{label}</dt>
      <dd className={`num min-w-0 text-[13px] [overflow-wrap:anywhere] min-[480px]:text-right ${strong ? "font-semibold text-fg" : "text-fg/90"}`}>{children}</dd>
    </div>
  );
}

/** Stamp: rubber-stamp style label. */
export function Stamp({ children, tone = "outline", title }: { children: ReactNode; tone?: "orange" | "cream" | "outline" | "dashed" | "black"; title?: string }) {
  const cls = {
    orange: "bg-orange text-black border-orange",
    cream: "bg-fg text-black border-fg",
    black: "bg-black text-orange border-black",
    outline: "border-fg/70 text-fg",
    dashed: "border-dashed border-muted text-muted",
  }[tone];
  return (
    <span title={title} className={`num inline-flex items-center gap-1.5 whitespace-nowrap border px-1.5 py-[3px] text-[10px] font-semibold uppercase leading-none tracking-[0.14em] ${cls}`}>
      {children}
    </span>
  );
}

export type StateKind = "completed" | "failed" | "pending" | "expired" | "live" | "closed";

export function stateKind(d: DisplayStatus): StateKind {
  if (d.tone === "good") return "completed";
  if (d.tone === "critical") return "failed";
  if (d.tone === "warning") return "pending";
  if (d.tone === "neutral") return d.label === "Expired" ? "expired" : "closed";
  return "live";
}

/** Job state glyph + label. Shape carries the meaning; orange only for executed work. */
export function StateMark({ display, compact = false }: { display: DisplayStatus; compact?: boolean }) {
  const kind = stateKind(display);
  const glyph = {
    completed: <span className="block h-3 w-3 bg-orange" />,
    failed: <span className="flex h-3 w-3 items-center justify-center bg-fg text-[9px] font-bold leading-none text-black">✕</span>,
    pending: <span className="block h-3 w-3 border border-fg" style={bayerFill(0.5, "#F1EEE5", 4, 1)} />,
    expired: (
      <span className="relative block h-3 w-3 border border-muted">
        <span className="absolute left-[-2px] top-1/2 h-px w-[15px] -rotate-45 bg-muted" />
      </span>
    ),
    live: <span className="bx-live block h-3 w-3 border-2 border-orange" />,
    closed: <span className="block h-3 w-3 border border-muted" />,
  }[kind];
  const text = kind === "expired" ? "Expired · no tx" : display.label;
  return (
    <span className="inline-flex items-center gap-2" title={display.detail}>
      <span aria-hidden>{glyph}</span>
      <span className={`num text-[10.5px] font-semibold uppercase tracking-[0.14em] ${kind === "completed" ? "text-orange" : kind === "expired" || kind === "closed" ? "text-muted" : "text-fg"}`}>
        {compact ? text.replace("Failed: ", "") : text}
      </span>
    </span>
  );
}
