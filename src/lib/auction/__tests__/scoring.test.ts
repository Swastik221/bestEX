import { describe, expect, it } from "vitest";
import { AGENT_PROFILES, getProfile } from "../profiles";
import { isDecline, proposeBid, rankBids, reliabilityBps, scoreBid, type AuctionContext, type BidProposal } from "../scoring";

const ctx: AuctionContext = { quoteOut: 3_943_578n, amountIn: 10n ** 15n, maxFeeAtomic: 50_000n, maxSlippageBps: 100 };
const fresh = { successes: 0, agentFaults: 0, avgShortfallBps: null };
const funded = { balanceWei: 10n ** 16n, requiredWei: 10n ** 15n + 10n ** 12n };

describe("reliability", () => {
  it("starts at the Beta(4,1) prior of 80%", () => expect(reliabilityBps({ successes: 0, agentFaults: 0 })).toBe(8000));
  it("rises with successes and falls with agent faults", () => {
    expect(reliabilityBps({ successes: 5, agentFaults: 0 })).toBe(9000);
    expect(reliabilityBps({ successes: 0, agentFaults: 3 })).toBe(5000);
  });
});

describe("bid generation (simulated strategies)", () => {
  it("prices the on-chain guarantee from the quote and the agent's slippage", () => {
    const b = proposeBid(getProfile("agent-1"), ctx, fresh, funded);
    if (isDecline(b)) throw new Error("unexpected decline");
    expect(b.minAmountOut).toBe((3_943_578n * 9_970n) / 10_000n);
    expect(b.expectedAmountOut).toBe(3_943_578n);
    expect(b.feeAtomic).toBe(15_000n + (3_943_578n * 10n) / 10_000n);
    expect(b.reliabilityBps).toBe(8000);
  });

  it("discounts expected output by verified historical shortfall", () => {
    const b = proposeBid(getProfile("agent-1"), ctx, { successes: 3, agentFaults: 0, avgShortfallBps: 20 }, funded);
    if (isDecline(b)) throw new Error("unexpected decline");
    expect(b.expectedAmountOut).toBe((3_943_578n * 9_980n) / 10_000n);
  });

  it("declines without inventory instead of bidding", () => {
    const d = proposeBid(getProfile("agent-2"), ctx, fresh, { balanceWei: 0n, requiredWei: 1n });
    expect(isDecline(d) && d.reason).toMatch(/insufficient inventory/);
  });
});

describe("ranking", () => {
  const bids = AGENT_PROFILES.map((p) => proposeBid(p, ctx, fresh, funded)).filter((b): b is BidProposal => !isDecline(b));

  it("is deterministic regardless of input order", () => {
    const a = rankBids(bids, ctx).map((b) => b.agentId);
    const b = rankBids([...bids].reverse(), ctx).map((b) => b.agentId);
    expect(a).toEqual(b);
  });

  it("orders eligible bids by score and assigns ranks 1..n", () => {
    const ranked = rankBids(bids, ctx);
    const eligible = ranked.filter((b) => b.eligible);
    for (let i = 1; i < eligible.length; i++) expect(eligible[i - 1].score >= eligible[i].score).toBe(true);
    expect(eligible.map((b) => b.rank)).toEqual(eligible.map((_, i) => i + 1));
  });

  it("marks bids over the buyer's fee cap or below the slippage floor ineligible", () => {
    const tight = rankBids(bids, { ...ctx, maxFeeAtomic: 10_000n, maxSlippageBps: 50 });
    const vega = tight.find((b) => b.agentId === "agent-2")!; // 100 bps guarantee > 50 bps floor
    const orion = tight.find((b) => b.agentId === "agent-3")!; // fee > 0.01
    expect(vega.eligible).toBe(false);
    expect(vega.ineligibleReasons.join()).toMatch(/floor/);
    expect(orion.eligible).toBe(false);
    expect(orion.ineligibleReasons.join()).toMatch(/fee/);
    expect(orion.rank).toBeNull();
  });

  it("lets reliability flip the winner", () => {
    const x: BidProposal = { agentId: "x", expectedAmountOut: 1_000_000n, minAmountOut: 990_000n, feeAtomic: 10_000n, reliabilityBps: 6000 };
    const y: BidProposal = { ...x, agentId: "y", feeAtomic: 20_000n, reliabilityBps: 9500 };
    expect(scoreBid(y) > scoreBid(x)).toBe(true);
    expect(rankBids([x, y], { ...ctx, quoteOut: 1_000_000n })[0].agentId).toBe("y");
  });

  it("breaks exact score ties by lower fee, then agent id", () => {
    const a: BidProposal = { agentId: "b", expectedAmountOut: 100n, minAmountOut: 100n, feeAtomic: 0n, reliabilityBps: 10000 };
    const c: BidProposal = { ...a, agentId: "a" };
    expect(rankBids([a, c], { ...ctx, quoteOut: 100n }).map((b) => b.agentId)).toEqual(["a", "b"]);
  });
});
