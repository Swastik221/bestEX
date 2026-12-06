"use client";

import { useEffect, useState } from "react";
import type { DashboardData } from "@/lib/dashboard/data";
import type { JobDetail as Detail } from "@/lib/jobs/view";
import { links, shortHex, usdc } from "@/lib/format";
import { ScanlineOverlay } from "../fx/Motion";
import { AgentCards } from "./AgentCards";
import { Colophon } from "./Colophon";
import { CreateSwapRequest } from "./CreateSwapRequest";
import { ExecutionControls } from "./ExecutionControls";
import { Hero } from "./Hero";
import { JobDetail } from "./JobDetail";
import { JobList } from "./JobList";
import { Masthead } from "./Masthead";
import { Overview } from "./Overview";
import { Principles } from "./Principles";
import { ExtLink, SectionHead } from "./ui";

const POLL_MS = 8_000;

/** Polls a read-only JSON endpoint; keeps the last good payload if a poll fails. Bump `refreshKey` to reload now. */
function usePoll<T>(url: string | null, refreshKey = 0) {
  const [state, setState] = useState<{ data: T | null; error: string | null; at: number | null }>({ data: null, error: null, at: null });
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    const ctrl = new AbortController();
    const load = async () => {
      try {
        const res = await fetch(url, { cache: "no-store", signal: ctrl.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as T;
        if (!cancelled) setState({ data, error: null, at: Date.now() });
      } catch (err) {
        if (!cancelled && !ctrl.signal.aborted) setState((s) => ({ ...s, error: err instanceof Error ? err.message : String(err) }));
      }
    };
    load();
    const id = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      ctrl.abort();
      clearInterval(id);
    };
  }, [url, refreshKey]);
  return state;
}

/** Wall clock for relative times. Starts at 0 (rendered as "—") so prerendering never reads the clock. */
function useNow(ms = 1_000) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, ms);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [ms]);
  return now;
}

export function Dashboard() {
  const now = useNow();
  const [refreshKey, setRefreshKey] = useState(0);
  const refresh = () => setRefreshKey((k) => k + 1);
  // Operator token: memory only (never persisted, never rendered back).
  const [operatorToken, setOperatorToken] = useState("");
  const dash = usePoll<DashboardData>("/api/dashboard", refreshKey);
  const [picked, setPicked] = useState<string | null>(null);
  const jobs = dash.data?.jobs ?? [];
  const selectedId = picked ?? jobs.find((j) => j.state === "COMPLETED")?.id ?? jobs[0]?.id ?? null;
  const selectedJob = jobs.find((j) => j.id === selectedId) ?? null;
  const detail = usePoll<Detail>(selectedId ? `/api/jobs/${selectedId}` : null, refreshKey);

  const revealJob = (jobId: string) => {
    setPicked(jobId);
    refresh();
    setTimeout(() => document.getElementById("jobs")?.scrollIntoView({ behavior: "smooth", block: "start" }), 700);
  };
  const d = dash.data;

  return (
    <>
      <ScanlineOverlay />
      <a href="#jobs" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[70] focus:bg-orange focus:px-3 focus:py-2 focus:text-black">
        Skip to jobs
      </a>
      <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10">
        <Masthead updatedAt={dash.at} error={dash.error} now={now} />
        <Hero />
        {d ? <Overview data={d} /> : <Pending error={dash.error} />}
      </div>

      <Principles />

      {d && (
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10">
          <section className="mt-14" aria-labelledby="agents-h">
            <SectionHead
              index="03"
              kicker="Agent marketplace"
              title={<span id="agents-h">The agents</span>}
              aside={<BuyerNote buyer={d.buyer} />}
            />
            <AgentCards agents={d.agents} selectedAgentId={selectedJob?.winner?.agentId ?? null} selectedJobId={selectedJob?.winner ? selectedId : null} />
          </section>

          <section id="request" className="mt-20 scroll-mt-6" aria-labelledby="request-h">
            <SectionHead index="04" kicker="Request execution" title={<span id="request-h">New swap request</span>} />
            <CreateSwapRequest demoBuyerAddress={d.buyer.evmAddress} token={operatorToken} onTokenChange={setOperatorToken} onCreated={revealJob} />
          </section>

          <section id="jobs" className="mt-20 scroll-mt-6" aria-labelledby="ledger-h">
            <SectionHead index="05" kicker="Execution ledger" title={<span id="ledger-h">Jobs</span>} aside={<span className="label num">{jobs.length} recorded</span>} />
            <div className="grid gap-8 xl:grid-cols-[300px_minmax(0,1fr)] xl:gap-12">
              <nav aria-label="Job history" className="min-w-0 xl:sticky xl:top-6 xl:self-start">
                <div className="label mb-2">History · newest first</div>
                <JobList jobs={jobs} selectedId={selectedId} onSelect={setPicked} now={now} />
              </nav>
              <div className="min-w-0">
                {detail.data && detail.data.job?.id === selectedId ? (
                  <>
                    <ExecutionControls key={detail.data.job.id} detail={detail.data} token={operatorToken} onUpdated={refresh} />
                    <JobDetail detail={detail.data} />
                  </>
                ) : (
                  <p className="label py-10">{selectedId ? "Loading job…" : "No jobs yet."}</p>
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      <Colophon />
    </>
  );
}

function BuyerNote({ buyer }: { buyer: DashboardData["buyer"] }) {
  return (
    <div className="label hidden max-w-[360px] text-right normal-case tracking-[0.04em] md:block">
      Buyer agent receives at <ExtLink href={links.unichainAddress(buyer.evmAddress)}>{shortHex(buyer.evmAddress)}</ExtLink>
      {buyer.usdcUnichainAtomic !== null && <> · <span className="num text-fg">{usdc(buyer.usdcUnichainAtomic)} USDC</span></>}
      {buyer.hederaAccount && (
        <>
          <br />
          pays fees from <ExtLink href={links.hashscanAccount(buyer.hederaAccount)}>{buyer.hederaAccount}</ExtLink>
          {buyer.usdcHederaAtomic !== null && <> · <span className="num text-fg">{usdc(buyer.usdcHederaAtomic)} USDC</span></>}
        </>
      )}
    </div>
  );
}

function Pending({ error }: { error: string | null }) {
  return <p className="label border-b border-line py-8">{error ? `Live data unavailable (${error}). Retrying…` : "Loading live market data…"}</p>;
}
