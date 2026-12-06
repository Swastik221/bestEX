/**
 * Integrates x402 (Hedera testnet) settlement with the job state machine.
 *
 * Seller side — `handleJobSettlementRequest` is mounted at
 *   POST /api/agents/:agentId/jobs/:jobId/settle
 * and charges the winning bid's fee. Rules:
 *   - Only a job in SETTLING can be paid (SETTLING is reachable only after the
 *     verifier passed), so a buyer never pays for unverified work.
 *   - SETTLING -> COMPLETED happens only after the mirror node independently
 *     confirms a SUCCESS transfer of exactly the fee from payer to agent.
 *   - Failed settlement attempts are recorded and leave the job in SETTLING
 *     (retryable). They are never attributed to the agent.
 *
 * Buyer side — `payForJob` is the buyer agent paying through the real HTTP 402 flow.
 */
import type { Client } from "@libsql/client";
import { randomUUID } from "node:crypto";
import { agentHederaAccount, isAgentId } from "../agents/registry";
import { HEDERA_USDC_TOKEN_ID } from "../hedera/constants";
import { verifySettlementOnLedger, type SettlementCheck } from "../hedera/mirror";
import { appendEvent, getBid, getJob, transitionJob } from "../jobs/repository";
import { createBuyerPaymentFetch, readSettlementHeader } from "../payments/x402-buyer";
import { handlePaidRequest, type SettlementRecord } from "../payments/x402-resource";

export type SettlementStatus = "SUBMITTED" | "CONFIRMED" | "UNCONFIRMED" | "FAILED";

export type ConfirmFn = (args: {
  transactionId: string;
  tokenId: string;
  payer: string;
  payTo: string;
  amountAtomic: string;
}) => Promise<SettlementCheck>;

const json = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

const now = () => new Date().toISOString();

export async function getConfirmedSettlement(db: Client, jobId: string) {
  const rs = await db.execute({
    sql: `SELECT * FROM settlements WHERE job_id = ? AND status = 'CONFIRMED' LIMIT 1`,
    args: [jobId],
  });
  return rs.rows[0] ?? null;
}

export async function listSettlements(db: Client, jobId: string) {
  const rs = await db.execute({ sql: `SELECT * FROM settlements WHERE job_id = ? ORDER BY created_at`, args: [jobId] });
  return rs.rows;
}

async function confirmAndComplete(
  db: Client,
  settlementId: string,
  jobId: string,
  record: SettlementRecord,
  confirm: ConfirmFn,
): Promise<{ status: SettlementStatus; check?: SettlementCheck }> {
  let check: SettlementCheck;
  try {
    check = await confirm({
      transactionId: record.transactionId,
      tokenId: record.asset,
      payer: record.payer,
      payTo: record.payTo,
      amountAtomic: record.amountAtomic,
    });
  } catch (err) {
    // Mirror node lag/outage: keep SUBMITTED, reconcile later. Do not claim success.
    await appendEvent(db, jobId, "settlement_confirmation_pending", {
      settlementId,
      transactionId: record.transactionId,
      reason: err instanceof Error ? err.message : String(err),
    });
    return { status: "SUBMITTED" };
  }

  const status: SettlementStatus = check.ok ? "CONFIRMED" : "UNCONFIRMED";
  await db.execute({
    sql: `UPDATE settlements SET status = ?, consensus_timestamp = ?, ledger_result = ?, hashscan_url = ?,
            failure_reason = ?, updated_at = ? WHERE id = ?`,
    args: [
      status,
      check.transaction.consensus_timestamp,
      check.transaction.result,
      check.hashscanUrl,
      check.ok ? null : check.reasons.join("; "),
      now(),
      settlementId,
    ],
  });

  if (check.ok) {
    await transitionJob(db, jobId, "SETTLING", "COMPLETED", {
      kind: "settled",
      data: {
        settlementId,
        transactionId: record.transactionId,
        consensusTimestamp: check.transaction.consensus_timestamp,
        hashscanUrl: check.hashscanUrl,
        amountAtomic: record.amountAtomic,
        asset: record.asset,
        payer: record.payer,
        payTo: record.payTo,
      },
    });
  } else {
    await appendEvent(db, jobId, "settlement_ledger_mismatch", { settlementId, reasons: check.reasons });
  }
  return { status, check };
}

