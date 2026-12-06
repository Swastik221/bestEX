/**
 * Drives a swap job through the explicit state machine:
 *   CREATED -> BIDDING -> SELECTED -> EXECUTING -> VERIFYING -> SETTLING -> COMPLETED | FAILED
 *
 * Every external effect goes through `OrchestratorPorts`, so this logic is unit
 * tested with fakes while production uses the real Uniswap/verifier/x402 code
 * (see live-ports.ts). Steps are idempotent per state: each starts with a
 * compare-and-set transition, so a job can never be executed or paid twice.
 *
 * Cross-chain steps are sequential and NOT atomic: the swap on Unichain
 * Sepolia is final before payment on Hedera is attempted.
 */
import type { Client } from "@libsql/client";
import { randomUUID } from "node:crypto";
import type { Address, Hex } from "viem";
import { isAgentId, type AgentId } from "../agents/registry";
import { AGENT_PROFILES } from "../auction/profiles";
import { getAgentStats } from "../auction/reputation";
import { isDecline, proposeBid, rankBids, type AuctionContext, type BidProposal } from "../auction/scoring";
import {
  appendEvent, createJob, failJob, getBid, getJob, insertBid, listBids, transitionJob, type Job,
} from "../jobs/repository";
import type { FailureFault } from "../jobs/state-machine";
import type { SwapVerification } from "../uniswap/verify";

/** Demo safety limits (testnet inventory is small). */
export const MAX_AMOUNT_IN_WEI = 10n ** 16n; // 0.01 ETH
export const GAS_RESERVE_WEI = 2n * 10n ** 14n; // 0.0002 ETH kept for gas
export const MAX_SLIPPAGE_BPS = 300;

export type ExecuteResult = {
  hash: Hex;
  blockNumber: bigint;
  status: "success" | "reverted";
};

export type OrchestratorPorts = {
  agentAddress(agentId: AgentId): Address;
  quote(amountIn: bigint): Promise<{ amountOut: bigint; blockNumber: bigint }>;
  inventory(address: Address): Promise<bigint>;
  /** Plan + simulate + send + wait. Must call onSubmitted as soon as the hash exists. */
  execute(args: {
    agentId: AgentId; amountIn: bigint; minOut: bigint; recipient: Address;
    onSubmitted: (info: { hash: Hex; deadline: bigint; quotedOut: bigint; quoteBlock: bigint }) => Promise<void>;
  }): Promise<ExecuteResult>;
  verify(args: {
    txHash: Hex; executor: Address; recipient: Address; amountIn: bigint; minOut: bigint; deadline: bigint; toleranceBps: number;
  }): Promise<SwapVerification>;
  pay(jobId: string, agentId: AgentId): Promise<{ status: number; body: unknown }>;
  /** Classifies an execution error. 'agent' only for failures the agent caused (bad guarantee, revert). */
  classifyExecutionError(err: unknown): FailureFault;
};

const now = () => new Date().toISOString();
const msg = (err: unknown) => (err instanceof Error ? err.message : String(err));

export type CreateSwapJobInput = {
  buyerEvmAddress: Address;
  amountInWei: bigint;
  maxFeeAtomic: bigint;
  maxSlippageBps: number;
};

export async function createSwapJob(db: Client, input: CreateSwapJobInput): Promise<Job> {
  if (input.amountInWei <= 0n || input.amountInWei > MAX_AMOUNT_IN_WEI) throw new Error("amountIn must be in (0, 0.01] ETH");
  if (input.maxFeeAtomic <= 0n) throw new Error("maxFee must be > 0");
  if (!Number.isInteger(input.maxSlippageBps) || input.maxSlippageBps < 1 || input.maxSlippageBps > MAX_SLIPPAGE_BPS) {
    throw new Error(`maxSlippageBps must be 1..${MAX_SLIPPAGE_BPS}`);
  }
  return createJob(db, {
    buyerEvmAddress: input.buyerEvmAddress,
    tokenIn: "ETH",
    tokenOut: "USDC",
    amountIn: input.amountInWei.toString(),
    maxFeeAtomic: input.maxFeeAtomic.toString(),
    maxSlippageBps: input.maxSlippageBps,
  });
}

