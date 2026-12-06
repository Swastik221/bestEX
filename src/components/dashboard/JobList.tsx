import type { DashboardData } from "@/lib/dashboard/data";
import { eth, timeAgo, usdc } from "@/lib/format";
import { StateMark, agentName, stateKind } from "./ui";

type Job = DashboardData["jobs"][number];

/** Job ledger: a vertical list on desktop, a horizontal strip on small screens. */
export function JobList({ jobs, selectedId, onSelect, now }: { jobs: Job[]; selectedId: string | null; onSelect: (id: string) => void; now: number }) {
  if (jobs.length === 0) return <p className="label py-6">No jobs yet.</p>;
  return (
    <ul className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-2 xl:mx-0 xl:flex-col xl:gap-0 xl:overflow-visible xl:px-0 xl:pb-0" aria-label="Jobs">
      {jobs.map((j) => {
        const active = j.id === selectedId;
        const kind = stateKind(j.display);
        const quiet = kind === "expired" || kind === "closed";
        return (
          <li key={j.id} className="min-w-[250px] xl:min-w-0">
            <button
              type="button"
              onClick={() => onSelect(j.id)}
              aria-current={active ? "true" : undefined}
              className={`group relative w-full border px-3 py-3 text-left transition-colors xl:border-x-0 xl:border-t-0 xl:px-0 xl:py-4 ${
                active ? "border-orange xl:border-b-line" : "border-line hover:border-fg/50 xl:hover:border-b-line"
              }`}
            >
              {active && <span aria-hidden className="absolute -left-4 top-0 hidden h-full w-1 bg-orange xl:block" />}
              <div className="flex items-start justify-between gap-3">
                <span className={`display text-[26px] ${quiet ? "text-muted" : "text-fg"} ${active ? "xl:text-orange" : ""}`}>
                  {eth(j.amountIn)} ETH
                </span>
                <span className="num pt-1 text-[10.5px] text-muted">{timeAgo(j.createdAt, now)}</span>
              </div>
              <div className="mt-1">
                <StateMark display={j.display} compact />
              </div>
              <div className="num mt-2 flex items-center justify-between gap-2 text-[11px] text-muted">
                <span>#{j.id.slice(0, 8)} · db {j.state.toLowerCase()}</span>
                <span className="text-fg/80">{j.winner ? `${agentName(j.winner.agentId)} · ${usdc(j.winner.feeAtomic)}` : "no winner"}</span>
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
