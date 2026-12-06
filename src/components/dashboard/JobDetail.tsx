"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { JobDetail as Detail } from "@/lib/jobs/view";
import { LIFECYCLE } from "@/lib/jobs/display-status";
import { clockTime, duration, eth, links, shortHex, usdc, usdcFixed } from "@/lib/format";
import { bayerFill } from "../fx/Dither";
import { prefersReducedMotion, useChangeCount } from "../fx/hooks";
import { GlitchText, PixelTransition } from "../fx/Motion";
import { ExtLink, KV, Stamp, StateMark, agentName, stateKind } from "./ui";

const STAGE_EVENT: Record<(typeof LIFECYCLE)[number], string> = {
  AUCTION: "auction_opened", SELECTED: "winner_selected", EXECUTING: "execution_started",
  VERIFYING: "tx_mined", SETTLING: "verified", COMPLETED: "settled",
};

export function JobDetail({ detail }: { detail: Detail }) {
  const { job, display } = detail;
  const kind = stateKind(display);
  return (
    <div className="space-y-12">
      <header>
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
          <div>
            <div className="label">Job</div>
            <div className="display mt-1 text-[clamp(36px,4.6vw,60px)] text-fg">#{job.id.slice(0, 8)}</div>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pb-1">
            <StateMark display={display} />
            <span className="label">
              DB state <span className="num text-fg">{job.state}</span>
            </span>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-px border-b border-line bg-line md:grid-cols-5">
          {(
            [
              ["Swap", `${eth(job.amountIn)} ETH → USDC`],
              ["Max fee", `${usdc(job.maxFeeAtomic)} USDC`],
              ["Max slippage", `${job.maxSlippageBps} bps`],
              ["Recipient", job.buyerEvmAddress ? <ExtLink href={links.unichainAddress(job.buyerEvmAddress)}>{shortHex(job.buyerEvmAddress)}</ExtLink> : "—"],
              ["Created", clockTime(job.createdAt)],
            ] as [string, ReactNode][]
          ).map(([k, v]) => (
            <div key={k} className="bg-bg py-3 pr-3">
              <dt className="label">{k}</dt>
              <dd className="num mt-1 text-[13px] text-fg">{v}</dd>
            </div>
          ))}
        </dl>
        {(display.derived || job.state === "FAILED") && (
          <p className={`num mt-4 border px-3 py-2 text-[12.5px] ${kind === "failed" ? "border-fg bg-fg text-black" : "border-dashed border-muted text-muted"}`}>
            {display.detail}
          </p>
        )}
        <Timeline detail={detail} />
      </header>

      <AuctionBoard key={job.id} detail={detail} />
      <QualityPanel detail={detail} />
      <Legs detail={detail} />
      <EventLog detail={detail} />
    </div>
  );
}

/* ─────────────────────────── Timeline ─────────────────────────── */

type NodeKind = "final" | "done" | "current" | "expired" | "failed" | "todo";

