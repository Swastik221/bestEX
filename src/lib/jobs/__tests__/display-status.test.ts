import { describe, expect, it } from "vitest";
import { displayStatus, lifecycleStage, STALE_AFTER_MS } from "../display-status";

const now = Date.parse("2026-12-06T06:00:00.000Z");
const fresh = new Date(now - 60_000).toISOString();
const old = new Date(now - STALE_AFTER_MS - 1).toISOString();

describe("display status", () => {
  it("maps CREATED/BIDDING to the AUCTION stage", () => {
    expect(lifecycleStage("CREATED")).toBe("AUCTION");
    expect(lifecycleStage("BIDDING")).toBe("AUCTION");
    expect(lifecycleStage("SETTLING")).toBe("SETTLING");
  });

  it("shows a fresh auction as open", () => {
    const s = displayStatus({ state: "BIDDING", updatedAt: fresh }, { hasTx: false, now });
    expect([s.label, s.tone, s.derived]).toEqual(["Auction open", "info", false]);
  });

  it("shows an old auction with no transaction as expired, and says nothing was sent", () => {
    const s = displayStatus({ state: "BIDDING", updatedAt: old }, { hasTx: false, now });
    expect([s.label, s.tone, s.derived]).toEqual(["Expired", "neutral", true]);
    expect(s.detail).toMatch(/No on-chain transaction was sent/);
  });

  it("never calls a job with a submitted swap expired", () => {
    const s = displayStatus({ state: "EXECUTING", updatedAt: old }, { hasTx: true, now });
    expect(s.label).toBe("Pending receipt");
    expect(s.tone).toBe("warning");
  });

  it("marks verified-but-unpaid work as pending settlement, not failed", () => {
    const s = displayStatus({ state: "SETTLING", updatedAt: old }, { hasTx: true, now });
    expect([s.label, s.tone]).toEqual(["Pending settlement", "warning"]);
  });

  it("distinguishes agent faults, infra faults and closed auctions", () => {
    expect(displayStatus({ state: "FAILED", updatedAt: old, failureFault: "agent" }, { hasTx: true, now }).label).toBe("Failed: agent");
    expect(displayStatus({ state: "FAILED", updatedAt: old, failureFault: "infra" }, { hasTx: false, now }).label).toBe("Failed: infrastructure");
    const closed = displayStatus({ state: "FAILED", updatedAt: old, failureFault: "none", failureReason: "no eligible bids" }, { hasTx: false, now });
    expect([closed.label, closed.tone, closed.detail]).toEqual(["Closed", "neutral", "no eligible bids"]);
  });

  it("reports completed jobs as good", () => {
    expect(displayStatus({ state: "COMPLETED", updatedAt: old }, { hasTx: true, now }).tone).toBe("good");
  });
});
