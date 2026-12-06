/**
 * Plan -> simulate -> send for a single-pool exact-input swap. A plan is only
 * sendable after an eth_call simulation of the exact calldata succeeds against
 * the executor's real balance. Server-only (wallet clients hold agent keys).
 */
import {
  BaseError,
  ContractFunctionRevertedError,
  RawContractError,
  createWalletClient,
  decodeErrorResult,
  http,
  type Address,
  type Hex,
  type StateOverride,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { universalRouterAbi } from "./abis";
import { CHAIN, UNISWAP, rpcUrl, type PoolKey, type UnichainClient } from "./config";
import { computePoolId, encodeExactInSingleSwap, encodeExecute, minAmountOut } from "./encoding";
import { getPoolState, idealOutAtMid, priceImpactBps, quoteExactInSingle } from "./market";

export type SwapPlan = {
  executor: Address;
  recipient: Address;
  poolKey: PoolKey;
  poolId: Hex;
  zeroForOne: boolean;
  amountIn: bigint;
  quoteBlock: bigint;
  quotedOut: bigint;
  midPriceIdealOut: bigint;
  priceImpactBps: number;
  slippageBps: number;
  minOut: bigint;
  deadline: bigint;
  to: Address;
  data: Hex;
  value: bigint;
  gasEstimate: bigint;
  gasLimit: bigint;
  maxFeePerGas: bigint;
  l1FeeEstimate: bigint;
  /** amountIn + gasLimit * maxFeePerGas + 1.5 * l1Fee: the most this tx can cost the executor. */
  maxTotalCostWei: bigint;
};

/** The swap would revert (e.g. the guaranteed minOut is no longer reachable). Attributable to the executing agent. */
export class SimulationRevertError extends Error {}
/** The pool cannot fill the size within the impact limit. Attributable to the agent that bid. */
export class PriceImpactError extends Error {}

/** First hex revert payload anywhere in the cause chain (Unichain's RPC puts it on RpcRequestError.data). */
function findRevertData(err: unknown): Hex | undefined {
  for (let e = err as { data?: unknown; cause?: unknown } | undefined, i = 0; e && i < 10; e = e.cause as typeof e, i++) {
    if (e instanceof RawContractError && typeof e.data === "string") return e.data as Hex;
    if (typeof e.data === "string" && /^0x[0-9a-fA-F]{8,}$/.test(e.data)) return e.data as Hex;
  }
  return undefined;
}

/** Decodes a Universal Router revert into a readable reason. */
export function describeRevert(err: unknown): string {
  if (err instanceof BaseError) {
    const reverted = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError && reverted.data) {
      return `${reverted.data.errorName}(${(reverted.data.args ?? []).join(", ")})`;
    }
    const data = findRevertData(err);
    if (data && data !== "0x") {
      try {
        const decoded = decodeErrorResult({ abi: universalRouterAbi, data });
        return `${decoded.errorName}(${(decoded.args ?? []).join(", ")})`;
      } catch {
        return `revert data ${data}`;
      }
    }
    return err.shortMessage;
  }
  return err instanceof Error ? err.message : String(err);
}

