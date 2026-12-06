import { describe, expect, it, vi } from "vitest";
import { createSubmitGuard, createSwapRequest, describeApiError, runLifecycle } from "../client";

const INPUT = { tokenIn: "ETH", tokenOut: "USDC", amountInEth: "0.001", recipient: "0x2bC29a55Aa361DD07f913Bbec0dC5189f361a437", maxFeeUsdc: "0.05", maxSlippageBps: "100" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const detail = (state: string, id = "job-1") => ({ job: { id, state }, display: { label: state, detail: `${state} detail` } });

describe("createSwapRequest", () => {
  it("returns the real job id on 201 and sends the operator token header", async () => {
    const f = vi.fn(async () => json(201, detail("BIDDING", "abc-123")));
    const r = await createSwapRequest(INPUT, { token: "op-secret", fetchImpl: f as unknown as typeof fetch });
    expect(r).toMatchObject({ ok: true, jobId: "abc-123" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/jobs");
    expect((init.headers as Record<string, string>)["x-operator-token"]).toBe("op-secret");
    expect(JSON.parse(String(init.body))).toEqual(INPUT);
  });

  it("explains unauthorized requests", async () => {
    const r = await createSwapRequest(INPUT, { fetchImpl: (async () => json(401, { error: "Operator token required for live execution" })) as typeof fetch });
    expect(r).toMatchObject({ ok: false, status: 401 });
    if (!r.ok) expect(r.message).toMatch(/Operator token missing or incorrect/);
  });

  it("surfaces the server's reason when live execution is disabled", async () => {
    const r = await createSwapRequest(INPUT, { fetchImpl: (async () => json(503, { error: "Live execution is disabled on this deployment (OPERATOR_TOKEN not set)" })) as typeof fetch });
    if (!r.ok) expect(r.message).toMatch(/OPERATOR_TOKEN not set/);
  });

  it("maps server field errors", async () => {
    const r = await createSwapRequest(INPUT, { fetchImpl: (async () => json(400, { error: "Invalid swap request", fieldErrors: { recipient: "Enter a valid 0x-prefixed 20-byte EVM address." } })) as typeof fetch });
    expect(r).toMatchObject({ ok: false, status: 400, fieldErrors: { recipient: expect.stringMatching(/valid 0x/) } });
  });

  it("reports a failed auction with the recorded job id", async () => {
    const r = await createSwapRequest(INPUT, { fetchImpl: (async () => json(502, { error: "Auction could not run: rpc down", jobId: "j-9" })) as typeof fetch });
    expect(r).toMatchObject({ ok: false, status: 502, jobId: "j-9", message: "Auction could not run: rpc down" });
  });

  it("never reports success on network failure", async () => {
    const r = await createSwapRequest(INPUT, { fetchImpl: (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch });
    expect(r).toMatchObject({ ok: false, status: 0 });
    if (!r.ok) expect(r.message).toMatch(/Nothing was created/);
  });

  it("does not treat a 200 without a job as success", async () => {
    const r = await createSwapRequest(INPUT, { fetchImpl: (async () => json(200, { hello: "world" })) as typeof fetch });
    expect(r.ok).toBe(false);
  });
});

describe("runLifecycle", () => {
  it("advances one server step at a time to COMPLETED without ever sending a bidId", async () => {
    const states = ["SELECTED", "VERIFYING", "SETTLING", "COMPLETED"];
    const f = vi.fn(async () => json(200, detail(states.shift()!)));
    const seen: string[] = [];
    const r = await runLifecycle<ReturnType<typeof detail>>("job-1", { token: "t", fetchImpl: f as unknown as typeof fetch, onUpdate: (d) => seen.push(d.job.state) });
    expect(r).toMatchObject({ ok: true, finalState: "COMPLETED" });
    expect(seen).toEqual(["SELECTED", "VERIFYING", "SETTLING", "COMPLETED"]);
    for (const call of f.mock.calls as unknown as [string, RequestInit][]) {
      expect(call[0]).toBe("/api/jobs/job-1/advance");
      expect(call[1].body).toBe("{}");
      expect((call[1].headers as Record<string, string>)["x-operator-token"]).toBe("t");
    }
  });

  it("stops on a server error and reports it with the latest real state", async () => {
    const replies = [json(200, detail("SELECTED")), json(409, { error: "Simulation reverted: V4TooLittleReceived(1, 0)", detail: detail("FAILED") })];
    const seen: string[] = [];
    const r = await runLifecycle<ReturnType<typeof detail>>("job-1", { fetchImpl: (async () => replies.shift()!) as typeof fetch, onUpdate: (d) => seen.push(d.job.state) });
    expect(r).toMatchObject({ ok: false, status: 409, message: expect.stringMatching(/V4TooLittleReceived/) });
    expect(seen).toEqual(["SELECTED", "FAILED"]);
  });

  it("stops instead of looping when the state does not progress", async () => {
    const r = await runLifecycle("job-1", { fetchImpl: (async () => json(200, detail("SETTLING"))) as typeof fetch });
    expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/still SETTLING/) });
  });

  it("explains 401 during execution", async () => {
    const r = await runLifecycle("job-1", { fetchImpl: (async () => json(401, { error: "x" })) as typeof fetch });
    if (!r.ok) expect(r.message).toMatch(/Operator token/);
  });
});

describe("duplicate submission guard", () => {
  it("ignores a second submit while the first is pending", async () => {
    const guard = createSubmitGuard();
    let release!: () => void;
    const action = vi.fn(() => new Promise<string>((res) => (release = () => res("done"))));
    const first = guard(action);
    const second = await guard(action);
    expect(second).toBeUndefined();
    release();
    expect(await first).toBe("done");
    expect(action).toHaveBeenCalledTimes(1);
    expect(await guard(async () => "again")).toBe("again");
  });
});

describe("describeApiError", () => {
  it("falls back to a generic message for unknown failures", () => {
    expect(describeApiError(500, null)).toMatch(/server failed/);
  });
});
