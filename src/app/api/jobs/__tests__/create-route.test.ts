/**
 * POST /api/jobs end to end through the real route, auth gate, validation and
 * orchestrator, with an in-memory database and FAKE chain ports (no network).
 */
import type { Client } from "@libsql/client";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryDb } from "@/lib/db/client";
import type { OrchestratorPorts } from "@/lib/orchestrator/orchestrator";

let memDb: Client;
let quoteFails = false;

vi.mock("@/lib/db/client", async (orig) => ({ ...(await orig<typeof import("@/lib/db/client")>()), getDb: async () => memDb }));
vi.mock("@/lib/orchestrator/live-ports", () => ({
  createLivePorts: (): OrchestratorPorts => ({
    agentAddress: () => "0x2fB4777e4901818bFA1e08Be30CF4A736CF618E0",
    quote: async () => {
      if (quoteFails) throw new Error("rpc down");
      return { amountOut: 3_943_578n, blockNumber: 100n };
    },
    inventory: async () => 10n ** 16n,
    execute: async () => { throw new Error("execute must not be called by job creation"); },
    verify: async () => { throw new Error("verify must not be called by job creation"); },
    pay: async () => { throw new Error("pay must not be called by job creation"); },
    classifyExecutionError: () => "infra",
  }),
}));

const { POST } = await import("../route");

const BUYER = "0x2bC29a55Aa361DD07f913Bbec0dC5189f361a437";
const VALID = { tokenIn: "ETH", tokenOut: "USDC", amountInEth: "0.001", recipient: BUYER, maxFeeUsdc: "0.05", maxSlippageBps: "100" };
const post = (body: unknown, token?: string) =>
  POST(
    new NextRequest("http://localhost/api/jobs", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "content-type": "application/json", ...(token ? { "x-operator-token": token } : {}) },
    }),
  );
const jobCount = async () => Number((await memDb.execute("SELECT COUNT(*) AS n FROM jobs")).rows[0].n);

beforeEach(async () => {
  memDb = await createMemoryDb();
  quoteFails = false;
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("OPERATOR_TOKEN", "operator-test-token");
});
afterEach(() => vi.unstubAllEnvs());

describe("authorization (unchanged security model)", () => {
  it("is disabled in production when no OPERATOR_TOKEN is configured", async () => {
    vi.stubEnv("OPERATOR_TOKEN", "");
    const res = await post(VALID, "anything");
    expect(res.status).toBe(503);
    expect(await jobCount()).toBe(0);
  });

  it("rejects a missing or wrong operator token before touching anything", async () => {
    expect((await post(VALID)).status).toBe(401);
    expect((await post(VALID, "wrong-token")).status).toBe(401);
    expect(await jobCount()).toBe(0);
  });
});

describe("server-side validation", () => {
  it("rejects an invalid wallet instead of silently replacing it", async () => {
    const res = await post({ ...VALID, recipient: "0x1234" }, "operator-test-token");
    expect(res.status).toBe(400);
    expect((await res.json()).fieldErrors.recipient).toMatch(/valid 0x/);
    expect(await jobCount()).toBe(0);
  });

  it("rejects out-of-range amounts, fees and slippage", async () => {
    const res = await post({ ...VALID, amountInEth: "5", maxFeeUsdc: "0", maxSlippageBps: "999" }, "operator-test-token");
    const body = await res.json();
    expect(res.status).toBe(400);
    expect(Object.keys(body.fieldErrors).sort()).toEqual(["amountInEth", "maxFeeUsdc", "maxSlippageBps"]);
  });

  it("rejects a non-JSON body", async () => {
    expect((await post("not json", "operator-test-token")).status).toBe(400);
  });
});

describe("creation runs the real auction logic", () => {
  it("creates a job, runs the auction and returns 201 with ranked bids", async () => {
    const res = await post(VALID, "operator-test-token");
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.job.state).toBe("BIDDING");
    expect(body.job.buyerEvmAddress).toBe(BUYER);
    expect(body.job.benchmarkQuoteOut).toBe("3943578");
    expect(body.bids).toHaveLength(3);
    expect(body.bids.filter((b: { rank: number | null }) => b.rank === 1)).toHaveLength(1);
    expect(body.job.winningBidId).toBeNull(); // creation never selects or executes
  });

  it("defaults the recipient to the demo buyer agent only when omitted", async () => {
    vi.stubEnv("BUYER_EVM_PRIVATE_KEY", `0x${"11".repeat(32)}`);
    const { recipient: _omit, ...noRecipient } = VALID;
    void _omit;
    const res = await post(noRecipient, "operator-test-token");
    expect(res.status).toBe(201);
    expect((await res.json()).job.buyerEvmAddress).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });

  it("returns 502 with the recorded job id when the auction cannot run", async () => {
    quoteFails = true;
    const res = await post(VALID, "operator-test-token");
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).toMatch(/Auction could not run: rpc down/);
    const row = (await memDb.execute({ sql: "SELECT state, failure_fault FROM jobs WHERE id = ?", args: [body.jobId] })).rows[0];
    expect([row.state, row.failure_fault]).toEqual(["FAILED", "infra"]);
  });
});
