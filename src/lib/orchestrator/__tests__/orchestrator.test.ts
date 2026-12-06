/**
 * Orchestrator state-machine logic with FAKE ports (no chain access). The live
 * path is exercised by real transactions via scripts, not by these tests.
 */
import type { Client } from "@libsql/client";
import type { Address, Hex } from "viem";
import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryDb } from "../../db/client";
import { getAgentStats } from "../../auction/reputation";
import { getJob, listBids, listEvents, transitionJob } from "../../jobs/repository";
import type { SwapVerification } from "../../uniswap/verify";
import { SimulationRevertError } from "../../uniswap/execute";
import {
  advanceJob, createSwapJob, executeJob, runAuction, selectWinner, verifyJob, type OrchestratorPorts,
} from "../orchestrator";

const BUYER = "0x2bC29a55Aa361DD07f913Bbec0dC5189f361a437" as Address;
const ADDR: Record<string, Address> = {
  "agent-1": "0x2fB4777e4901818bFA1e08Be30CF4A736CF618E0",
  "agent-2": "0x8Eb989aE0A83613096c98a55531927385B132C35",
  "agent-3": "0x44676101C7Ed69f1a70955dAe90dbC6009D782E3",
};
const TX = `0x${"ab".repeat(32)}` as Hex;

function fakeVerification(pass: boolean): SwapVerification {
  return {
    pass, reasons: pass ? [] : ["delivered 1 < minOut 2"], delivered: 3_943_578n, shortfallBps: 0,
    benchmark: { quoteOut: 3_943_578n, blockNumber: 99n, priceImpactBps: 0 }, costs: { totalFeeWei: 190_000_000_000n },
  } as unknown as SwapVerification;
}

function ports(overrides: Partial<OrchestratorPorts> = {}, db?: Client): OrchestratorPorts {
  return {
    agentAddress: (id) => ADDR[id],
    quote: async () => ({ amountOut: 3_943_578n, blockNumber: 100n }),
    inventory: async () => 10n ** 16n,
    execute: async ({ onSubmitted }) => {
      await onSubmitted({ hash: TX, deadline: 2_000_000_000n, quotedOut: 3_943_578n, quoteBlock: 101n });
      return { hash: TX, blockNumber: 102n, status: "success" };
    },
    verify: async () => fakeVerification(true),
    pay: async (jobId) => {
      // Stands in for the x402 settle route, which completes the job after ledger confirmation.
      if (db) await transitionJob(db, jobId, "SETTLING", "COMPLETED", { kind: "settled", data: { fake: true } });
      return { status: 200, body: {} };
    },
    classifyExecutionError: (err) => (err instanceof SimulationRevertError ? "agent" : "infra"),
    ...overrides,
  };
}

let db: Client;
const newJob = () =>
  createSwapJob(db, { buyerEvmAddress: BUYER, amountInWei: 10n ** 15n, maxFeeAtomic: 50_000n, maxSlippageBps: 100 });

beforeEach(async () => {
  db = await createMemoryDb();
});

describe("happy path", () => {
  it("walks CREATED -> ... -> COMPLETED and credits the winner's reputation", async () => {
    const p = ports({}, db);
    const job = await newJob();
    const states: string[] = [];
    for (let i = 0; i < 6; i++) {
      const j = await advanceJob(db, p, job.id);
      states.push(j.state);
      if (j.state === "COMPLETED") break;
    }
    expect(states).toEqual(["BIDDING", "SELECTED", "VERIFYING", "SETTLING", "COMPLETED"]);
    const final = (await getJob(db, job.id))!;
    expect(final.benchmarkQuoteOut).toBe("3943578");
    const bids = await listBids(db, job.id);
    expect(bids).toHaveLength(3);
    expect(bids.find((b) => b.id === final.winningBidId)?.rank).toBe(1);
    const ex = (await db.execute(`SELECT * FROM executions`)).rows[0];
    expect(ex.tx_hash).toBe(TX);
    expect(ex.status).toBe("MINED");
    expect(ex.min_amount_out).toBe(bids[0].minAmountOut); // the bid's guarantee is the on-chain amountOutMinimum
    const winner = bids.find((b) => b.id === final.winningBidId)!.agentId;
    const stats = await getAgentStats(db);
    expect(stats[winner].successes).toBe(1);
    expect(stats[winner].reliabilityBps).toBe(8333);
  });
});