function Timeline({ detail }: { detail: Detail }) {
  const { job, display, events } = detail;
  const at = (k: string) => events.find((e) => e.kind === k)?.createdAt ?? null;
  const entered = LIFECYCLE.map((s) => at(STAGE_EVENT[s]));
  const failedIdx = job.state === "FAILED" ? entered.findIndex((t) => !t) : -1;
  const lastEntered = entered.reduce((acc, t, i) => (t ? i : acc), -1);
  const progress = job.state === "COMPLETED" ? 1 : Math.max(0, lastEntered) / (LIFECYCLE.length - 1);
  const steps = entered.map((ts, i) => {
    const prev = [at("created"), ...entered.slice(0, i)].filter(Boolean).at(-1) ?? null;
    return ts && prev ? duration(prev, ts) : "";
  });

  const node = (i: number): { k: NodeKind; note: string } => {
    const ts = entered[i];
    const complete = i === LIFECYCLE.length - 1 ? !!ts : !!entered[i + 1];
    const current = !complete && job.state !== "FAILED" && (ts !== null || (i === 0 && display.stage === "AUCTION"));
    if (i === failedIdx) return { k: "failed", note: `Failed ${clockTime(at("failed"))}` };
    if (current && display.label === "Expired") return { k: "expired", note: "Expired · nothing sent" };
    if (complete && i === LIFECYCLE.length - 1) return { k: "final", note: clockTime(ts) };
    if (complete) return { k: "done", note: clockTime(ts) };
    if (current) return { k: "current", note: display.label };
    return { k: "todo", note: "not reached" };
  };

  const marker = (k: NodeKind) =>
    ({
      final: <span className="flex h-4 w-4 items-center justify-center bg-orange text-[10px] font-bold text-black">✓</span>,
      done: <span className="block h-4 w-4 bg-fg" />,
      current: <span className="block h-4 w-4 border-2 border-orange bg-bg" />,
      expired: <span className="block h-4 w-4 border border-dashed border-muted bg-bg" />,
      failed: <span className="flex h-4 w-4 items-center justify-center bg-fg text-[10px] font-bold text-black">✕</span>,
      todo: <span className="block h-4 w-4 border border-line bg-bg" />,
    })[k];
  const tone = (k: NodeKind) => (k === "current" || k === "final" ? "text-orange" : k === "todo" || k === "expired" ? "text-muted" : "text-fg");

  return (
    <PixelTransition trigger={job.state} cell={4} className="mt-7">
      <ol className="relative hidden grid-cols-6 md:grid" aria-label="Job lifecycle">
        <span aria-hidden className="absolute left-[8.33%] right-[8.33%] top-[7px] h-[2px]" style={bayerFill(0.5, "#5a5852", 2, 1)} />
        <span
          aria-hidden
          className="bx-anim absolute left-[8.33%] top-[7px] h-[2px] bg-orange transition-[width] duration-700 [transition-timing-function:steps(14)]"
          style={{ width: `calc(${progress} * 83.34%)` }}
        />
        {LIFECYCLE.map((stage, i) => {
          const n = node(i);
          return (
            <li key={stage} className="relative flex flex-col items-center text-center" aria-current={n.k === "current" ? "step" : undefined}>
              <span className="relative z-10">{marker(n.k)}</span>
              <span className={`num mt-3 text-[11px] font-semibold uppercase tracking-[0.16em] ${tone(n.k)}`}>
                {n.k === "current" || n.k === "final" ? <GlitchText text={stage} trigger={job.state} /> : stage}
              </span>
              <span className="num mt-1 text-[10.5px] text-muted">{n.note}</span>
              {steps[i] && <span className="num text-[10px] text-muted/80">+{steps[i]}</span>}
            </li>
          );
        })}
      </ol>
      <ol className="relative space-y-4 pl-7 md:hidden" aria-label="Job lifecycle">
        <span aria-hidden className="absolute bottom-2 left-[7px] top-2 w-[2px]" style={bayerFill(0.5, "#5a5852", 2, 1)} />
        {LIFECYCLE.map((stage, i) => {
          const n = node(i);
          return (
            <li key={stage} className="relative">
              <span className="absolute -left-7 top-0.5">{marker(n.k)}</span>
              <div className="flex items-baseline justify-between gap-3">
                <span className={`num text-[11px] font-semibold uppercase tracking-[0.16em] ${tone(n.k)}`}>{stage}</span>
                <span className="num text-right text-[10.5px] text-muted">{n.note}{steps[i] ? ` · +${steps[i]}` : ""}</span>
              </div>
            </li>
          );
        })}
      </ol>
    </PixelTransition>
  );
}

/* ─────────────────────────── Auction ─────────────────────────── */

type Phase = "idle" | "scan" | "resolve";
const GRID = "lg:grid-cols-[52px_minmax(150px,1.3fr)_repeat(5,minmax(84px,1fr))_112px]";

