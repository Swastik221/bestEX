/**
 * Independent execution verifier. Works only from on-chain data: the
 * transaction, its receipt, the block, and a benchmark quote recomputed at the
 * block before execution (N-1), which anyone can reproduce.
 *
 * Units: amounts are atomic units of the output token; fees are wei.
 */
import { decodeEventLog, isAddressEqual, type Address, type Hex, type Log } from "viem";
import { erc20Abi, poolManagerAbi } from "./abis";
import { CHAIN, UNISWAP, type PoolKey, type UnichainClient } from "./config";
import { getPoolState, idealOutAtMid, priceImpactBps, quoteExactInSingle } from "./market";

export type SwapEvent = {
  poolId: Hex;
  sender: Address;
  amount0: bigint;
  amount1: bigint;
  sqrtPriceX96: bigint;
  liquidity: bigint;
  tick: number;
  fee: number;
  logIndex: number;
};

/** The single PoolManager Swap log for `poolId`. Throws if absent or ambiguous. */
export function extractSwapEvent(logs: readonly Log[], poolManager: Address, poolId: Hex): SwapEvent {
  const found: SwapEvent[] = [];
  for (const log of logs) {
    if (!isAddressEqual(log.address, poolManager)) continue;
    try {
      const ev = decodeEventLog({ abi: poolManagerAbi, data: log.data, topics: log.topics });
      if (ev.eventName !== "Swap" || ev.args.id.toLowerCase() !== poolId.toLowerCase()) continue;
      found.push({ poolId: ev.args.id, sender: ev.args.sender, amount0: ev.args.amount0, amount1: ev.args.amount1,
        sqrtPriceX96: ev.args.sqrtPriceX96, liquidity: ev.args.liquidity, tick: ev.args.tick, fee: ev.args.fee,
        logIndex: log.logIndex ?? -1 });
    } catch {
      /* not a Swap event */
    }
  }
  if (found.length === 0) throw new Error(`No Swap event for pool ${poolId}`);
  if (found.length > 1) throw new Error(`Ambiguous: ${found.length} Swap events for pool ${poolId}`);
  return found[0];
}

/** Sum of ERC20 `token` transferred from `from` to `to` in these logs. */
export function sumTransfers(logs: readonly Log[], token: Address, from: Address, to: Address): bigint {
  let total = 0n;
  for (const log of logs) {
    if (!isAddressEqual(log.address, token)) continue;
    try {
      const ev = decodeEventLog({ abi: erc20Abi, data: log.data, topics: log.topics });
      if (ev.eventName === "Transfer" && isAddressEqual(ev.args.from, from) && isAddressEqual(ev.args.to, to)) {
        total += ev.args.value;
      }
    } catch {
      /* not a Transfer */
    }
  }
  return total;
}

export type ExecutionInputs = {
  status: "success" | "reverted";
  amountIn: bigint;
  /** Swap event deltas are the swapper's: negative = paid in, positive = received. */
  swapIn: bigint;
  swapOut: bigint;
  delivered: bigint;
  minOut: bigint;
  benchmarkOut: bigint;
  blockTimestamp: bigint;
  deadline: bigint;
  toleranceBps: number;
};

export type ExecutionVerdict = { pass: boolean; reasons: string[]; shortfallBps: number };

/** Pure pass/fail rules. shortfallBps > 0 means worse than the benchmark. */
export function evaluateExecution(x: ExecutionInputs): ExecutionVerdict {
  const reasons: string[] = [];
  if (x.status !== "success") reasons.push("transaction reverted");
  if (x.swapIn !== -x.amountIn) reasons.push(`input not fully consumed: swap delta ${x.swapIn}, expected -${x.amountIn}`);
  if (x.swapOut <= 0n) reasons.push(`no output in swap event (${x.swapOut})`);
  if (x.delivered !== x.swapOut) reasons.push(`recipient received ${x.delivered}, swap produced ${x.swapOut}`);
  if (x.delivered < x.minOut) reasons.push(`delivered ${x.delivered} < minOut ${x.minOut}`);
  if (x.blockTimestamp > x.deadline) reasons.push(`mined at ${x.blockTimestamp} after deadline ${x.deadline}`);
  const shortfallBps =
    x.benchmarkOut === 0n ? 10_000 : Number(((x.benchmarkOut - x.delivered) * 10_000n) / x.benchmarkOut);
  if (shortfallBps > x.toleranceBps) reasons.push(`shortfall ${shortfallBps} bps > tolerance ${x.toleranceBps} bps`);
  return { pass: reasons.length === 0, reasons, shortfallBps };
}

export type SwapExpectation = {
  txHash: Hex;
  executor: Address;
  recipient: Address;
  poolKey: PoolKey;
  poolId: Hex;
  zeroForOne: boolean;
  amountIn: bigint;
  minOut: bigint;
  deadline: bigint;
  toleranceBps: number;
};