export async function planSwap(
  client: UnichainClient,
  args: {
    executor: Address;
    recipient: Address;
    poolKey: PoolKey;
    zeroForOne: boolean;
    amountIn: bigint;
    slippageBps?: number;
    deadlineSeconds?: number;
    maxPriceImpactBps?: number;
    /** Simulation-only balance override, for planning before a wallet is funded. Never used when sending. */
    simulateWithBalance?: bigint;
    /** Use this on-chain amountOutMinimum (e.g. a winning bid's guarantee) instead of quote - slippage. */
    minOutOverride?: bigint;
  },
): Promise<SwapPlan> {
  const slippageBps = args.slippageBps ?? 50;
  const poolId = computePoolId(args.poolKey);
  const block = await client.getBlock();
  const [quote, state] = await Promise.all([
    quoteExactInSingle(client, { poolKey: args.poolKey, zeroForOne: args.zeroForOne, amountIn: args.amountIn, blockNumber: block.number }),
    getPoolState(client, poolId, block.number),
  ]);
  const ideal = idealOutAtMid(args.amountIn, state.sqrtPriceX96, state.lpFee, args.zeroForOne);
  const impact = priceImpactBps(ideal, quote.amountOut);
  if (impact > (args.maxPriceImpactBps ?? 100)) {
    throw new PriceImpactError(`Price impact ${impact} bps exceeds limit ${args.maxPriceImpactBps ?? 100} bps; reduce size`);
  }
  const minOut = args.minOutOverride ?? minAmountOut(quote.amountOut, slippageBps);
  const deadline = block.timestamp + BigInt(args.deadlineSeconds ?? 300);
  const { commands, inputs } = encodeExactInSingleSwap({
    poolKey: args.poolKey, zeroForOne: args.zeroForOne, amountIn: args.amountIn, amountOutMinimum: minOut, recipient: args.recipient,
  });
  const data = encodeExecute(commands, inputs, deadline);
  const value = BigInt(args.poolKey.currency0) === 0n && args.zeroForOne ? args.amountIn : 0n;
  const stateOverride: StateOverride | undefined =
    args.simulateWithBalance !== undefined ? [{ address: args.executor, balance: args.simulateWithBalance }] : undefined;

  try {
    await client.call({ account: args.executor, to: UNISWAP.universalRouter, data, value, stateOverride });
  } catch (err) {
    throw new SimulationRevertError(`Simulation reverted: ${describeRevert(err)}`);
  }
  const gasEstimate = await client.estimateGas({ account: args.executor, to: UNISWAP.universalRouter, data, value, stateOverride });
  const gasLimit = (gasEstimate * 13n) / 10n;
  const fees = await client.estimateFeesPerGas();
  const l1FeeEstimate = await client.estimateL1Fee({ account: args.executor, to: UNISWAP.universalRouter, data, value, chain: CHAIN });

  return {
    executor: args.executor, recipient: args.recipient, poolKey: args.poolKey, poolId, zeroForOne: args.zeroForOne,
    amountIn: args.amountIn, quoteBlock: block.number, quotedOut: quote.amountOut, midPriceIdealOut: ideal,
    priceImpactBps: impact, slippageBps, minOut, deadline, to: UNISWAP.universalRouter, data, value,
    gasEstimate, gasLimit, maxFeePerGas: fees.maxFeePerGas, l1FeeEstimate,
    maxTotalCostWei: value + gasLimit * fees.maxFeePerGas + (l1FeeEstimate * 3n) / 2n,
  };
}

/** Re-simulates against the real balance (no overrides), then broadcasts and waits for the receipt. */
export async function sendSwap(
  client: UnichainClient,
  privateKey: Hex,
  plan: SwapPlan,
  opts: { onSubmitted?: (hash: Hex) => Promise<void> } = {},
) {
  const account = privateKeyToAccount(privateKey);
  if (account.address.toLowerCase() !== plan.executor.toLowerCase()) throw new Error("Key does not match plan executor");
  const balance = await client.getBalance({ address: account.address });
  if (balance < plan.maxTotalCostWei) {
    throw new Error(`Executor balance ${balance} wei < worst-case cost ${plan.maxTotalCostWei} wei`);
  }
  try {
    await client.call({ account: account.address, to: plan.to, data: plan.data, value: plan.value });
  } catch (err) {
    throw new SimulationRevertError(`Pre-send simulation reverted: ${describeRevert(err)}`);
  }
  const wallet = createWalletClient({ account, chain: CHAIN, transport: http(rpcUrl()) });
  const hash = await wallet.sendTransaction({ to: plan.to, data: plan.data, value: plan.value, gas: plan.gasLimit });
  await opts.onSubmitted?.(hash);
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
  return { hash, receipt };
}
