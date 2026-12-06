"use client";

/**
 * Operator-authorized execution of an open job, through the existing
 * POST /api/jobs/:id/advance (one real server step per call). Always
 * authorizes the server's rank-1 bid; never sends a bidId. Every state
 * shown is taken from a server response.
 */
import { useState } from "react";
import type { JobDetail } from "@/lib/jobs/view";
import { createSubmitGuard, runLifecycle } from "@/lib/jobs/client";
import { clockTime, eth, usdcFixed } from "@/lib/format";
import { Stamp, agentName } from "./ui";

const ACTIONABLE = new Set(["BIDDING", "SELECTED", "VERIFYING", "SETTLING"]);

export function ExecutionControls({ detail, token, onUpdated }: { detail: JobDetail; token: string; onUpdated: () => void }) {
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState<{ state: string; at: string }[]>([]);
  const [outcome, setOutcome] = useState<{ ok: boolean; message: string } | null>(null);
  const [guard] = useState(() => createSubmitGuard());
  const { job, display } = detail;

  if (job.state === "COMPLETED" || job.state === "FAILED") return null;
  if (display.label === "Expired") {
    return (
      <Shell title="Auction expired">
        <p className="text-[13px] text-muted">This auction&apos;s quote is stale and no transaction was sent. Submit a new request to get fresh bids.</p>
      </Shell>
    );
  }
  if (!ACTIONABLE.has(job.state) && !running) {
    return (
      <Shell title="Execution in progress">
        <p className="text-[13px] text-muted">{display.detail}</p>
      </Shell>
    );
  }

  const top = detail.bids.find((b) => b.id === job.winningBidId) ?? detail.bids.find((b) => b.rank === 1);
  const started = job.state !== "BIDDING";

  async function execute() {
    await guard(async () => {
      setRunning(true);
      setOutcome(null);
      setLog([]);
      try {
        const res = await runLifecycle<JobDetail>(job.id, {
          token: token.trim() || undefined,
          onUpdate: (d) => {
            setLog((l) => [...l, { state: d.job.state, at: new Date().toISOString() }]);
            onUpdated();
          },
        });
        setOutcome(
          res.ok
            ? { ok: res.finalState === "COMPLETED", message: res.finalState === "COMPLETED" ? "Completed: swap verified and fee settled on Hedera." : `Failed: ${res.detail.display?.detail ?? "see the event log"}` }
            : { ok: false, message: res.message },
        );
      } finally {
        setRunning(false);
        onUpdated();
      }
    });
  }

  return (
    <Shell title={started ? "Continue execution" : "Authorize & execute"}>
      <p className="text-[13px] leading-relaxed text-fg/85">
        Authorizes the top-ranked bid{top ? <> from <strong className="text-fg">{agentName(top.agentId)}</strong></> : null}; the buyer cannot choose a
        different agent. <strong className="text-orange">This sends real testnet transactions:</strong> the agent swaps {eth(job.amountIn)} ETH on Unichain
        Sepolia with an on-chain minimum of {top ? usdcFixed(top.minAmountOut) : "—"} USDC, then, only if verification passes, the BestEx buyer agent pays
        the {top ? usdcFixed(top.feeAtomic) : "—"} USDC fee via x402 on Hedera.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void execute()}
          disabled={running}
          aria-busy={running}
          className="num inline-flex items-center gap-2 bg-orange px-5 py-3 text-[12px] font-semibold uppercase tracking-[0.16em] text-black disabled:cursor-wait disabled:opacity-60"
        >
          {running ? "Executing… keep this tab open" : started ? "Continue execution" : "Authorize best bid & execute"}
        </button>
        <span className="label normal-case tracking-[0.04em]">Uses the operator token entered in the request panel.</span>
      </div>
      {log.length > 0 && (
        <ol className="num mt-4 border-t border-line pt-3 text-[12px]" aria-live="polite">
          {log.map((l, i) => (
            <li key={i} className="flex justify-between gap-3 py-1">
              <span className="text-fg">→ {l.state}</span>
              <span className="text-muted">{clockTime(l.at)} · confirmed by server</span>
            </li>
          ))}
        </ol>
      )}
      {outcome && (
        <p role={outcome.ok ? "status" : "alert"} className={`num mt-3 border px-3 py-2 text-[12.5px] ${outcome.ok ? "border-orange text-orange" : "border-fg bg-fg text-black"}`}>
          {outcome.message}
        </p>
      )}
    </Shell>
  );
}

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="mb-10 border border-orange p-4 sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="display text-[28px] text-fg">{title}</h3>
        <Stamp tone="dashed">operator</Stamp>
      </div>
      {children}
    </section>
  );
}