/**
 * Unichain serves pre-confirmation receipts (Flashblocks) before the sealed block
 * is queryable on every RPC backend, so poll until the block is available.
 */
export async function waitForBlock(client: UnichainClient, blockNumber: bigint, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await client.getBlock({ blockNumber });
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await new Promise((r) => setTimeout(r, 1_500));
    }
  }
}

export async function verifySwapTransaction(client: UnichainClient, exp: SwapExpectation) {
  const reasons: string[] = [];
  const firstReceipt = await client.getTransactionReceipt({ hash: exp.txHash });
  const block = await waitForBlock(client, firstReceipt.blockNumber);
  // Re-read after the block is sealed so we verify canonical data, not a pre-confirmation.
  const [tx, receipt] = await Promise.all([
    client.getTransaction({ hash: exp.txHash }),
    client.getTransactionReceipt({ hash: exp.txHash }),
  ]);
  if (receipt.blockHash !== block.hash) reasons.push(`receipt block ${receipt.blockHash} != sealed block ${block.hash}`);

  const txChainId = "chainId" in tx ? tx.chainId : undefined;
  if (tx.type === "deposit") reasons.push("deposit transactions are not swaps");
  if (txChainId !== undefined && txChainId !== CHAIN.id) reasons.push(`wrong chain ${txChainId}`);
  if (!isAddressEqual(tx.from, exp.executor)) reasons.push(`sent by ${tx.from}, expected executor ${exp.executor}`);
  if (!tx.to || !isAddressEqual(tx.to, UNISWAP.universalRouter)) reasons.push(`sent to ${tx.to}, expected Universal Router`);
  if (tx.value !== exp.amountIn) reasons.push(`msg.value ${tx.value} != amountIn ${exp.amountIn}`);

  const tokenOut = exp.zeroForOne ? exp.poolKey.currency1 : exp.poolKey.currency0;
  if (BigInt(tokenOut) === 0n) throw new Error("Native-ETH output verification not implemented");

  let swap: SwapEvent | null = null;
  try {
    swap = extractSwapEvent(receipt.logs, UNISWAP.poolManager, exp.poolId);
  } catch (err) {
    reasons.push(err instanceof Error ? err.message : String(err));
  }
  const delivered = sumTransfers(receipt.logs, tokenOut, UNISWAP.poolManager, exp.recipient);

  // Benchmark: state at the end of block N-1, i.e. before any tx in the execution block.
  const benchmarkBlock = receipt.blockNumber - 1n;
  const [benchmark, stateBefore] = await Promise.all([
    quoteExactInSingle(client, { poolKey: exp.poolKey, zeroForOne: exp.zeroForOne, amountIn: exp.amountIn, blockNumber: benchmarkBlock }),
    getPoolState(client, exp.poolId, benchmarkBlock),
  ]);
  const ideal = idealOutAtMid(exp.amountIn, stateBefore.sqrtPriceX96, stateBefore.lpFee, exp.zeroForOne);

  const verdict = evaluateExecution({
    status: receipt.status,
    amountIn: exp.amountIn,
    swapIn: swap ? (exp.zeroForOne ? swap.amount0 : swap.amount1) : 0n,
    swapOut: swap ? (exp.zeroForOne ? swap.amount1 : swap.amount0) : 0n,
    delivered,
    minOut: exp.minOut,
    benchmarkOut: benchmark.amountOut,
    blockTimestamp: block.timestamp,
    deadline: exp.deadline,
    toleranceBps: exp.toleranceBps,
  });

  const l2FeeWei = receipt.gasUsed * receipt.effectiveGasPrice;
  const l1FeeWei = (receipt as { l1Fee?: bigint | null }).l1Fee ?? 0n;
  return {
    pass: reasons.length === 0 && verdict.pass,
    reasons: [...reasons, ...verdict.reasons],
    txHash: exp.txHash,
    blockNumber: receipt.blockNumber,
    blockTimestamp: block.timestamp,
    status: receipt.status,
    executor: tx.from,
    recipient: exp.recipient,
    amountIn: exp.amountIn,
    delivered,
    minOut: exp.minOut,
    swapEvent: swap,
    benchmark: {
      method: "V4Quoter.quoteExactInputSingle at block N-1",
      blockNumber: benchmarkBlock,
      quoteOut: benchmark.amountOut,
      midPriceIdealOut: ideal,
      sqrtPriceX96: stateBefore.sqrtPriceX96,
      liquidity: stateBefore.liquidity,
      priceImpactBps: priceImpactBps(ideal, benchmark.amountOut),
    },
    shortfallBps: verdict.shortfallBps,
    toleranceBps: exp.toleranceBps,
    costs: { gasUsed: receipt.gasUsed, effectiveGasPrice: receipt.effectiveGasPrice, l2FeeWei, l1FeeWei, totalFeeWei: l2FeeWei + l1FeeWei },
  };
}
export type SwapVerification = Awaited<ReturnType<typeof verifySwapTransaction>>;