/** CREATED -> BIDDING: benchmark quote, collect (simulated) agent bids, score and rank them. */
export async function runAuction(db: Client, ports: OrchestratorPorts, jobId: string) {
  const job = await mustGet(db, jobId);
  if (job.state !== "CREATED") throw new Error(`Auction needs CREATED, job is ${job.state}`);
  const amountIn = BigInt(job.amountIn!);

  let quote: { amountOut: bigint; blockNumber: bigint };
  try {
    quote = await ports.quote(amountIn);
  } catch (err) {
    await failJob(db, jobId, "CREATED", { stage: "auction", fault: "infra", reason: `benchmark quote failed: ${msg(err)}` });
    throw err;
  }
  await transitionJob(db, jobId, "CREATED", "BIDDING", {
    kind: "auction_opened",
    data: { benchmarkBlock: quote.blockNumber.toString(), benchmarkQuoteOut: quote.amountOut.toString() },
    set: { benchmark_block: quote.blockNumber.toString(), benchmark_quote_out: quote.amountOut.toString() },
  });

  const ctx: AuctionContext = {
    quoteOut: quote.amountOut, amountIn, maxFeeAtomic: BigInt(job.maxFeeAtomic!), maxSlippageBps: job.maxSlippageBps!,
  };
  const stats = await getAgentStats(db);
  const proposals: BidProposal[] = [];
  for (const profile of AGENT_PROFILES) {
    let balance: bigint;
    try {
      balance = await ports.inventory(ports.agentAddress(profile.id));
    } catch (err) {
      await appendEvent(db, jobId, "bid_declined", { agentId: profile.id, reason: `inventory check failed (infra): ${msg(err)}` });
      continue;
    }
    const p = proposeBid(profile, ctx, stats[profile.id], { balanceWei: balance, requiredWei: amountIn + GAS_RESERVE_WEI });
    if (isDecline(p)) await appendEvent(db, jobId, "bid_declined", p);
    else proposals.push(p);
  }

  const ranked = rankBids(proposals, ctx);
  for (const b of ranked) {
    await insertBid(db, {
      jobId, agentId: b.agentId, feeAtomic: b.feeAtomic.toString(), expectedAmountOut: b.expectedAmountOut.toString(),
      minAmountOut: b.minAmountOut.toString(), reliabilityBps: b.reliabilityBps, score: b.score.toString(), rank: b.rank,
      eligible: b.eligible, ineligibleReasons: b.ineligibleReasons,
    });
    await appendEvent(db, jobId, "bid_submitted", {
      agentId: b.agentId, feeAtomic: b.feeAtomic.toString(), minAmountOut: b.minAmountOut.toString(),
      score: b.score.toString(), rank: b.rank, eligible: b.eligible, ineligibleReasons: b.ineligibleReasons,
    });
  }
  if (!ranked.some((b) => b.eligible)) {
    await failJob(db, jobId, "BIDDING", { stage: "auction", fault: "none", reason: "no eligible bids" });
  }
  return listBids(db, jobId);
}

/** BIDDING -> SELECTED: buyer authorizes a bid (default: rank 1). */
export async function selectWinner(db: Client, jobId: string, opts: { bidId?: string; authorizedBy?: string } = {}) {
  const job = await mustGet(db, jobId);
  if (job.state !== "BIDDING") throw new Error(`Selection needs BIDDING, job is ${job.state}`);
  const bids = await listBids(db, jobId);
  const bid = opts.bidId ? bids.find((b) => b.id === opts.bidId) : bids.find((b) => b.rank === 1);
  if (!bid) throw new Error("Bid not found for this job");
  if (!bid.eligible) throw new Error(`Bid is ineligible: ${bid.ineligibleReasons.join("; ")}`);
  return transitionJob(db, jobId, "BIDDING", "SELECTED", {
    kind: "winner_selected",
    data: { bidId: bid.id, agentId: bid.agentId, rank: bid.rank, authorizedBy: opts.authorizedBy ?? "auto (rank 1)" },
    set: { winning_bid_id: bid.id, authorized_by: opts.authorizedBy ?? null },
  });
}

/** SELECTED -> EXECUTING -> VERIFYING: the winning agent swaps from its own inventory; output goes to the buyer. */
export async function executeJob(db: Client, ports: OrchestratorPorts, jobId: string) {
  const job = await mustGet(db, jobId);
  const bid = await getBid(db, job.winningBidId ?? "");
  if (!bid || !isAgentId(bid.agentId)) throw new Error("Job has no valid winning bid");
  const agentId = bid.agentId;
  await transitionJob(db, jobId, "SELECTED", "EXECUTING", { kind: "execution_started", data: { agentId } });

  const executionId = randomUUID();
  const executor = ports.agentAddress(agentId);
  await db.execute({
    sql: `INSERT INTO executions (id, job_id, agent_id, executor, recipient, chain_id, status, amount_in, min_amount_out, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 1301, 'NOT_SENT', ?, ?, ?, ?)`,
    args: [executionId, jobId, agentId, executor, job.buyerEvmAddress!, job.amountIn!, bid.minAmountOut, now(), now()],
  });

  let submitted = false;
  try {
    const res = await ports.execute({
      agentId, amountIn: BigInt(job.amountIn!), minOut: BigInt(bid.minAmountOut), recipient: job.buyerEvmAddress as Address,
      onSubmitted: async (info) => {
        submitted = true;
        await db.execute({
          sql: `UPDATE executions SET tx_hash = ?, status = 'SUBMITTED', deadline = ?, quoted_out = ?, quote_block = ?, updated_at = ? WHERE id = ?`,
          args: [info.hash, info.deadline.toString(), info.quotedOut.toString(), info.quoteBlock.toString(), now(), executionId],
        });
        await appendEvent(db, jobId, "tx_submitted", { agentId, txHash: info.hash, chainId: 1301 });
      },
    });
    await db.execute({
      sql: `UPDATE executions SET status = ?, block_number = ?, updated_at = ? WHERE id = ?`,
      args: [res.status === "success" ? "MINED" : "REVERTED", res.blockNumber.toString(), now(), executionId],
    });
    if (res.status !== "success") {
      return failJob(db, jobId, "EXECUTING", { stage: "execution", fault: "agent", reason: `transaction ${res.hash} reverted` });
    }
    return transitionJob(db, jobId, "EXECUTING", "VERIFYING", {
      kind: "tx_mined", data: { txHash: res.hash, blockNumber: res.blockNumber.toString() },
    });
  } catch (err) {
    await db.execute({ sql: `UPDATE executions SET error = ?, updated_at = ? WHERE id = ?`, args: [msg(err), now(), executionId] });
    if (submitted) {
      // A tx exists on-chain but we lost track of it (e.g. receipt timeout): stay EXECUTING, reconcile later.
      await appendEvent(db, jobId, "receipt_pending", { reason: msg(err), fault: "infra" });
      return mustGet(db, jobId);
    }
    return failJob(db, jobId, "EXECUTING", { stage: "execution", fault: ports.classifyExecutionError(err), reason: msg(err) });
  }
}

