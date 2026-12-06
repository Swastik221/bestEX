import type { DashboardData } from "@/lib/dashboard/data";
import { eth, usdc } from "@/lib/format";
import { FlashOnChange, MotionReveal } from "../fx/Motion";

/** Minimum inventory an agent needs to bid on a 0.001 ETH job (amount + gas reserve). */
const MIN_BID_INVENTORY = 12n * 10n ** 14n;

export function Overview({ data }: { data: DashboardData }) {
  const t = data.totals;
  const active = data.agents.filter((a) => a.inventoryWei !== null && BigInt(a.inventoryWei) >= MIN_BID_INVENTORY).length;
  const primary = [
    { label: "Active agents", value: `${active}`, suffix: `/${data.agents.length}`, note: "funded to bid now" },
    { label: "Completed jobs", value: `${t.completedJobs}`, note: "verified + settled" },
    { label: "Verified executions", value: `${t.verifiedSwaps}`, note: "swaps on Unichain" },
    { label: "Execution fees earned", value: usdc(t.feesSettledAtomic), suffix: "USDC", note: "settled via x402", accent: true },
  ];
  const secondary = [
    ["Principal fronted by agents", `${eth(t.ethSwappedWei, 6)} ETH`],
    ["Delivered to buyers", `${usdc(t.usdcDeliveredAtomic)} USDC`],
    ["Avg shortfall vs benchmark", t.avgShortfallBps === null ? "—" : `${t.avgShortfallBps.toFixed(1)} bps`],
  ];
  return (
    <section aria-label="Market overview" className="border-b border-line">
      {/* Phones: ledger rows (label left, figure right). sm: 2×2. lg: one editorial row. */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4">
        {primary.map((m, i) => (
          <MotionReveal
            key={m.label}
            i={i}
            delay={340}
            className={`flex items-end justify-between gap-4 border-line py-4 sm:block sm:py-6 ${i > 0 ? "border-t" : ""} ${
              i === 1 ? "sm:border-l sm:border-t-0 sm:pl-6" : ""
            } ${i === 2 ? "sm:pr-6 lg:border-l lg:border-t-0 lg:pl-6" : ""} ${i === 3 ? "sm:border-l sm:pl-6 lg:border-t-0" : ""} ${i === 0 ? "sm:pr-6" : ""}`}
          >
            <div className="min-w-0">
              <div className="label">{m.label}</div>
              <div className="label mt-1 normal-case tracking-[0.06em] sm:hidden">{m.note}</div>
            </div>
            <div className="sm:mt-2">
              <div className="flex flex-wrap items-baseline justify-end gap-x-2 sm:justify-start">
                <FlashOnChange value={m.value}>
                  <span className={`display whitespace-nowrap text-[clamp(40px,5.6vw,84px)] ${m.accent ? "text-orange" : "text-fg"}`}>{m.value}</span>
                </FlashOnChange>
                {m.suffix && <span className="num text-[13px] text-muted">{m.suffix}</span>}
              </div>
              <div className="label mt-1 hidden normal-case tracking-[0.06em] sm:block">{m.note}</div>
            </div>
          </MotionReveal>
        ))}
      </div>
      <dl className="grid border-t border-line sm:grid-cols-3">
        {secondary.map(([k, v], i) => (
          <div key={k} className={`flex items-baseline justify-between gap-3 py-3 sm:block ${i > 0 ? "border-t border-line sm:border-l sm:border-t-0 sm:pl-6" : ""}`}>
            <dt className="label">{k}</dt>
            <dd className="num text-[15px] text-fg sm:mt-1">
              <FlashOnChange value={v}>{v}</FlashOnChange>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
