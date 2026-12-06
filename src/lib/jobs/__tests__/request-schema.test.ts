import { describe, expect, it } from "vitest";
import { MAX_AMOUNT_IN_WEI, MAX_SLIPPAGE_BPS } from "../../orchestrator/orchestrator";
import { LIMITS, parseUnitsStrict, validateSwapRequest } from "../request-schema";

const VALID = {
  tokenIn: "ETH",
  tokenOut: "USDC",
  amountInEth: "0.001",
  recipient: "0x2bC29a55Aa361DD07f913Bbec0dC5189f361a437",
  maxFeeUsdc: "0.05",
  maxSlippageBps: "100",
};
const errorsFor = (patch: Record<string, unknown>, requireRecipient = true) => {
  const r = validateSwapRequest({ ...VALID, ...patch }, { requireRecipient });
  return r.ok ? {} : r.fieldErrors;
};

describe("swap request validation", () => {
  it("accepts a valid request and converts to exact atomic units", () => {
    const r = validateSwapRequest(VALID, { requireRecipient: true });
    expect(r).toEqual({
      ok: true,
      value: { tokenIn: "ETH", tokenOut: "USDC", amountInWei: 10n ** 15n, maxFeeAtomic: 50_000n, maxSlippageBps: 100, recipient: VALID.recipient },
    });
  });

  it("matches the orchestrator's server limits", () => {
    expect(LIMITS.maxAmountWei).toBe(MAX_AMOUNT_IN_WEI);
    expect(LIMITS.maxSlippageBps).toBe(MAX_SLIPPAGE_BPS);
  });

  it.each([
    ["0", /greater than 0/],
    ["-1", /plain decimal/],
    ["abc", /plain decimal/],
    ["1e-3", /plain decimal/],
    ["0.02", /at most 0.01 ETH/],
    [`0.${"1".repeat(19)}`, /max 18 decimals/],
  ])("rejects amount %s", (amountInEth, msg) => {
    expect(errorsFor({ amountInEth }).amountInEth).toMatch(msg);
  });

  it.each(["0x123", "2bC29a55Aa361DD07f913Bbec0dC5189f361a437", "0xZZC29a55Aa361DD07f913Bbec0dC5189f361a437", "vitalik.eth"])(
    "rejects invalid wallet %s",
    (recipient) => expect(errorsFor({ recipient }).recipient).toMatch(/valid 0x/),
  );

  it("reports every missing required field", () => {
    const r = validateSwapRequest({}, { requireRecipient: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.fieldErrors).sort()).toEqual(["amountInEth", "maxFeeUsdc", "maxSlippageBps", "recipient"]);
  });

  it("allows an omitted recipient only when the caller permits a default", () => {
    expect(validateSwapRequest({ ...VALID, recipient: undefined }, { requireRecipient: false })).toMatchObject({ ok: true, value: { recipient: null } });
  });

  it.each([
    ["0", /greater than 0/],
    ["1.5", /at most 1 USDC/],
    ["0.0000001", /max 6 decimals/],
  ])("validates max fee %s", (maxFeeUsdc, msg) => expect(errorsFor({ maxFeeUsdc }).maxFeeUsdc).toMatch(msg));

  it.each([
    ["0", /between 1 and 300/],
    ["301", /between 1 and 300/],
    ["1.5", /whole number/],
    ["", /Enter a maximum slippage/],
  ])("validates slippage %s", (maxSlippageBps, msg) => expect(errorsFor({ maxSlippageBps }).maxSlippageBps).toMatch(msg));

  it("rejects unsupported token pairs", () => {
    expect(errorsFor({ tokenIn: "USDC", tokenOut: "ETH" }).tokenIn).toMatch(/ETH → USDC only/);
  });

  it("parses decimals exactly", () => {
    expect(parseUnitsStrict("0.000001", 6)).toBe(1n);
    expect(parseUnitsStrict("1", 18)).toBe(10n ** 18n);
    expect(parseUnitsStrict(".5", 6)).toBeNull();
  });
});
