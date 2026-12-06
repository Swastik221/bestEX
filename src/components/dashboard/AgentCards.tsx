import type { DashboardData } from "@/lib/dashboard/data";
import type { Field } from "@/lib/dither/core";
import { atlasEmblem, orionEmblem, vegaEmblem } from "@/lib/dither/scenes";
import { eth, links, shortHex, usdc } from "@/lib/format";
import { DitherOverlay, bayerFill } from "../fx/Dither";
import { DitherImage } from "../fx/DitherImage";
import { FlashOnChange, MotionReveal } from "../fx/Motion";
import { ExtLink, KV, Stamp, agentIndex } from "./ui";

type Agent = DashboardData["agents"][number];
const EMBLEM: Record<string, Field> = { "agent-1": atlasEmblem, "agent-2": vegaEmblem, "agent-3": orionEmblem };

export function AgentCards({ agents, selectedAgentId, selectedJobId }: { agents: Agent[]; selectedAgentId: string | null; selectedJobId: string | null }) {
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      {agents.map((a, i) => (
        <MotionReveal key={a.id} i={i} delay={480}>
          <AgentCard agent={a} selected={a.id === selectedAgentId} jobId={selectedJobId} />
        </MotionReveal>
      ))}
    </div>
  );
}

function AgentCard({ agent: a, selected, jobId }: { agent: Agent; selected: boolean; jobId: string | null }) {
  const s = a.stats;
  const rel = s.reliabilityBps / 100;
  return (
    <article
      className={`group relative flex h-full flex-col border bg-bg transition-colors duration-300 ${selected ? "border-orange" : "border-line hover:border-fg/60"}`}
      aria-label={`${a.name}${selected ? ", winning agent of the selected job" : ""}`}
    >
      {selected && (
        <div className="num flex items-center justify-between bg-orange px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-black">
          <span>Selected · winning agent</span>
          {jobId && <span>Job #{jobId.slice(0, 8)}</span>}
        </div>
      )}

      <div className="flex items-center justify-between px-4 pt-3">
        <span className="label text-fg">{agentIndex(a.id)}</span>
        <Stamp tone="dashed" title="Bids come from a deterministic pricing rule, not an autonomous model. Wallets, swaps and payments are real.">
          Simulated strategy
        </Stamp>
      </div>

      {/* Emblem: Floyd–Steinberg 1-bit; hover thickens the ordered-dither veil. */}
      <div className="relative mx-4 mt-3 aspect-[16/9] overflow-hidden border border-line bg-black">
        <DitherImage field={EMBLEM[a.id]} mode="fs" pixel={2} ink={selected ? "#F15A24" : "#F1EEE5"} className="absolute inset-0 transition-transform duration-500 group-hover:translate-x-1" />
        <DitherOverlay level={0} hoverLevel={0.25} n={4} ink="#090909" scale={2} />
        <span className="num absolute bottom-2 left-2 bg-black px-1 text-[10px] uppercase tracking-[0.14em] text-muted">fig. {a.id.replace("agent-", "")}</span>
      </div>

      <div className="flex items-end justify-between gap-3 px-4 pt-4">
        <div className="min-w-0">
          <h3 className={`display text-[52px] ${selected ? "text-orange" : "text-fg"}`}>{a.name}</h3>
          <p className="mt-1 text-[13px] text-muted">{a.tagline}</p>
        </div>
        <div className="shrink-0 text-right">
          <div className="display text-[40px] text-fg">
            <FlashOnChange value={rel}>{rel.toFixed(1)}</FlashOnChange>
            <span className="num text-[14px] text-muted">%</span>
          </div>
          <div className="label">reliability</div>
        </div>
      </div>

      <div className="px-4 pt-3">
        <div
          className="relative h-2 w-full border border-line"
          style={bayerFill(0.25, "#33312E", 4, 1)}
          role="meter"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={rel}
          aria-label={`${a.name} reliability ${rel.toFixed(1)} percent`}
        >
          <div className={`h-full ${selected ? "bg-orange" : "bg-fg"}`} style={{ width: `${rel}%` }} />
        </div>
        <p className="label mt-2 normal-case tracking-[0.04em]">
          Rule: <span className="num text-fg">{usdc(a.baseFeeAtomic)} USDC + {a.feeBps} bps</span> fee · guarantee <span className="num text-fg">−{a.slippageBps} bps</span>
        </p>
      </div>

      <div className="mt-4 grid flex-1 gap-0 border-t border-line sm:grid-cols-2 lg:grid-cols-1">
        <section className="px-4 py-3 sm:border-r sm:border-line lg:border-r-0" aria-label="Live wallets">
          <h4 className="label mb-1 flex items-center gap-2 text-fg">
            <span aria-hidden className="block h-1.5 w-1.5 bg-fg" />Live wallets · on-chain now
          </h4>
          <dl>
            <KV label="Unichain ETH">
              {a.inventoryWei === null ? "unavailable" : <FlashOnChange value={a.inventoryWei}>{eth(a.inventoryWei, 6)}</FlashOnChange>}
            </KV>
            <KV label="Hedera USDC">
              <span title="Live wallet balance. May include payments outside BestEx jobs, e.g. x402 integration proof runs.">
                {a.hederaUsdcAtomic === null ? "unavailable" : <FlashOnChange value={a.hederaUsdcAtomic}>{usdc(a.hederaUsdcAtomic)}</FlashOnChange>}
              </span>
            </KV>
            <KV label="Exec wallet"><ExtLink href={links.unichainAddress(a.evmAddress)}>{shortHex(a.evmAddress)}</ExtLink></KV>
            <KV label="Fee account"><ExtLink href={links.hashscanAccount(a.hederaAccount)}>{a.hederaAccount}</ExtLink></KV>
          </dl>
        </section>
        <section className="border-t border-line px-4 py-3 sm:border-t-0 lg:border-t" aria-label="BestEx record">
          <h4 className="label mb-1 flex items-center gap-2 text-fg">
            <span aria-hidden className="block h-1.5 w-1.5 border border-fg" />BestEx record · verified history
          </h4>
          <dl>
            <KV label="Jobs won"><FlashOnChange value={s.wins}>{s.wins}</FlashOnChange></KV>
            <KV label="Verified">
              <FlashOnChange value={s.successes}>{s.successes}</FlashOnChange>
              {s.agentFaults > 0 && <span className="text-orange"> · {s.agentFaults} fault</span>}
              {s.infraFaults > 0 && <span className="text-muted"> · {s.infraFaults} infra (unscored)</span>}
            </KV>
            <KV label="Avg shortfall">{s.avgShortfallBps === null ? "—" : `${s.avgShortfallBps.toFixed(1)} bps`}</KV>
            <KV label="Fees earned" strong>
              <FlashOnChange value={s.feesEarnedAtomic}>
                <span className={selected ? "text-orange" : ""}>{usdc(s.feesEarnedAtomic)} USDC</span>
              </FlashOnChange>
            </KV>
          </dl>
        </section>
      </div>
    </article>
  );
}
