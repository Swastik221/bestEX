/**
 * Reputation from verified history only.
 *   successes    = executions that passed independent verification
 *   agentFaults  = won jobs that FAILED with fault 'agent' (reverted, unverifiable, below guarantee)
 *   infraFaults  = failures caused by RPC/facilitator/mirror-node problems — reported, never scored
 */
import type { Client } from "@libsql/client";
import { AGENT_IDS } from "../agents/registry";
import { reliabilityBps, type AgentHistory } from "./scoring";

export type AgentStats = AgentHistory & {
  agentId: string;
  wins: number;
  infraFaults: number;
  reliabilityBps: number;
  feesEarnedAtomic: string;
  lastJobAt: string | null;
};

export async function getAgentStats(db: Client): Promise<Record<string, AgentStats>> {
  const out: Record<string, AgentStats> = {};
  for (const id of AGENT_IDS) {
    out[id] = { agentId: id, wins: 0, successes: 0, agentFaults: 0, infraFaults: 0, avgShortfallBps: null,
      reliabilityBps: 0, feesEarnedAtomic: "0", lastJobAt: null };
  }
  const won = await db.execute(`
    SELECT b.agent_id, j.state, j.failure_fault, j.updated_at
    FROM jobs j JOIN bids b ON b.id = j.winning_bid_id`);
  for (const r of won.rows) {
    const s = out[String(r.agent_id)];
    if (!s) continue;
    s.wins++;
    if (r.state === "FAILED" && r.failure_fault === "agent") s.agentFaults++;
    if (r.state === "FAILED" && r.failure_fault === "infra") s.infraFaults++;
    if (!s.lastJobAt || String(r.updated_at) > s.lastJobAt) s.lastJobAt = String(r.updated_at);
  }
  const ver = await db.execute(`
    SELECT agent_id, COUNT(*) AS n, AVG(shortfall_bps) AS avg_shortfall
    FROM verifications WHERE pass = 1 GROUP BY agent_id`);
  for (const r of ver.rows) {
    const s = out[String(r.agent_id)];
    if (!s) continue;
    s.successes = Number(r.n);
    s.avgShortfallBps = r.avg_shortfall === null ? null : Number(r.avg_shortfall);
  }
  const fees = await db.execute(`
    SELECT agent_id, amount_atomic FROM settlements WHERE status = 'CONFIRMED'`);
  for (const r of fees.rows) {
    const s = out[String(r.agent_id)];
    if (s) s.feesEarnedAtomic = (BigInt(s.feesEarnedAtomic) + BigInt(String(r.amount_atomic))).toString();
  }
  for (const s of Object.values(out)) s.reliabilityBps = reliabilityBps(s);
  return out;
}
