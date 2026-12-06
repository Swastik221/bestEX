import { timeAgo } from "@/lib/format";
import { GlitchText } from "../fx/Motion";

export function Masthead({ updatedAt, error, now }: { updatedAt: number | null; error: string | null; now: number }) {
  return (
    <header className="pt-4">
      <div className="label flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line pb-3">
        <span>
          <span className="text-fg">BestEx/01</span> · ETHGlobal Agentic Markets
        </span>
        <span className="hidden md:inline">
          Exec <span className="text-fg">Unichain Sepolia · 1301</span> / Settle <span className="text-fg">Hedera testnet · x402</span>
        </span>
        <span className="inline-flex items-center gap-2" role="status" aria-live="polite">
          <span aria-hidden className={`block h-2 w-2 ${error ? "bg-muted" : "bx-live bg-orange"}`} />
          {error ? (
            <span title={error}>Signal lost · showing last update</span>
          ) : updatedAt ? (
            <span>
              Live · updated <span className="num text-fg">{timeAgo(new Date(updatedAt).toISOString(), now)}</span>
            </span>
          ) : (
            <span>Connecting…</span>
          )}
        </span>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3 border-b-4 border-fg py-4">
        <h1 className="bx-flicker display text-[clamp(64px,13vw,184px)] leading-[0.8] text-fg">
          <GlitchText text="BESTEX" playOnMount />
        </h1>
        <div className="max-w-[340px] pb-2">
          <div className="flex items-center gap-2">
            <span aria-hidden className="block h-3 w-3 bg-orange" />
            <span className="num text-[12px] font-semibold uppercase tracking-[0.18em] text-fg">Autonomous execution marketplace</span>
          </div>
          <p className="label mt-2 normal-case tracking-[0.04em]">
            Reverse auction → Uniswap v4 execution → independent verification → x402 settlement.
          </p>
        </div>
      </div>
    </header>
  );
}
