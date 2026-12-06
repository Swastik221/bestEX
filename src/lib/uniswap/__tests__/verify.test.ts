import { encodeAbiParameters, encodeEventTopics, type Address, type Hex, type Log } from "viem";
import { describe, expect, it } from "vitest";
import { erc20Abi, poolManagerAbi } from "../abis";
import { ETH_USDC_POOL_ID, UNISWAP, USDC } from "../config";
import { evaluateExecution, extractSwapEvent, sumTransfers, type ExecutionInputs } from "../verify";

const ROUTER = UNISWAP.universalRouter as Address;
const BUYER = "0x2bC29a55Aa361DD07f913Bbec0dC5189f361a437" as Address;
const OTHER = "0x44676101C7Ed69f1a70955dAe90dbC6009D782E3" as Address;

function swapLog(opts: { address?: Address; poolId?: Hex; amount0: bigint; amount1: bigint; logIndex?: number }): Log {
  return {
    address: opts.address ?? UNISWAP.poolManager,
    topics: encodeEventTopics({ abi: poolManagerAbi, eventName: "Swap", args: { id: opts.poolId ?? ETH_USDC_POOL_ID, sender: ROUTER } }) as [Hex, ...Hex[]],
    data: encodeAbiParameters(
      [{ type: "int128" }, { type: "int128" }, { type: "uint160" }, { type: "uint128" }, { type: "int24" }, { type: "uint24" }],
      [opts.amount0, opts.amount1, 4982867656766123824996934n, 6424328106239152n, -193492, 3000],
    ),
    logIndex: opts.logIndex ?? 0,
  } as unknown as Log;
}

function transferLog(token: Address, from: Address, to: Address, value: bigint): Log {
  return {
    address: token,
    topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }) as [Hex, ...Hex[]],
    data: encodeAbiParameters([{ type: "uint256" }], [value]),
    logIndex: 1,
  } as unknown as Log;
}

describe("receipt parsing", () => {
  it("extracts the Swap event for our pool (swapper deltas: in negative, out positive)", () => {
    const ev = extractSwapEvent([swapLog({ amount0: -(10n ** 15n), amount1: 3_943_578n })], UNISWAP.poolManager, ETH_USDC_POOL_ID);
    expect(ev.amount0).toBe(-(10n ** 15n));
    expect(ev.amount1).toBe(3_943_578n);
    expect(ev.fee).toBe(3000);
    expect(ev.sender).toBe(ROUTER);
  });

  it("ignores Swap logs from other contracts or other pools", () => {
    const logs = [
      swapLog({ address: OTHER, amount0: -1n, amount1: 1n }),
      swapLog({ poolId: `0x${"ab".repeat(32)}`, amount0: -1n, amount1: 1n }),
    ];
    expect(() => extractSwapEvent(logs, UNISWAP.poolManager, ETH_USDC_POOL_ID)).toThrow(/No Swap event/);
  });

  it("rejects ambiguous receipts with two swaps on our pool", () => {
    const logs = [swapLog({ amount0: -1n, amount1: 1n }), swapLog({ amount0: -1n, amount1: 1n, logIndex: 2 })];
    expect(() => extractSwapEvent(logs, UNISWAP.poolManager, ETH_USDC_POOL_ID)).toThrow(/Ambiguous/);
  });

  it("sums only token transfers from the PoolManager to the recipient", () => {
    const logs = [
      transferLog(USDC.address, UNISWAP.poolManager, BUYER, 3_943_578n),
      transferLog(USDC.address, UNISWAP.poolManager, OTHER, 999n),
      transferLog(OTHER, UNISWAP.poolManager, BUYER, 777n),
    ];
    expect(sumTransfers(logs, USDC.address, UNISWAP.poolManager, BUYER)).toBe(3_943_578n);
  });
});

describe("execution verdict", () => {
  const good: ExecutionInputs = {
    status: "success", amountIn: 10n ** 15n, swapIn: -(10n ** 15n), swapOut: 3_943_578n, delivered: 3_943_578n,
    minOut: 3_923_860n, benchmarkOut: 3_943_578n, blockTimestamp: 100n, deadline: 400n, toleranceBps: 50,
  };

  it("passes a clean execution at the benchmark", () => {
    expect(evaluateExecution(good)).toEqual({ pass: true, reasons: [], shortfallBps: 0 });
  });

  it("passes (negative shortfall) when better than benchmark", () => {
    const v = evaluateExecution({ ...good, swapOut: 3_950_000n, delivered: 3_950_000n });
    expect(v.pass).toBe(true);
    expect(v.shortfallBps).toBeLessThan(0);
  });

  it.each([
    ["reverted", { status: "reverted" as const }, /reverted/],
    ["partial fill", { swapIn: -(10n ** 14n) }, /not fully consumed/],
    ["below minOut", { swapOut: 3_900_000n, delivered: 3_900_000n }, /< minOut/],
    ["delivery mismatch", { delivered: 3_000_000n }, /recipient received/],
    ["after deadline", { blockTimestamp: 401n }, /after deadline/],
    ["shortfall over tolerance", { benchmarkOut: 4_000_000n }, /shortfall/],
  ])("fails: %s", (_name, patch, reason) => {
    const v = evaluateExecution({ ...good, ...patch });
    expect(v.pass).toBe(false);
    expect(v.reasons.join("; ")).toMatch(reason);
  });
});
