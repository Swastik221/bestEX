/**
 * Job persistence with compare-and-set state transitions: an UPDATE only
 * succeeds if the row is still in the expected `from` state, so concurrent
 * requests cannot double-advance (or double-settle) a job.
 */
import type { Client, Row } from "@libsql/client";
import { randomUUID } from "node:crypto";
import { assertTransition, isJobState, type FailureFault, type JobState } from "./state-machine";

export type Job = {
  id: string;
  state: JobState;
  buyerEvmAddress: string | null;
  tokenIn: string | null;
  tokenOut: string | null;
  amountIn: string | null;
  maxFeeAtomic: string | null;
  maxSlippageBps: number | null;
  deadlineUnix: number | null;
  benchmarkBlock: string | null;
  benchmarkQuoteOut: string | null;
  authorizedBy: string | null;
  winningBidId: string | null;
  failureStage: string | null;
  failureFault: FailureFault | null;
  failureReason: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type Bid = {
  id: string;
  jobId: string;
  agentId: string;
  feeAtomic: string;
  expectedAmountOut: string;
  minAmountOut: string;
  reliabilityBps: number;
  score: string | null;
  rank: number | null;
  eligible: boolean;
  ineligibleReasons: string[];
  createdAt: string;
};

export type JobEvent = {
  id: number;
  jobId: string;
  fromState: JobState | null;
  toState: JobState | null;
  kind: string;
  data: unknown;
  createdAt: string;
};

/** Columns a transition may set alongside the state change (whitelisted: names are interpolated into SQL). */
export type JobColumn =
  | "winning_bid_id" | "failure_stage" | "failure_fault" | "failure_reason"
  | "benchmark_block" | "benchmark_quote_out" | "authorized_by";
const JOB_COLUMNS: readonly JobColumn[] = [
  "winning_bid_id", "failure_stage", "failure_fault", "failure_reason", "benchmark_block", "benchmark_quote_out", "authorized_by",
];

export class TransitionConflictError extends Error {
  constructor(jobId: string, from: JobState, to: JobState) {
    super(`Job ${jobId} is no longer in ${from}; cannot move to ${to}`);
  }
}

const now = () => new Date().toISOString();
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

function toJob(r: Row): Job {
  const state = String(r.state);
  if (!isJobState(state)) throw new Error(`Corrupt job state ${state}`);
  return {
    id: String(r.id),
    state,
    buyerEvmAddress: str(r.buyer_evm_address),
    tokenIn: str(r.token_in),
    tokenOut: str(r.token_out),
    amountIn: str(r.amount_in),
    maxFeeAtomic: str(r.max_fee_atomic),
    maxSlippageBps: r.max_slippage_bps === null || r.max_slippage_bps === undefined ? null : Number(r.max_slippage_bps),
    deadlineUnix: r.deadline_unix === null ? null : Number(r.deadline_unix),
    benchmarkBlock: str(r.benchmark_block),
    benchmarkQuoteOut: str(r.benchmark_quote_out),
    authorizedBy: str(r.authorized_by),
    winningBidId: str(r.winning_bid_id),
    failureStage: str(r.failure_stage),
    failureFault: str(r.failure_fault) as FailureFault | null,
    failureReason: str(r.failure_reason),
    version: Number(r.version),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function toBid(r: Row): Bid {
  return {
    id: String(r.id),
    jobId: String(r.job_id),
    agentId: String(r.agent_id),
    feeAtomic: String(r.fee_atomic),
    expectedAmountOut: String(r.expected_amount_out),
    minAmountOut: String(r.min_amount_out),
    reliabilityBps: Number(r.reliability_bps),
    score: str(r.score),
    rank: r.rank === null ? null : Number(r.rank),
    eligible: Number(r.eligible ?? 1) === 1,
    ineligibleReasons: r.ineligible_reasons ? (JSON.parse(String(r.ineligible_reasons)) as string[]) : [],
    createdAt: String(r.created_at),
  };
}

export async function createJob(
  db: Client,
  input: Partial<Pick<Job, "buyerEvmAddress" | "tokenIn" | "tokenOut" | "amountIn" | "maxFeeAtomic" | "maxSlippageBps" | "deadlineUnix">> = {},
): Promise<Job> {
  const id = randomUUID();
  const ts = now();
  await db.batch(
    [
      {
        sql: `INSERT INTO jobs (id, state, buyer_evm_address, token_in, token_out, amount_in, max_fee_atomic, max_slippage_bps, deadline_unix, created_at, updated_at)
              VALUES (?, 'CREATED', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          id,
          input.buyerEvmAddress ?? null,
          input.tokenIn ?? null,
          input.tokenOut ?? null,
          input.amountIn ?? null,
          input.maxFeeAtomic ?? null,
          input.maxSlippageBps ?? null,
          input.deadlineUnix ?? null,
          ts,
          ts,
        ],
      },
      {
        sql: `INSERT INTO job_events (job_id, from_state, to_state, kind, data, created_at) VALUES (?, NULL, 'CREATED', 'created', ?, ?)`,
        args: [id, JSON.stringify(input), ts],
      },
    ],
    "write",
  );
  return (await getJob(db, id))!;
}

export async function getJob(db: Client, id: string): Promise<Job | null> {
  const rs = await db.execute({ sql: `SELECT * FROM jobs WHERE id = ?`, args: [id] });
  return rs.rows[0] ? toJob(rs.rows[0]) : null;
}

export async function listJobs(db: Client, limit = 50): Promise<Job[]> {
  const rs = await db.execute({ sql: `SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?`, args: [limit] });
  return rs.rows.map(toJob);
}

/** Atomic compare-and-set transition plus an audit event. */
export async function transitionJob(
  db: Client,
  jobId: string,
  from: JobState,
  to: JobState,
  event: { kind?: string; data?: unknown; set?: Partial<Record<JobColumn, string | null>> } = {},
): Promise<Job> {
  assertTransition(from, to);
  const ts = now();
  const setCols = Object.entries(event.set ?? {});
  for (const [c] of setCols) if (!JOB_COLUMNS.includes(c as JobColumn)) throw new Error(`Column ${c} is not settable`);
  const tx = await db.transaction("write");
  try {
    const rs = await tx.execute({
      sql: `UPDATE jobs SET state = ?, updated_at = ?, version = version + 1${setCols.map(([c]) => `, ${c} = ?`).join("")}
            WHERE id = ? AND state = ?`,
      args: [to, ts, ...setCols.map(([, v]) => v), jobId, from],
    });
    if (rs.rowsAffected !== 1) throw new TransitionConflictError(jobId, from, to);
    await tx.execute({
      sql: `INSERT INTO job_events (job_id, from_state, to_state, kind, data, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      args: [jobId, from, to, event.kind ?? "transition", event.data === undefined ? null : JSON.stringify(event.data), ts],
    });
    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  } finally {
    tx.close();
  }
  return (await getJob(db, jobId))!;
}

export async function failJob(
  db: Client,
  jobId: string,
  from: JobState,
  failure: { stage: string; fault: FailureFault; reason: string },
): Promise<Job> {
  return transitionJob(db, jobId, from, "FAILED", {
    kind: "failed",
    data: failure,
    set: { failure_stage: failure.stage, failure_fault: failure.fault, failure_reason: failure.reason },
  });
}

/** Non-transition audit entry (e.g. a failed settlement attempt that leaves the job retryable). */
export async function appendEvent(db: Client, jobId: string, kind: string, data?: unknown): Promise<void> {
  await db.execute({
    sql: `INSERT INTO job_events (job_id, from_state, to_state, kind, data, created_at) VALUES (?, NULL, NULL, ?, ?, ?)`,
    args: [jobId, kind, data === undefined ? null : JSON.stringify(data), now()],
  });
}

export async function listEvents(db: Client, jobId: string): Promise<JobEvent[]> {
  const rs = await db.execute({ sql: `SELECT * FROM job_events WHERE job_id = ? ORDER BY id`, args: [jobId] });
  return rs.rows.map((r) => ({
    id: Number(r.id),
    jobId: String(r.job_id),
    fromState: (str(r.from_state) as JobState | null) ?? null,
    toState: (str(r.to_state) as JobState | null) ?? null,
    kind: String(r.kind),
    data: r.data === null ? null : JSON.parse(String(r.data)),
    createdAt: String(r.created_at),
  }));
}

export async function insertBid(
  db: Client,
  bid: Omit<Bid, "id" | "createdAt" | "score" | "rank" | "eligible" | "ineligibleReasons"> & {
    score?: string; rank?: number | null; eligible?: boolean; ineligibleReasons?: string[];
  },
): Promise<Bid> {
  const id = randomUUID();
  await db.execute({
    sql: `INSERT INTO bids (id, job_id, agent_id, fee_atomic, expected_amount_out, min_amount_out, reliability_bps, score, rank,
            eligible, ineligible_reasons, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [id, bid.jobId, bid.agentId, bid.feeAtomic, bid.expectedAmountOut, bid.minAmountOut, bid.reliabilityBps,
      bid.score ?? null, bid.rank ?? null, bid.eligible === false ? 0 : 1,
      bid.ineligibleReasons?.length ? JSON.stringify(bid.ineligibleReasons) : null, now()],
  });
  return (await getBid(db, id))!;
}

export async function listBids(db: Client, jobId: string): Promise<Bid[]> {
  const rs = await db.execute({ sql: `SELECT * FROM bids WHERE job_id = ? ORDER BY rank IS NULL, rank, created_at`, args: [jobId] });
  return rs.rows.map(toBid);
}

export async function getBid(db: Client, id: string): Promise<Bid | null> {
  const rs = await db.execute({ sql: `SELECT * FROM bids WHERE id = ?`, args: [id] });
  return rs.rows[0] ? toBid(rs.rows[0]) : null;
}
