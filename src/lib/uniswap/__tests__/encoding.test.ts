import { toFunctionSelector, zeroAddress, type Address } from "viem";
import { describe, expect, it } from "vitest";
import { ETH_USDC_POOL, ETH_USDC_POOL_ID, USDC } from "../config";
import {
  computePoolId, decodeSwapCalldata, decodeV4SwapInput, encodeExactInSingleSwap, encodeExecute, minAmountOut,
} from "../encoding";
import { idealOutAtMid, priceImpactBps } from "../market";

const BUYER = "0x2bC29a55Aa361DD07f913Bbec0dC5189f361a437" as Address;

describe("pool id", () => {
  it("matches the on-chain ETH/USDC 0.30% no-hook pool", () => {
    expect(computePoolId(ETH_USDC_POOL)).toBe(ETH_USDC_POOL_ID);
  });
  it("changes with any key field", () => {
    expect(computePoolId({ ...ETH_USDC_POOL, fee: 500 })).not.toBe(ETH_USDC_POOL_ID);
  });
});

describe("V4_SWAP exact-in single encoding (Universal Router 2.1.2)", () => {
  const swap = { poolKey: ETH_USDC_POOL, zeroForOne: true, amountIn: 10n ** 15n, amountOutMinimum: 3_923_860n, recipient: BUYER };

  it("emits command 0x10 and actions SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE", () => {
    const { commands, inputs } = encodeExactInSingleSwap(swap);
    expect(commands).toBe("0x10");
    expect(inputs).toHaveLength(1);
    expect(decodeV4SwapInput(inputs[0]).actions).toBe("0x060c0e");
  });

  it("round-trips the 6-field ExactInputSingleParams", () => {
    const d = decodeV4SwapInput(encodeExactInSingleSwap(swap).inputs[0]);
    expect(d.swap.poolKey.currency0).toBe(zeroAddress);
    expect(d.swap.poolKey.currency1.toLowerCase()).toBe(USDC.address.toLowerCase());
    expect(d.swap.poolKey.fee).toBe(3000);
    expect(d.swap.poolKey.tickSpacing).toBe(60);
    expect(d.swap.zeroForOne).toBe(true);
    expect(d.swap.amountIn).toBe(10n ** 15n);
    expect(d.swap.amountOutMinimum).toBe(3_923_860n);
    expect(d.swap.minHopPriceX36).toBe(0n);
    expect(d.swap.hookData).toBe("0x");
  });

  it("settles native ETH for exactly amountIn and takes USDC to the recipient (OPEN_DELTA)", () => {
    const d = decodeV4SwapInput(encodeExactInSingleSwap(swap).inputs[0]);
    expect(d.settle).toEqual({ currency: zeroAddress, maxAmount: 10n ** 15n });
    expect(d.take.currency.toLowerCase()).toBe(USDC.address.toLowerCase());
    expect(d.take.recipient).toBe(BUYER);
    expect(d.take.amount).toBe(0n);
  });

  it("swaps settle/take currencies for oneForZero", () => {
    const d = decodeV4SwapInput(encodeExactInSingleSwap({ ...swap, zeroForOne: false }).inputs[0]);
    expect(d.settle.currency.toLowerCase()).toBe(USDC.address.toLowerCase());
    expect(d.take.currency).toBe(zeroAddress);
  });

  it("refuses an unprotected swap (minOut 0) and bad amounts", () => {
    expect(() => encodeExactInSingleSwap({ ...swap, amountOutMinimum: 0n })).toThrow(/amountOutMinimum/);
    expect(() => encodeExactInSingleSwap({ ...swap, amountIn: 0n })).toThrow(/amountIn/);
    expect(() => encodeExactInSingleSwap({ ...swap, amountIn: 1n << 128n })).toThrow(/amountIn/);
  });

  it("recovers on-chain commitments from execute() calldata", () => {
    const { commands, inputs } = encodeExactInSingleSwap(swap);
    const c = decodeSwapCalldata(encodeExecute(commands, inputs, 1_796_533_180n));
    expect(c.deadline).toBe(1_796_533_180n);
    expect(c.swap.amountIn).toBe(10n ** 15n);
    expect(c.swap.amountOutMinimum).toBe(3_923_860n);
    expect(c.take.recipient).toBe(BUYER);
    expect(computePoolId(c.swap.poolKey)).toBe(ETH_USDC_POOL_ID);
  });

  it("rejects calldata that is not our V4_SWAP shape", () => {
    expect(() => decodeSwapCalldata(encodeExecute("0x0b", ["0x"], 1n))).toThrow(/Unsupported command/);
  });

  it("wraps in execute(bytes,bytes[],uint256)", () => {
    const { commands, inputs } = encodeExactInSingleSwap(swap);
    const data = encodeExecute(commands, inputs, 1_800_000_000n);
    expect(data.slice(0, 10)).toBe(toFunctionSelector("execute(bytes,bytes[],uint256)"));
    expect(data.slice(0, 10)).toBe("0x3593564c");
  });
});

describe("slippage and price math", () => {
  it("floors minOut", () => {
    expect(minAmountOut(3_943_578n, 50)).toBe(3_923_860n);
    expect(minAmountOut(1000n, 0)).toBe(1000n);
    expect(() => minAmountOut(1000n, -1)).toThrow();
    expect(() => minAmountOut(1000n, 10_000)).toThrow();
  });

  it("computes no-impact output at mid price after fee", () => {
    const one = 1n << 96n; // price 1.0
    expect(idealOutAtMid(1_000_000n, one, 0, true)).toBe(1_000_000n);
    expect(idealOutAtMid(1_000_000n, one, 3000, true)).toBe(997_000n);
    expect(idealOutAtMid(1_000_000n, 2n * one, 0, true)).toBe(4_000_000n); // price 4
    expect(idealOutAtMid(4_000_000n, 2n * one, 0, false)).toBe(1_000_000n);
  });

  it("reports price impact in bps", () => {
    expect(priceImpactBps(1_000_000n, 990_000n)).toBe(100);
    expect(priceImpactBps(1_000_000n, 1_000_000n)).toBe(0);
  });
});