/** VERIFYING -> SETTLING | FAILED, from on-chain data only. Verifier errors leave the job retryable. */
export async function verifyJob(db: Client, ports: OrchestratorPorts, jobId: string) {
  const job = await mustGet(db, jobId);
  if (job.state !== "VERIFYING") throw new Error(`Verification needs VERIFYING, job is ${job.state}`);
  const bid = (await getBid(db, job.winningBidId!))!;
  const ex = (await db.execute({ sql: `SELECT * FROM executions WHERE job_id = ?`, args: [jobId] })).rows[0];
  if (!ex?.tx_hash || !ex.deadline) throw new Error("No submitted execution to verify");

  let v: SwapVerification;
  try {
    v = await ports.verify({
      txHash: String(ex.tx_hash) as Hex, executor: String(ex.executor) as Address, recipient: String(ex.recipient) as Address,
      amountIn: BigInt(String(ex.amount_in)), minOut: BigInt(bid.minAmountOut), deadline: BigInt(String(ex.deadline)),
      toleranceBps: job.maxSlippageBps!,
    });
  } catch (err) {
    await appendEvent(db, jobId, "verification_error", { reason: msg(err), fault: "infra", retryable: true });
    throw err;
  }
  await db.execute({
    sql: `INSERT INTO verifications (id, job_id, agent_id, pass, delivered, benchmark_out, benchmark_block, shortfall_bps,
            price_impact_bps, total_fee_wei, reasons, report, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [randomUUID(), jobId, bid.agentId, v.pass ? 1 : 0, v.delivered.toString(), v.benchmark.quoteOut.toString(),
      v.benchmark.blockNumber.toString(), v.shortfallBps, v.benchmark.priceImpactBps, v.costs.totalFeeWei.toString(),
      JSON.stringify(v.reasons), JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)), now()],
  });
  const summary = {
    pass: v.pass, delivered: v.delivered.toString(), benchmarkOut: v.benchmark.quoteOut.toString(),
    shortfallBps: v.shortfallBps, reasons: v.reasons,
  };
  return v.pass
    ? transitionJob(db, jobId, "VERIFYING", "SETTLING", { kind: "verified", data: summary })
    : failJob(db, jobId, "VERIFYING", { stage: "verification", fault: "agent", reason: v.reasons.join("; ") });
}

/** SETTLING -> COMPLETED via the buyer agent's x402 payment (state change happens inside the settle route). */
export async function settleJob(db: Client, ports: OrchestratorPorts, jobId: string) {
  const job = await mustGet(db, jobId);
  if (job.state !== "SETTLING") throw new Error(`Settlement needs SETTLING, job is ${job.state}`);
  const bid = (await getBid(db, job.winningBidId!))!;
  if (!isAgentId(bid.agentId)) throw new Error("Invalid agent");
  const res = await ports.pay(jobId, bid.agentId);
  return { job: await mustGet(db, jobId), payment: res };
}

/** Runs the single next step for the job's current state. */
export async function advanceJob(db: Client, ports: OrchestratorPorts, jobId: string, opts: { authorizedBy?: string } = {}) {
  const job = await mustGet(db, jobId);
  switch (job.state) {
    case "CREATED": await runAuction(db, ports, jobId); break;
    case "BIDDING": await selectWinner(db, jobId, { authorizedBy: opts.authorizedBy }); break;
    case "SELECTED": await executeJob(db, ports, jobId); break;
    case "VERIFYING": await verifyJob(db, ports, jobId); break;
    case "SETTLING": await settleJob(db, ports, jobId); break;
    case "EXECUTING": throw new Error("Execution in progress or awaiting receipt reconciliation");
    default: throw new Error(`Job is ${job.state}`);
  }
  return mustGet(db, jobId);
}

async function mustGet(db: Client, jobId: string): Promise<Job> {
  const job = await getJob(db, jobId);
  if (!job) throw new Error(`Unknown job ${jobId}`);
  return job;
}