export async function handleJobSettlementRequest(
  db: Client,
  request: Request,
  params: { agentId: string; jobId: string },
  opts: { confirm?: ConfirmFn } = {},
): Promise<Response> {
  const confirm = opts.confirm ?? verifySettlementOnLedger;
  const { agentId, jobId } = params;
  if (!isAgentId(agentId)) return json(404, { error: `Unknown agent ${agentId}` });

  const job = await getJob(db, jobId);
  if (!job) return json(404, { error: `Unknown job ${jobId}` });
  if (job.state !== "SETTLING") {
    // No 402 here: payment is only requested for verified work.
    return json(409, { error: "Job is not awaiting settlement", state: job.state });
  }
  const bid = job.winningBidId ? await getBid(db, job.winningBidId) : null;
  if (!bid) return json(409, { error: "Job has no winning bid" });
  if (bid.agentId !== agentId) return json(403, { error: `Job ${jobId} was won by ${bid.agentId}, not ${agentId}` });
  if (await getConfirmedSettlement(db, jobId)) return json(409, { error: "Job already settled" });

  const payTo = agentHederaAccount(agentId);
  return handlePaidRequest(
    request,
    {
      payTo,
      amountAtomic: bid.feeAtomic,
      asset: HEDERA_USDC_TOKEN_ID,
      resource: {
        url: request.url,
        description: `BestEx execution fee: job ${jobId}, agent ${agentId}`,
        mimeType: "application/json",
      },
    },
    {
      fulfil: async ({ payer }) => {
        const current = await getJob(db, jobId);
        if (current?.state !== "SETTLING") throw new Error(`Job moved to ${current?.state} before settlement`);
        return { jobId, agentId, bidId: bid.id, feeAtomic: bid.feeAtomic, payer };
      },
      onSettled: async (record) => {
        const settlementId = randomUUID();
        const ts = now();
        await db.execute({
          sql: `INSERT INTO settlements (id, job_id, agent_id, status, network, asset, amount_atomic, payer, pay_to,
                  transaction_id, facilitator, created_at, updated_at)
                VALUES (?, ?, ?, 'SUBMITTED', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [settlementId, jobId, agentId, record.network, record.asset, record.amountAtomic, record.payer,
            record.payTo, record.transactionId, record.facilitator, ts, ts],
        });
        await appendEvent(db, jobId, "settlement_submitted", { settlementId, transactionId: record.transactionId });
        await confirmAndComplete(db, settlementId, jobId, record, confirm);
      },
      onFailed: async (failure) => {
        const ts = now();
        await db.execute({
          sql: `INSERT INTO settlements (id, job_id, agent_id, status, network, asset, amount_atomic, pay_to, facilitator,
                  failure_stage, failure_fault, failure_reason, created_at, updated_at)
                VALUES (?, ?, ?, 'FAILED', 'hedera:testnet', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [randomUUID(), jobId, agentId, HEDERA_USDC_TOKEN_ID, bid.feeAtomic, payTo,
            process.env.X402_FACILITATOR_URL || "https://x402.org/facilitator",
            failure.stage, failure.fault, failure.reason, ts, ts],
        });
        await appendEvent(db, jobId, "settlement_failed", failure);
      },
    },
  );
}

/** Re-checks SUBMITTED settlements whose ledger confirmation was pending. */
export async function reconcileSubmittedSettlements(db: Client, confirm: ConfirmFn = verifySettlementOnLedger) {
  const rs = await db.execute(`SELECT * FROM settlements WHERE status = 'SUBMITTED'`);
  const results = [];
  for (const r of rs.rows) {
    const record: SettlementRecord = {
      transactionId: String(r.transaction_id),
      network: String(r.network),
      payer: String(r.payer),
      payTo: String(r.pay_to),
      asset: String(r.asset),
      amountAtomic: String(r.amount_atomic),
      facilitator: String(r.facilitator),
      settledAt: String(r.created_at),
    };
    results.push(await confirmAndComplete(db, String(r.id), String(r.job_id), record, confirm));
  }
  return results;
}

/** Buyer agent pays an execution agent's fee for a job via the HTTP 402 flow. */
export async function payForJob(opts: {
  baseUrl: string;
  agentId: string;
  jobId: string;
  fetchImpl?: typeof fetch;
}) {
  const accountId = process.env.HEDERA_BUYER_ID?.trim();
  const privateKeyHex = process.env.HEDERA_BUYER_KEY?.trim();
  if (!accountId || !privateKeyHex) throw new Error("Buyer agent Hedera account is not configured");
  const payFetch = createBuyerPaymentFetch({ accountId, privateKeyHex, fetchImpl: opts.fetchImpl });
  const res = await payFetch(`${opts.baseUrl}/api/agents/${opts.agentId}/jobs/${opts.jobId}/settle`, { method: "POST" });
  return { status: res.status, body: await res.json().catch(() => null), settlement: readSettlementHeader(res) };
}