function AuctionBoard({ detail }: { detail: Detail }) {
  const { job, bids, events } = detail;
  const winnerId = job.winningBidId;
  const declines = events.filter((e) => e.kind === "bid_declined").map((e) => e.data as { agentId: string; reason: string });

  // Signature sequence. Plays only when the winner is observed changing (null → bid) or on explicit replay;
  // re-renders from polling never replay it.
  const observed = useChangeCount(winnerId ?? null);
  const [replay, setReplay] = useState(0);
  const run = observed + replay;
  const [phase, setPhase] = useState<Phase>("idle");
  const [reveal, setReveal] = useState(0);
  useEffect(() => {
    if (run === 0 || !winnerId || prefersReducedMotion()) return;
    const t = [
      setTimeout(() => setPhase("scan"), 0),
      setTimeout(() => {
        setPhase("resolve");
        setReveal((r) => r + 1);
      }, 300),
      setTimeout(() => setPhase("idle"), 800),
    ];
    return () => t.forEach(clearTimeout);
  }, [run, winnerId]);

  return (
    <section aria-labelledby="auction-h">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b-4 border-fg pb-3">
        <div>
          <div className="label">
            Reverse auction · {bids.length} bid{bids.length === 1 ? "" : "s"}
            {declines.length ? ` · ${declines.length} declined` : ""}
          </div>
          <h3 id="auction-h" className="display mt-1 text-[clamp(30px,3.6vw,48px)]">The bids</h3>
        </div>
        <div className="sm:text-right">
          <div className="label">Benchmark · V4Quoter @ block {job.benchmarkBlock ?? "—"}</div>
          <div className="display text-[clamp(30px,3.6vw,48px)] text-fg">
            {usdcFixed(job.benchmarkQuoteOut)} <span className="num align-middle text-[13px] text-muted">USDC</span>
          </div>
        </div>
      </div>

      <div className="relative" role="table" aria-label="Bids ranked by score">
        {phase === "scan" && (
          <div aria-hidden className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
            <div className="bx-scanbar" style={bayerFill(0.5, "#F15A24", 4, 2)} />
          </div>
        )}
        <div role="row" className={`label hidden gap-3 border-b border-line py-2 lg:grid ${GRID}`}>
          <span role="columnheader">Rank</span>
          <span role="columnheader">Agent</span>
          <span role="columnheader" className="text-right">Fee</span>
          <span role="columnheader" className="text-right">Expected</span>
          <span role="columnheader" className="text-right" title="Becomes the swap's on-chain amountOutMinimum">Guaranteed min</span>
          <span role="columnheader" className="text-right">Reliability</span>
          <span role="columnheader" className="text-right" title="Risk-adjusted net output, USDC atomic units">Score</span>
          <span role="columnheader">Result</span>
        </div>
        {bids.map((b) => {
          const win = b.id === winnerId;
          const lit = win && phase !== "scan";
          const dim = !win && !!winnerId && phase === "resolve";
          return (
            <div
              key={b.id}
              role="row"
              className={`bx-anim relative grid grid-cols-2 gap-x-3 gap-y-1.5 border-b py-3 transition-opacity duration-200 lg:items-center lg:gap-y-0 ${GRID} ${
                dim ? "opacity-30" : ""
              } ${phase === "scan" ? "border-fg/60" : "border-line"} ${!b.eligible ? "text-muted" : ""}`}
            >
              {win && (
                <PixelTransition trigger={reveal} cell={4} className={`absolute inset-y-0 -left-2 -right-2 bg-orange ${lit ? "" : "opacity-0"}`}>
                  {null}
                </PixelTransition>
              )}
              <span role="cell" className={`display relative text-[34px] lg:text-[30px] ${lit ? "text-black" : ""}`}>{b.rank ?? "—"}</span>
              <span role="cell" className="relative flex items-center justify-end gap-2 lg:justify-start">
                <span className={`display text-[26px] ${lit ? "text-black" : ""}`}>{agentName(b.agentId)}</span>
                <Stamp tone={lit ? "black" : "dashed"}>sim</Stamp>
              </span>
              <Num lit={lit} label="Fee (USDC)">{usdcFixed(b.feeAtomic)}</Num>
              <Num lit={lit} label="Expected out">{usdcFixed(b.expectedAmountOut)}</Num>
              <Num lit={lit} label="Guaranteed min" strong>{usdcFixed(b.minAmountOut)}</Num>
              <Num lit={lit} label="Reliability">{(b.reliabilityBps / 100).toFixed(1)}%</Num>
              <Num lit={lit} label="Score">{b.score ? Number(b.score).toLocaleString("en-US") : "—"}</Num>
              <span role="cell" className="relative col-span-2 mt-1 lg:col-span-1 lg:mt-0">
                {win ? (
                  <Stamp tone={lit ? "black" : "outline"}>
                    <GlitchText text="Winner" trigger={reveal} />
                  </Stamp>
                ) : b.eligible ? (
                  <Stamp tone="outline">Eligible</Stamp>
                ) : (
                  <span className="flex flex-col gap-1">
                    <Stamp tone="dashed">Ineligible</Stamp>
                    <span className="num text-[10.5px] text-muted">{b.ineligibleReasons.join("; ")}</span>
                  </span>
                )}
              </span>
            </div>
          );
        })}
        {declines.map((d, i) => (
          <div key={`d${i}`} role="row" className="num grid grid-cols-[52px_1fr] gap-3 border-b border-line py-3 text-[12px] text-muted">
            <span role="cell">—</span>
            <span role="cell">
              <span className="display mr-2 text-[22px] text-muted">{agentName(d.agentId)}</span>declined: {d.reason}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <p className="num max-w-[80ch] border-l-2 border-orange pl-3 text-[11.5px] leading-relaxed text-muted">
          score = ((expected − fee) + (guaranteed − fee)) ÷ 2 × reliability · ties → lower fee, higher reliability, agent id ·
          eligible only if fee ≤ max fee and guarantee ≥ benchmark × (1 − max slippage) · the winner&apos;s guarantee becomes the on-chain amountOutMinimum
        </p>
        {winnerId && (
          <button
            type="button"
            onClick={() => setReplay((r) => r + 1)}
            className="label border border-line px-3 py-2 text-fg transition-colors hover:border-orange hover:text-orange"
          >
            ▶ Replay selection
          </button>
        )}
      </div>
    </section>
  );
}

function Num({ children, lit, label, strong = false }: { children: ReactNode; lit: boolean; label: string; strong?: boolean }) {
  return (
    <span role="cell" className="relative col-span-2 flex items-baseline justify-between gap-2 lg:col-span-1 lg:block lg:text-right">
      <span className={`label lg:hidden ${lit ? "text-black/70" : ""}`}>{label}</span>
      <span className={`num text-[13.5px] ${strong ? "font-semibold" : ""} ${lit ? "text-black" : ""}`}>{children}</span>
    </span>
  );
}

/* ─────────────────────────── Execution quality ─────────────────────────── */

function QualityPanel({ detail }: { detail: Detail }) {
  const v = detail.verifications.at(-1) ?? null;
  if (!v) {
    return (
      <section aria-labelledby="quality-h">
        <SubHead id="quality-h" kicker="Execution quality" title="Not measured" />
        <p className="label normal-case tracking-[0.04em]">No execution exists for this job, so there is nothing to measure. No transaction was sent.</p>
      </section>
    );
  }
  const pts = [
    { key: "min", label: "Guaranteed minimum", value: v.minOut },
    { key: "bench", label: "Benchmark · quote @ N−1", value: v.benchmark_out },
    { key: "actual", label: "Actual delivered", value: v.delivered },
    { key: "ideal", label: "No-impact reference", value: v.midPriceIdealOut },
  ].filter((p): p is { key: string; label: string; value: string } => !!p.value);
  const nums = pts.map((p) => Number(p.value));
  const lo0 = Math.min(...nums);
  const hi0 = Math.max(...nums);
  const pad = Math.max((hi0 - lo0) * 0.16, 1);
  const lo = lo0 - pad;
  const hi = hi0 + pad;
  const pos = (n: number) => `${((n - lo) / (hi - lo)) * 100}%`;
  const bench = v.benchmark_out ? BigInt(v.benchmark_out) : null;
  const delta = (val: string) => (bench ? Number(((BigInt(val) - bench) * 100_000n) / bench) / 10 : null);
  const at = (k: string) => pts.find((p) => p.key === k);

  return (
    <section aria-labelledby="quality-h">
      <SubHead
        id="quality-h"
        kicker="Independent verification · receipt vs reproducible benchmark"
        title="Execution quality"
        aside={<Stamp tone={v.pass ? "cream" : "outline"}>{v.pass ? "✓ Verified · pass" : "✕ Verification fail"}</Stamp>}
      />
      <figure className="border border-line p-4 sm:p-6">
        <figcaption className="sr-only">{pts.map((p) => `${p.label} ${usdcFixed(p.value)} USDC`).join("; ")}</figcaption>
        <div className="relative h-20" aria-hidden>
          {at("min") && <span className="absolute top-[34px] h-3" style={{ left: pos(Number(at("min")!.value)), right: 0, ...bayerFill(0.35, "#F1EEE5", 4, 1) }} />}
          <span className="absolute inset-x-0 top-[40px] h-px bg-fg/50" />
          {at("ideal") && <Mark left={pos(Number(at("ideal")!.value))} kind="ideal" />}
          {at("min") && <Mark left={pos(Number(at("min")!.value))} kind="min" />}
          {at("bench") && <Mark left={pos(Number(at("bench")!.value))} kind="bench" />}
          {at("actual") && <Mark left={pos(Number(at("actual")!.value))} kind="actual" />}
          <span className="num absolute bottom-0 left-0 text-[10px] text-muted">{(lo / 1e6).toFixed(6)}</span>
          <span className="num absolute bottom-0 right-0 text-[10px] text-muted">{(hi / 1e6).toFixed(6)}</span>
        </div>
        <table className="mt-4 w-full text-left">
          <thead>
            <tr className="label">
              <th className="py-1 font-normal">Measure</th>
              <th className="py-1 text-right font-normal">USDC</th>
              <th className="hidden py-1 text-right font-normal sm:table-cell">Δ vs benchmark</th>
            </tr>
          </thead>
          <tbody>
            {pts.map((p) => {
              const d = delta(p.value);
              return (
                <tr key={p.key} className={`border-t border-line ${p.key === "actual" ? "text-orange" : "text-fg"}`}>
                  <td className="py-2 text-[13px]">
                    <span className="inline-flex items-center gap-2">
                      <Glyph kind={p.key} />
                      {p.label}
                    </span>
                  </td>
                  <td className="num py-2 text-right text-[13.5px]">{usdcFixed(p.value)}</td>
                  <td className="num hidden py-2 text-right text-[12px] text-muted sm:table-cell">{d === null ? "—" : `${d > 0 ? "+" : ""}${d.toFixed(1)} bps`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </figure>
      <dl className="grid grid-cols-2 border-x border-b border-line md:grid-cols-4">
        {[
          ["Shortfall vs benchmark", `${v.shortfall_bps ?? "—"} bps`],
          ["Price impact", `${v.price_impact_bps ?? "—"} bps`],
          ["Gas used", v.gasUsed ? Number(v.gasUsed).toLocaleString("en-US") : "—"],
          ["Gas cost · L2 + L1", `${eth(v.total_fee_wei, 12)} ETH`],
        ].map(([k, val], i) => (
          <div key={k} className={`p-4 ${i % 2 ? "border-l border-line" : ""} ${i >= 2 ? "border-t border-line md:border-t-0" : ""} ${i === 2 ? "md:border-l" : ""}`}>
            <dt className="label">{k}</dt>
            <dd className="num mt-1 break-words text-[15px] text-fg">{val}</dd>
          </div>
        ))}
      </dl>
      {!v.pass && <p className="num mt-3 border border-fg bg-fg px-3 py-2 text-[12.5px] text-black">{v.reasons.join("; ")}</p>}
    </section>
  );
}

function Mark({ left, kind }: { left: string; kind: string }) {
  return (
    <span className="absolute top-0 -translate-x-1/2" style={{ left }}>
      {kind === "min" && <span className="absolute left-1/2 top-[18px] block h-11 w-[2px] -translate-x-1/2 bg-fg" />}
      {kind === "ideal" && <span className="absolute left-1/2 top-[26px] block h-7 w-px -translate-x-1/2 bg-muted" />}
      {kind === "bench" && <span className="absolute left-1/2 top-[34px] block h-3 w-3 -translate-x-1/2 rotate-45 border-2 border-fg bg-bg" />}
      {kind === "actual" && (
        <>
          <span className="absolute left-1/2 top-[33px] block h-3.5 w-3.5 -translate-x-1/2 bg-orange" />
          <span className="num absolute left-1/2 top-0 -translate-x-1/2 whitespace-nowrap bg-orange px-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-black">actual</span>
        </>
      )}
    </span>
  );
}

function Glyph({ kind }: { kind: string }) {
  if (kind === "min") return <span aria-hidden className="block h-3 w-[2px] bg-fg" />;
  if (kind === "bench") return <span aria-hidden className="block h-2.5 w-2.5 rotate-45 border-2 border-fg" />;
  if (kind === "actual") return <span aria-hidden className="block h-3 w-3 bg-orange" />;
  return <span aria-hidden className="block h-3 w-px bg-muted" />;
}

/* ─────────────────────────── Two legs ─────────────────────────── */

function Legs({ detail }: { detail: Detail }) {
  const x = detail.execution as Record<string, unknown> | null;
  const v = detail.verifications.at(-1) ?? null;
  const s = (detail.settlements.find((r) => r.status === "CONFIRMED") ?? detail.settlements.at(-1) ?? null) as Record<string, unknown> | null;
  const tx = x?.tx_hash ? String(x.tx_hash) : null;
  const winner = detail.bids.find((b) => b.id === detail.job.winningBidId);
  const link = bayerFill(v?.pass ? 0.75 : 0.25, v?.pass ? "#F15A24" : "#5a5852", 4, 1);

  return (
    <section aria-labelledby="legs-h">
      <SubHead id="legs-h" kicker="Two chains · two transactions · linked by verification" title="Execution → settlement" />
      <div className="grid border border-line lg:grid-cols-[1fr_132px_1fr]">
        <Leg n="01" title="Execution" chain="Unichain Sepolia · chain 1301" status={!x ? "Not sent" : String(x.status)} ok={x?.status === "MINED"}>
          {!x ? (
            <p className="label normal-case tracking-[0.04em]">No execution was attempted; no transaction was sent.</p>
          ) : (
            <dl>
              <KV label="Tx hash">{tx ? <ExtLink href={links.unichainTx(tx)}>{tx}</ExtLink> : "not sent"}</KV>
              <KV label="Block">{x.block_number ? String(x.block_number) : "—"}</KV>
              <KV label="Swap">{eth(String(x.amount_in))} ETH → {v?.delivered ? `${usdcFixed(v.delivered)} USDC` : "…"}</KV>
              <KV label="From · fronts principal">
                <span>
                  {winner ? `${agentName(winner.agentId)} ` : ""}
                  <ExtLink href={links.unichainAddress(String(x.executor))}>{shortHex(String(x.executor))}</ExtLink>
                </span>
              </KV>
              <KV label="To · buyer"><ExtLink href={links.unichainAddress(String(x.recipient))}>{shortHex(String(x.recipient))}</ExtLink></KV>
              <KV label="On-chain minimum">{usdcFixed(String(x.min_amount_out))} USDC</KV>
            </dl>
          )}
        </Leg>

        <div className="relative flex items-center gap-3 border-y border-line px-4 py-4 lg:flex-col lg:justify-center lg:border-x lg:border-y-0 lg:px-0 lg:py-6">
          <span aria-hidden className="h-3 flex-1 lg:h-auto lg:w-3 lg:flex-1" style={link} />
          <div className="shrink-0 text-center">
            <div className={`display text-[22px] ${v?.pass ? "text-orange" : "text-muted"}`}>{v?.pass ? "Verified" : v ? "Failed" : "Awaiting"}</div>
            <div className="label mt-1">then paid</div>
            <div className="label mt-2 text-[9.5px]">sequential<br className="hidden lg:block" /> · not atomic</div>
          </div>
          <span aria-hidden className="h-3 flex-1 lg:h-auto lg:w-3 lg:flex-1" style={link} />
        </div>

        <Leg
          n="02"
          title="Settlement"
          chain="Hedera testnet · x402 v2"
          status={!s ? (detail.job.state === "SETTLING" ? "Awaiting payment" : "Not requested") : String(s.status)}
          ok={s?.status === "CONFIRMED"}
        >
          {!s ? (
            <p className="label normal-case tracking-[0.04em]">
              {detail.job.state === "SETTLING"
                ? "Execution verified; the buyer agent's x402 payment has not been made yet."
                : "No payment was requested: x402 payment is requested only after verification passes."}
            </p>
          ) : (
            <dl>
              <KV label="Tx id">
                {s.consensus_timestamp ? <ExtLink href={links.hashscanTx(String(s.consensus_timestamp))}>{String(s.transaction_id)}</ExtLink> : String(s.transaction_id ?? "—")}
              </KV>
              <KV label="Ledger result">{s.ledger_result ? String(s.ledger_result) : "unconfirmed"}</KV>
              <KV label="Execution fee" strong><span className="text-orange">{usdcFixed(String(s.amount_atomic))} USDC</span></KV>
              <KV label="From · buyer agent">{s.payer ? <ExtLink href={links.hashscanAccount(String(s.payer))}>{String(s.payer)}</ExtLink> : "—"}</KV>
              <KV label="To · winning agent"><ExtLink href={links.hashscanAccount(String(s.pay_to))}>{String(s.pay_to)}</ExtLink></KV>
              <KV label="Token">USDC {String(s.asset)}</KV>
              <KV label="Consensus">{s.consensus_timestamp ? clockTime(new Date(Number(String(s.consensus_timestamp)) * 1000).toISOString()) : "—"}</KV>
              <KV label="Facilitator">{String(s.facilitator).replace(/^https?:\/\//, "")}</KV>
            </dl>
          )}
          <p className="label mt-3 normal-case tracking-[0.04em]">Fee only. The principal fronted in leg 01 is not reimbursed in this build.</p>
        </Leg>
      </div>
    </section>
  );
}

function Leg({ n, title, chain, status, ok, children }: { n: string; title: string; chain: string; status: string; ok: boolean; children: ReactNode }) {
  return (
    <article className="min-w-0 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="label">Leg {n} · {chain}</div>
          <h4 className="display mt-1 text-[34px] text-fg">{title}</h4>
        </div>
        <Stamp tone={ok ? "cream" : "dashed"}>{ok ? `✓ ${status}` : status}</Stamp>
      </div>
      <div className="mt-3">{children}</div>
    </article>
  );
}

/* ─────────────────────────── Event log ─────────────────────────── */

function EventLog({ detail }: { detail: Detail }) {
  return (
    <section aria-labelledby="log-h">
      <SubHead id="log-h" kicker={`${detail.events.length} events · append-only`} title="Event log" />
      <ol className="num divide-y divide-line border-y border-line text-[12px]">
        {detail.events.map((e) => (
          <li key={e.id} className="grid grid-cols-[64px_1fr] gap-3 py-2 sm:grid-cols-[80px_170px_1fr]">
            <span className="text-muted">{clockTime(e.createdAt).replace(" UTC", "")}</span>
            <span className="hidden text-muted sm:block">{e.toState ? `${e.fromState ?? "∅"} → ${e.toState}` : "·"}</span>
            <span className="min-w-0 break-words text-fg/90">{describe(e.kind, e.data as Record<string, unknown> | null)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function SubHead({ id, kicker, title, aside }: { id: string; kicker: string; title: string; aside?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3 border-b-4 border-fg pb-3">
      <div>
        <div className="label">{kicker}</div>
        <h3 id={id} className="display mt-1 text-[clamp(30px,3.6vw,48px)]">{title}</h3>
      </div>
      {aside}
    </div>
  );
}

function describe(kind: string, d: Record<string, unknown> | null): string {
  const g = (k: string) => (d && d[k] !== undefined && d[k] !== null ? String(d[k]) : "");
  switch (kind) {
    case "created": return "Swap request created";
    case "auction_opened": return `Auction opened · benchmark ${usdcFixed(g("benchmarkQuoteOut"))} USDC @ block ${g("benchmarkBlock")}`;
    case "bid_submitted":
      return `Bid · ${agentName(g("agentId"))} · fee ${usdcFixed(g("feeAtomic"))} · guarantee ${usdcFixed(g("minAmountOut"))}${d?.eligible ? ` · rank ${g("rank")}` : " · ineligible"}`;
    case "bid_declined": return `${agentName(g("agentId"))} declined: ${g("reason")}`;
    case "winner_selected": return `Winner · ${agentName(g("agentId"))} (rank ${g("rank")}) · authorized by ${g("authorizedBy")}`;
    case "execution_started": return `${agentName(g("agentId"))} started execution`;
    case "tx_submitted": return `Swap submitted · ${shortHex(g("txHash"), 10, 6)}`;
    case "tx_mined": return `Swap mined · block ${g("blockNumber")}`;
    case "verified": return `Verification ${d?.pass ? "PASS" : "FAIL"} · delivered ${usdcFixed(g("delivered"))} USDC · shortfall ${g("shortfallBps")} bps`;
    case "settlement_submitted": return `x402 settled by facilitator · ${g("transactionId")}`;
    case "settled": return `Ledger confirmed on Hedera · ${usdcFixed(g("amountAtomic"))} USDC → ${g("payTo")}`;
    case "settlement_failed": return `Settlement attempt failed (${g("fault")}): ${g("reason")}`;
    case "settlement_confirmation_pending": return "Settlement submitted; ledger confirmation pending";
    case "receipt_pending": return "Swap submitted; receipt pending reconciliation";
    case "verification_error": return `Verifier error (retryable, infra): ${g("reason")}`;
    case "failed": return `Job failed (${g("fault")}): ${g("reason")}`;
    default: return kind;
  }
}
