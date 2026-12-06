/**
 * Settlement <-> state machine rules. The ledger check is injected so these
 * tests exercise our bookkeeping without touching Hedera; the genuine
 * end-to-end payment is proven separately by `pnpm hedera:proof:job`.
 */
import type { Client } from "@libsql/client";
import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryDb } from "../../db/client";
import { createJob, getJob, insertBid, listEvents, transitionJob, TransitionConflictError } from "../../jobs/repository";
import type { SettlementCheck } from "../../hedera/mirror";
import { handleJobSettlementRequest, reconcileSubmittedSettlements, type ConfirmFn } from "../job-settlement";

let db: Client;

async function jobInSettling(agentId = "agent-1") {
  const job = await createJob(db, { tokenIn: "WETH", tokenOut: "USDC", amountIn: "1000" });
  await transitionJob(db, job.id, "CREATED", "BIDDING");
  const bid = await insertBid(db, {
    jobId: job.id, agentId, feeAtomic: "10000", expectedAmountOut: "990", minAmountOut: "980", reliabilityBps: 9000,
  });
  await transitionJob(db, job.id, "BIDDING", "SELECTED", { set: { winning_bid_id: bid.id } });
  await transitionJob(db, job.id, "SELECTED", "EXECUTING");
  await transitionJob(db, job.id, "EXECUTING", "VERIFYING");
  await transitionJob(db, job.id, "VERIFYING", "SETTLING", { data: { verdict: "pass" } });
  return { job, bid };
}

async function insertSubmitted(jobId: string) {
  await db.execute({
    sql: `INSERT INTO settlements (id, job_id, agent_id, status, network, asset, amount_atomic, payer, pay_to,
            transaction_id, facilitator, created_at, updated_at)
          VALUES ('s1', ?, 'agent-1', 'SUBMITTED', 'hedera:testnet', '0.0.429274', '10000', '0.0.111', '0.0.222',
            '0.0.9185802@1796529856.802892286', 'https://x402.org/facilitator', 'now', 'now')`,
    args: [jobId],
  });
}

const ledger = (ok: boolean): ConfirmFn => async () =>
  ({
    ok,
    reasons: ok ? [] : ["payTo credit missing"],
    hashscanUrl: "https://hashscan.io/testnet/transaction/1796529860.1",
    transaction: { consensus_timestamp: "1796529860.1", result: ok ? "SUCCESS" : "SUCCESS" },
  }) as unknown as SettlementCheck;

beforeEach(async () => {
  db = await createMemoryDb();
  process.env.HEDERA_AGENT_1_ID = "0.0.222";
});

describe("settlement endpoint preconditions (no network)", () => {
  it("refuses to request payment for a job that has not passed verification", async () => {
    const job = await createJob(db);
    await transitionJob(db, job.id, "CREATED", "BIDDING");
    const res = await handleJobSettlementRequest(db, new Request("http://x/settle", { method: "POST" }), {
      agentId: "agent-1", jobId: job.id,
    });
    expect(res.status).toBe(409);
    expect(res.headers.get("PAYMENT-REQUIRED")).toBeNull();
  });

  it("rejects an agent that did not win the job", async () => {
    const { job } = await jobInSettling("agent-1");
    const res = await handleJobSettlementRequest(db, new Request("http://x/settle", { method: "POST" }), {
      agentId: "agent-2", jobId: job.id,
    });
    expect(res.status).toBe(403);
  });

  it("404s unknown agents and jobs", async () => {
    const req = () => new Request("http://x/settle", { method: "POST" });
    expect((await handleJobSettlementRequest(db, req(), { agentId: "nobody", jobId: "x" })).status).toBe(404);
    expect((await handleJobSettlementRequest(db, req(), { agentId: "agent-1", jobId: "missing" })).status).toBe(404);
  });
});

describe("ledger confirmation drives SETTLING -> COMPLETED", () => {
  it("completes the job only when the ledger confirms the transfer", async () => {
    const { job } = await jobInSettling();
    await insertSubmitted(job.id);
    await reconcileSubmittedSettlements(db, ledger(true));
    expect((await getJob(db, job.id))?.state).toBe("COMPLETED");
    const events = await listEvents(db, job.id);
    expect(events.at(-1)?.kind).toBe("settled");
    expect((events.at(-1)?.data as { transactionId: string }).transactionId).toBe("0.0.9185802@1796529856.802892286");
  });

  it("keeps the job in SETTLING when the ledger disagrees", async () => {
    const { job } = await jobInSettling();
    await insertSubmitted(job.id);
    await reconcileSubmittedSettlements(db, ledger(false));
    expect((await getJob(db, job.id))?.state).toBe("SETTLING");
    const rs = await db.execute(`SELECT status FROM settlements WHERE id = 's1'`);
    expect(rs.rows[0].status).toBe("UNCONFIRMED");
  });

  it("keeps SUBMITTED (never claims success) when the mirror node is unreachable", async () => {
    const { job } = await jobInSettling();
    await insertSubmitted(job.id);
    await reconcileSubmittedSettlements(db, async () => {
      throw new Error("mirror node timeout");
    });
    expect((await getJob(db, job.id))?.state).toBe("SETTLING");
    const rs = await db.execute(`SELECT status FROM settlements WHERE id = 's1'`);
    expect(rs.rows[0].status).toBe("SUBMITTED");
  });

  it("compare-and-set prevents double completion", async () => {
    const { job } = await jobInSettling();
    await transitionJob(db, job.id, "SETTLING", "COMPLETED");
    await expect(transitionJob(db, job.id, "SETTLING", "COMPLETED")).rejects.toBeInstanceOf(TransitionConflictError);
  });
});
