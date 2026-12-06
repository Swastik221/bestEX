/** JSON-safe read models for the API and dashboard. */
import type { Client } from "@libsql/client";
import { displayStatus } from "./display-status";
import { getJob, listBids, listEvents, listJobs } from "./repository";

function rowsToObjects(rows: Record<string, unknown>[]) {
  return rows.map((r) => {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r)) o[k] = typeof v === "bigint" ? v.toString() : v;
    return o;
  });
}

export async function getJobDetail(db: Client, jobId: string) {
  const job = await getJob(db, jobId);
  if (!job) return null;
  const [bids, events, executions, verifications, settlements] = await Promise.all([
    listBids(db, jobId),
    listEvents(db, jobId),
    db.execute({ sql: `SELECT * FROM executions WHERE job_id = ?`, args: [jobId] }),
    db.execute({ sql: `SELECT id, agent_id, pass, delivered, benchmark_out, benchmark_block, shortfall_bps, price_impact_bps,
                         total_fee_wei, reasons, report, created_at FROM verifications WHERE job_id = ? ORDER BY created_at`, args: [jobId] }),
    db.execute({ sql: `SELECT * FROM settlements WHERE job_id = ? ORDER BY created_at`, args: [jobId] }),
  ]);
  const execution = rowsToObjects(executions.rows as unknown as Record<string, unknown>[])[0] ?? null;
  return {
    job,
    display: displayStatus(job, { hasTx: !!execution?.tx_hash, now: Date.now() }),
    bids,
    events,
    execution,
    verifications: verifications.rows.map((v) => {
      const r = v.report ? (JSON.parse(String(v.report)) as VerificationReport) : null;
      const s = (x: unknown) => (x === null || x === undefined ? null : String(x));
      return {
        id: String(v.id),
        agent_id: String(v.agent_id),
        pass: Number(v.pass) === 1,
        delivered: s(v.delivered),
        benchmark_out: s(v.benchmark_out),
        benchmark_block: s(v.benchmark_block),
        shortfall_bps: v.shortfall_bps === null ? null : Number(v.shortfall_bps),
        price_impact_bps: v.price_impact_bps === null ? null : Number(v.price_impact_bps),
        total_fee_wei: s(v.total_fee_wei),
        created_at: String(v.created_at),
        reasons: v.reasons ? (JSON.parse(String(v.reasons)) as string[]) : [],
        gasUsed: r?.costs?.gasUsed ?? null,
        l2FeeWei: r?.costs?.l2FeeWei ?? null,
        l1FeeWei: r?.costs?.l1FeeWei ?? null,
        midPriceIdealOut: r?.benchmark?.midPriceIdealOut ?? null,
        minOut: r?.minOut ?? null,
        blockNumber: r?.blockNumber ?? null,
      };
    }),
    settlements: rowsToObjects(settlements.rows as unknown as Record<string, unknown>[]),
  };
}

/** Subset of the stored verifier report (bigints serialized as strings). */
type VerificationReport = {
  minOut?: string;
  blockNumber?: string;
  benchmark?: { midPriceIdealOut?: string };
  costs?: { gasUsed?: string; l2FeeWei?: string; l1FeeWei?: string };
};
export type JobDetail = NonNullable<Awaited<ReturnType<typeof getJobDetail>>>;

export async function listJobSummaries(db: Client, limit = 50) {
  const jobs = await listJobs(db, limit);
  const winners = await db.execute(`SELECT j.id AS job_id, b.agent_id, b.fee_atomic FROM jobs j JOIN bids b ON b.id = j.winning_bid_id`);
  const byJob = new Map(winners.rows.map((r) => [String(r.job_id), { agentId: String(r.agent_id), feeAtomic: String(r.fee_atomic) }]));
  const txs = await db.execute(`SELECT job_id, tx_hash FROM executions`);
  const txByJob = new Map(txs.rows.map((r) => [String(r.job_id), r.tx_hash ? String(r.tx_hash) : null]));
  const pays = await db.execute(`SELECT job_id, transaction_id, hashscan_url FROM settlements WHERE status = 'CONFIRMED'`);
  const payByJob = new Map(pays.rows.map((r) => [String(r.job_id), { transactionId: String(r.transaction_id), hashscanUrl: String(r.hashscan_url) }]));
  return jobs.map((j) => ({
    ...j, winner: byJob.get(j.id) ?? null, txHash: txByJob.get(j.id) ?? null, settlement: payByJob.get(j.id) ?? null,
  }));
}
