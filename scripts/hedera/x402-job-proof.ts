/**
 * Milestone proof: genuine x402 settlement driving the job state machine.
 *
 *   pnpm hedera:proof:job
 *
 * Uses an isolated in-memory DB. The job is walked to SETTLING with events
 * explicitly marked `simulated: true` (no swap is executed in this proof — that
 * is the Uniswap milestone). The payment itself is real: buyer agent -> agent-1,
 * 0.01 testnet USDC via https://x402.org/facilitator, and the job only reaches
 * COMPLETED after the mirror node confirms the transfer.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { loadEnv, requireEnv } from "../lib/env-file";
import { createMemoryDb } from "../../src/lib/db/client";
import { usdcToAtomic } from "../../src/lib/hedera/constants";
import { createJob, getJob, insertBid, listEvents, transitionJob } from "../../src/lib/jobs/repository";
import { handleJobSettlementRequest, listSettlements, payForJob } from "../../src/lib/settlement/job-settlement";

loadEnv();

async function main() {
  requireEnv("HEDERA_BUYER_ID");
  requireEnv("HEDERA_AGENT_1_ID");
  const db = await createMemoryDb();
  const SIM = { simulated: true, note: "settlement-only proof: no swap executed" };

  const job = await createJob(db, { tokenIn: "n/a", tokenOut: "n/a", amountIn: "0" });
  await transitionJob(db, job.id, "CREATED", "BIDDING", { data: SIM });
  const bid = await insertBid(db, {
    jobId: job.id, agentId: "agent-1", feeAtomic: usdcToAtomic("0.01"),
    expectedAmountOut: "0", minAmountOut: "0", reliabilityBps: 10000,
  });
  await transitionJob(db, job.id, "BIDDING", "SELECTED", { data: SIM, set: { winning_bid_id: bid.id } });
  await transitionJob(db, job.id, "SELECTED", "EXECUTING", { data: SIM });
  await transitionJob(db, job.id, "EXECUTING", "VERIFYING", { data: SIM });
  await transitionJob(db, job.id, "VERIFYING", "SETTLING", { data: SIM });
  console.log(`job ${job.id} -> SETTLING (preceding steps simulated for this proof)`);

  const inProcessFetch: typeof fetch = async (input, init) => {
    const req = new Request(input instanceof Request ? input : String(input), init);
    const m = /\/api\/agents\/([^/]+)\/jobs\/([^/]+)\/settle$/.exec(new URL(req.url).pathname);
    if (!m) return new Response("not found", { status: 404 });
    return handleJobSettlementRequest(db, req, { agentId: m[1], jobId: m[2] });
  };

  console.log("buyer agent paying agent-1 via x402 (hedera:testnet, USDC 0.0.429274)...");
  const paid = await payForJob({ baseUrl: "http://localhost", agentId: "agent-1", jobId: job.id, fetchImpl: inProcessFetch });
  console.log(`HTTP ${paid.status}; facilitator success=${paid.settlement?.success} tx=${paid.settlement?.transaction}`);

  const final = await getJob(db, job.id);
  const settlements = await listSettlements(db, job.id);
  const events = await listEvents(db, job.id);
  console.log(`final state: ${final?.state}`);
  for (const e of events) console.log(`  ${e.kind.padEnd(32)} ${e.fromState ?? ""} -> ${e.toState ?? ""}`);
  for (const s of settlements) console.log(`  settlement ${s.status} tx=${s.transaction_id} ${s.hashscan_url ?? s.failure_reason ?? ""}`);

  if (final?.state !== "COMPLETED") throw new Error(`Job did not complete (state ${final?.state})`);
  const confirmed = settlements.find((s) => s.status === "CONFIRMED")!;
  const proof = {
    kind: "bestex.hedera-x402-job-proof",
    createdAt: new Date().toISOString(),
    jobId: job.id,
    simulatedSteps: ["BIDDING", "SELECTED", "EXECUTING", "VERIFYING"],
    finalState: final.state,
    settlement: {
      transactionId: confirmed.transaction_id,
      consensusTimestamp: confirmed.consensus_timestamp,
      ledgerResult: confirmed.ledger_result,
      hashscanUrl: confirmed.hashscan_url,
      amountAtomic: confirmed.amount_atomic,
      asset: confirmed.asset,
      payer: confirmed.payer,
      payTo: confirmed.pay_to,
      facilitator: confirmed.facilitator,
    },
    events: events.map((e) => ({ kind: e.kind, from: e.fromState, to: e.toState, at: e.createdAt })),
  };
  mkdirSync("proofs", { recursive: true });
  const file = `proofs/hedera-x402-job-${confirmed.consensus_timestamp}.json`;
  writeFileSync(file, JSON.stringify(proof, null, 2) + "\n");
  console.log(`\nJOB SETTLED ON LEDGER: ${confirmed.hashscan_url}\nproof: ${file}`);
}

main().catch((err) => {
  console.error(`\n[hedera:proof:job] FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