describe("auction", () => {
  it("records declines for agents without inventory", async () => {
    const job = await newJob();
    await runAuction(db, ports({ inventory: async (a) => (a === ADDR["agent-1"] ? 10n ** 16n : 0n) }), job.id);
    expect((await listBids(db, job.id)).map((b) => b.agentId)).toEqual(["agent-1"]);
    const declines = (await listEvents(db, job.id)).filter((e) => e.kind === "bid_declined");
    expect(declines).toHaveLength(2);
  });

  it("fails with fault 'none' when nothing is eligible", async () => {
    const job = await createSwapJob(db, { buyerEvmAddress: BUYER, amountInWei: 10n ** 15n, maxFeeAtomic: 1n, maxSlippageBps: 100 });
    await runAuction(db, ports(), job.id);
    const j = (await getJob(db, job.id))!;
    expect(j.state).toBe("FAILED");
    expect(j.failureFault).toBe("none");
  });

  it("fails as infra (not agent) when the benchmark quote cannot be fetched", async () => {
    const job = await newJob();
    await expect(runAuction(db, ports({ quote: async () => { throw new Error("rpc down"); } }), job.id)).rejects.toThrow();
    expect((await getJob(db, job.id))!.failureFault).toBe("infra");
  });

  it("refuses to select an ineligible bid", async () => {
    const job = await createSwapJob(db, { buyerEvmAddress: BUYER, amountInWei: 10n ** 15n, maxFeeAtomic: 20_000n, maxSlippageBps: 100 });
    const bids = await runAuction(db, ports(), job.id);
    const bad = bids.find((b) => !b.eligible)!;
    await expect(selectWinner(db, job.id, { bidId: bad.id })).rejects.toThrow(/ineligible/);
  });
});

describe("execution fault attribution", () => {
  async function selected(p: OrchestratorPorts) {
    const job = await newJob();
    await runAuction(db, p, job.id);
    await selectWinner(db, job.id);
    return job.id;
  }

  it("blames the agent when its guarantee cannot be met (simulation revert)", async () => {
    const p = ports({ execute: async () => { throw new SimulationRevertError("V4TooLittleReceived(2, 1)"); } });
    const id = await selected(p);
    await executeJob(db, p, id);
    const j = (await getJob(db, id))!;
    expect([j.state, j.failureFault]).toEqual(["FAILED", "agent"]);
    const winner = (await listBids(db, id)).find((b) => b.id === j.winningBidId)!.agentId;
    expect((await getAgentStats(db))[winner].agentFaults).toBe(1);
  });

  it("does not blame the agent for infrastructure errors", async () => {
    const p = ports({ execute: async () => { throw new Error("ECONNRESET"); } });
    const id = await selected(p);
    await executeJob(db, p, id);
    const j = (await getJob(db, id))!;
    expect([j.state, j.failureFault]).toEqual(["FAILED", "infra"]);
    const winner = (await listBids(db, id)).find((b) => b.id === j.winningBidId)!.agentId;
    const s = (await getAgentStats(db))[winner];
    expect(s.agentFaults).toBe(0);
    expect(s.infraFaults).toBe(1);
    expect(s.reliabilityBps).toBe(8000);
  });

  it("stays EXECUTING with the tx hash when the receipt is lost after submission", async () => {
    const p = ports({
      execute: async ({ onSubmitted }) => {
        await onSubmitted({ hash: TX, deadline: 1n, quotedOut: 1n, quoteBlock: 1n });
        throw new Error("receipt timeout");
      },
    });
    const id = await selected(p);
    await executeJob(db, p, id);
    expect((await getJob(db, id))!.state).toBe("EXECUTING");
    expect((await db.execute(`SELECT tx_hash FROM executions`)).rows[0].tx_hash).toBe(TX);
  });

  it("can never execute the same job twice", async () => {
    const p = ports();
    const id = await selected(p);
    await executeJob(db, p, id);
    await expect(executeJob(db, p, id)).rejects.toThrow();
    expect((await db.execute(`SELECT COUNT(*) AS n FROM executions`)).rows[0].n).toBe(1);
  });
});

describe("verification", () => {
  async function verifying(p: OrchestratorPorts) {
    const job = await newJob();
    await runAuction(db, p, job.id);
    await selectWinner(db, job.id);
    await executeJob(db, p, job.id);
    return job.id;
  }

  it("fails the job (agent fault) when the verifier rejects the execution", async () => {
    const p = ports({ verify: async () => fakeVerification(false) });
    const id = await verifying(p);
    await verifyJob(db, p, id);
    const j = (await getJob(db, id))!;
    expect([j.state, j.failureFault]).toEqual(["FAILED", "agent"]);
  });

  it("keeps VERIFYING and retryable when the verifier itself errors", async () => {
    let calls = 0;
    const p = ports({
      verify: async () => {
        if (calls++ === 0) throw new Error("block not found");
        return fakeVerification(true);
      },
    });
    const id = await verifying(p);
    await expect(verifyJob(db, p, id)).rejects.toThrow(/block not found/);
    expect((await getJob(db, id))!.state).toBe("VERIFYING");
    await verifyJob(db, p, id);
    expect((await getJob(db, id))!.state).toBe("SETTLING");
  });
});
