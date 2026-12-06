/**
 * Pool state, quotes and the no-impact reference price. All reads accept a
 * blockNumber so a benchmark can be recomputed later by anyone (the public
 * Unichain Sepolia RPC serves historical state).
 */
import type { Hex } from "viem";
import { stateViewAbi, v4QuoterAbi } from "./abis";
import { UNISWAP, type PoolKey, type UnichainClient } from "./config";

const Q192 = 1n << 192n;

export type PoolState = { sqrtPriceX96: bigint; tick: number; lpFee: number; liquidity: bigint; blockNumber: bigint };

export async function getPoolState(client: UnichainClient, poolId: Hex, blockNumber?: bigint): Promise<PoolState> {
  const block = blockNumber ?? (await client.getBlockNumber());
  const [slot0, liquidity] = await Promise.all([
    client.readContract({ address: UNISWAP.stateView, abi: stateViewAbi, functionName: "getSlot0", args: [poolId], blockNumber: block }),
    client.readContract({ address: UNISWAP.stateView, abi: stateViewAbi, functionName: "getLiquidity", args: [poolId], blockNumber: block }),
  ]);
  return { sqrtPriceX96: slot0[0], tick: slot0[1], lpFee: slot0[3], liquidity, blockNumber: block };
}

export async function quoteExactInSingle(
  client: UnichainClient,
  args: { poolKey: PoolKey; zeroForOne: boolean; amountIn: bigint; blockNumber?: bigint },
): Promise<{ amountOut: bigint; gasEstimate: bigint; blockNumber: bigint }> {
  const block = args.blockNumber ?? (await client.getBlockNumber());
  const { result } = await client.simulateContract({
    address: UNISWAP.v4Quoter,
    abi: v4QuoterAbi,
    functionName: "quoteExactInputSingle",
    args: [{ poolKey: args.poolKey, zeroForOne: args.zeroForOne, exactAmount: args.amountIn, hookData: "0x" }],
    blockNumber: block,
  });
  return { amountOut: result[0], gasEstimate: result[1], blockNumber: block };
}

/**
 * Output at the current mid price after the LP fee but with zero price impact.
 * price(token1 per token0) = sqrtPriceX96^2 / 2^192.
 */
export function idealOutAtMid(amountIn: bigint, sqrtPriceX96: bigint, lpFeePips: number, zeroForOne: boolean): bigint {
  const afterFee = (amountIn * BigInt(1_000_000 - lpFeePips)) / 1_000_000n;
  const p2 = sqrtPriceX96 * sqrtPriceX96;
  return zeroForOne ? (afterFee * p2) / Q192 : (afterFee * Q192) / p2;
}

/** Positive = the quote is worse than the no-impact mid price (in basis points). */
export function priceImpactBps(idealOut: bigint, quotedOut: bigint): number {
  if (idealOut === 0n) return 10_000;
  return Number(((idealOut - quotedOut) * 10_000n) / idealOut);
}

/** Human price: token1 per 1 token0 (e.g. USDC per ETH), for display only. */
export function midPrice(sqrtPriceX96: bigint, decimals0: number, decimals1: number): number {
  const p = Number(sqrtPriceX96) / 2 ** 96;
  return p * p * 10 ** (decimals0 - decimals1);
}
