/**
 * Deterministic bid generation and scoring. Pure: same inputs, same ranking.
 *
 * Units: every amount is in atomic units of the OUTPUT token (USDC, 6 dp); the
 * fee is charged in USDC too, so fee and output are directly comparable.
 *
 * Inputs per bid
 *   expectedOut      benchmark quote (V4Quoter at the auction block) adjusted by
 *                    the agent's verified historical shortfall
 *   minAmountOut     on-chain guarantee = quote * (10_000 - slippageBps) / 10_000;
 *                    becomes the swap's amountOutMinimum, so it is enforced by the router
 *   feeAtomic        baseFee + expectedOut * feeBps / 10_000
 *   reliabilityBps   Beta(4,1)-smoothed success rate over *agent-fault* outcomes only:
 *                    10_000 * (successes + 4) / (successes + agentFaults + 5)
 *                    (infrastructure failures are excluded — never counted against the agent)
 *
 * Score (risk-adjusted net output to the buyer):
 *   score = ((expectedOut - fee) + (minAmountOut - fee)) / 2 * reliabilityBps / 10_000
 *
 * Eligibility: fee <= buyer max fee, minAmountOut >= buyer floor
 * (quote * (1 - maxSlippageBps)), net guaranteed output > 0, agent has inventory.
 * Ranking: score desc, then fee asc, then reliability desc, then agent id asc.
 */
import type { AgentProfile } from "./profiles";

export const RELIABILITY_PRIOR = { successes: 4, failures: 1 } as const;

export type AgentHistory = { successes: number; agentFaults: number; avgShortfallBps: number | null };

export function reliabilityBps(h: Pick<AgentHistory, "successes" | "agentFaults">): number {
  const num = h.successes + RELIABILITY_PRIOR.successes;
  const den = h.successes + h.agentFaults + RELIABILITY_PRIOR.successes + RELIABILITY_PRIOR.failures;
  return Math.floor((10_000 * num) / den);
}

export type AuctionContext = {
  quoteOut: bigint;
  amountIn: bigint;
  maxFeeAtomic: bigint;
  maxSlippageBps: number;
};

export type BidProposal = {
  agentId: string;
  expectedAmountOut: bigint;
  minAmountOut: bigint;
  feeAtomic: bigint;
  reliabilityBps: number;
};

export type Decline = { agentId: string; reason: string };

/** An agent's (simulated) pricing rule. Returns a bid or a reasoned decline. */
export function proposeBid(
  profile: AgentProfile,
  ctx: AuctionContext,
  history: AgentHistory,
  inventory: { balanceWei: bigint; requiredWei: bigint },
): BidProposal | Decline {
  if (inventory.balanceWei < inventory.requiredWei) {
    return { agentId: profile.id, reason: `insufficient inventory: ${inventory.balanceWei} wei < ${inventory.requiredWei} wei` };
  }
  const shortfall = BigInt(Math.max(0, Math.round(history.avgShortfallBps ?? 0)));
  const expectedAmountOut = (ctx.quoteOut * (10_000n - shortfall)) / 10_000n;
  const minAmountOut = (ctx.quoteOut * BigInt(10_000 - profile.slippageBps)) / 10_000n;
  const feeAtomic = profile.baseFeeAtomic + (expectedAmountOut * BigInt(profile.feeBps)) / 10_000n;
  return { agentId: profile.id, expectedAmountOut, minAmountOut, feeAtomic, reliabilityBps: reliabilityBps(history) };
}

export function isDecline(x: BidProposal | Decline): x is Decline {
  return "reason" in x;
}

export type ScoredBid = BidProposal & { score: bigint; eligible: boolean; ineligibleReasons: string[]; rank: number | null };

export function scoreBid(bid: BidProposal): bigint {
  const netExpected = bid.expectedAmountOut - bid.feeAtomic;
  const netGuaranteed = bid.minAmountOut - bid.feeAtomic;
  return ((netExpected + netGuaranteed) * BigInt(bid.reliabilityBps)) / 20_000n;
}

export function rankBids(bids: readonly BidProposal[], ctx: AuctionContext): ScoredBid[] {
  const floor = (ctx.quoteOut * BigInt(10_000 - ctx.maxSlippageBps)) / 10_000n;
  const scored = bids.map((b) => {
    const reasons: string[] = [];
    if (b.feeAtomic > ctx.maxFeeAtomic) reasons.push(`fee ${b.feeAtomic} > max ${ctx.maxFeeAtomic}`);
    if (b.minAmountOut < floor) reasons.push(`guarantee ${b.minAmountOut} < buyer floor ${floor}`);
    if (b.minAmountOut <= b.feeAtomic) reasons.push("fee exceeds guaranteed output");
    return { ...b, score: scoreBid(b), eligible: reasons.length === 0, ineligibleReasons: reasons, rank: null as number | null };
  });
  const order = (a: ScoredBid, b: ScoredBid) => {
    if (a.score !== b.score) return a.score > b.score ? -1 : 1;
    if (a.feeAtomic !== b.feeAtomic) return a.feeAtomic < b.feeAtomic ? -1 : 1;
    if (a.reliabilityBps !== b.reliabilityBps) return b.reliabilityBps - a.reliabilityBps;
    return a.agentId < b.agentId ? -1 : a.agentId > b.agentId ? 1 : 0;
  };
  const eligible = scored.filter((b) => b.eligible).sort(order);
  eligible.forEach((b, i) => (b.rank = i + 1));
  return [...eligible, ...scored.filter((b) => !b.eligible).sort(order)];
}
