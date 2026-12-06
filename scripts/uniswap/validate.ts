/**
 * Read-only revalidation of the Uniswap v4 setup on Unichain Sepolia, plus the
 * exact funding requirement for the first swap. Sends nothing.
 *
 *   pnpm uniswap:validate            (SWAP_AMOUNT_ETH defaults to 0.001)
 *
 * Simulations that need a funded sender use an eth_call balance override and
 * are labelled as such; they never touch real funds.
 */
import { formatEther, formatUnits, isAddressEqual, parseEther, type Address, type Hex } from "viem";
import { loadEnv } from "../lib/env-file";
import { evmAddress } from "../lib/evm-env";
import { erc20Abi, stateViewAbi, universalRouterAbi, v4QuoterAbi } from "../../src/lib/uniswap/abis";
import {
  CHAIN, ETH, ETH_USDC_POOL, ETH_USDC_POOL_ID, UNISWAP, USDC, addressUrl, createUnichainClient, rpcUrl,
} from "../../src/lib/uniswap/config";
import { computePoolId, encodeExactInSingleSwap, encodeExecute } from "../../src/lib/uniswap/encoding";
import { describeRevert, planSwap } from "../../src/lib/uniswap/execute";
import { getPoolState, idealOutAtMid, midPrice, priceImpactBps, quoteExactInSingle } from "../../src/lib/uniswap/market";

loadEnv();
const client = createUnichainClient();
let failures = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`  ${cond ? "PASS" : "FAIL"}  ${msg}`);
  if (!cond) failures++;
};

async function expectRevert(label: string, executor: Address, data: Hex, value: bigint, expected: string) {
  try {
    await client.call({ account: executor, to: UNISWAP.universalRouter, data, value, stateOverride: [{ address: executor, balance: parseEther("1") }] });
    ok(false, `${label}: expected ${expected}, but simulation succeeded`);
  } catch (err) {
    const reason = describeRevert(err);
    ok(reason.startsWith(expected), `${label}: reverts ${reason}`);
  }
}

async function main() {
  const amountIn = parseEther(process.env.SWAP_AMOUNT_ETH ?? "0.001");
  const executor = evmAddress("AGENT_1_EVM_PRIVATE_KEY");
  const recipient = evmAddress("BUYER_EVM_PRIVATE_KEY");

  console.log(`[1] Chain and RPC (${rpcUrl()})`);
  const chainId = await client.getChainId();
  ok(chainId === CHAIN.id && chainId === 1301, `eth_chainId = ${chainId}`);
  const head = await client.getBlock();
  console.log(`  head block ${head.number} at ${new Date(Number(head.timestamp) * 1000).toISOString()}`);

  console.log("\n[2] Deployments (bytecode) and PoolManager wiring");
  for (const [name, address] of Object.entries({ ...UNISWAP, usdc: USDC.address })) {
    const code = await client.getCode({ address: address as Address });
    ok(!!code && code !== "0x", `${name.padEnd(16)} ${address} has code (${((code?.length ?? 2) - 2) / 2} bytes)`);
  }
  for (const [name, address, abi] of [
    ["universalRouter", UNISWAP.universalRouter, universalRouterAbi],
    ["v4Quoter", UNISWAP.v4Quoter, v4QuoterAbi],
    ["stateView", UNISWAP.stateView, stateViewAbi],
  ] as const) {
    const pm = (await client.readContract({ address, abi, functionName: "poolManager" } as never)) as Address;
    ok(isAddressEqual(pm, UNISWAP.poolManager), `${name}.poolManager() = ${pm}`);
  }

  console.log("\n[3] Tokens and ordering");
  const [sym, dec] = await Promise.all([
    client.readContract({ address: USDC.address, abi: erc20Abi, functionName: "symbol" }),
    client.readContract({ address: USDC.address, abi: erc20Abi, functionName: "decimals" }),
  ]);
  ok(sym === USDC.symbol && dec === USDC.decimals, `USDC symbol=${sym} decimals=${dec}; ETH native, 18 decimals`);
  ok(BigInt(ETH_USDC_POOL.currency0) < BigInt(ETH_USDC_POOL.currency1), "currency0 (ETH 0x0) < currency1 (USDC): ETH->USDC is zeroForOne=true");
  ok(computePoolId(ETH_USDC_POOL) === ETH_USDC_POOL_ID, `poolId(keccak256(abi.encode(PoolKey))) = ${ETH_USDC_POOL_ID}`);

  console.log("\n[4] Pool state and executable quotes");
  const state = await getPoolState(client, ETH_USDC_POOL_ID, head.number);
  ok(state.liquidity > 0n, `in-range liquidity ${state.liquidity}, tick ${state.tick}, lpFee ${state.lpFee} pips`);
  console.log(`  mid price ${midPrice(state.sqrtPriceX96, ETH.decimals, USDC.decimals).toFixed(2)} USDC/ETH at block ${head.number}`);
  for (const eth of ["0.0005", "0.001", "0.01", "0.1"]) {
    const amt = parseEther(eth);
    const q = await quoteExactInSingle(client, { poolKey: ETH_USDC_POOL, zeroForOne: true, amountIn: amt, blockNumber: head.number });
    const impact = priceImpactBps(idealOutAtMid(amt, state.sqrtPriceX96, state.lpFee, true), q.amountOut);
    console.log(`  ${eth.padStart(6)} ETH -> ${formatUnits(q.amountOut, 6).padStart(12)} USDC  price impact ${impact} bps`);
  }

  console.log(`\n[5] Router 2.1.2 behaviour, slippage, deadline (eth_call with 1 ETH balance override for ${executor})`);
  const plan = await planSwap(client, {
    executor, recipient, poolKey: ETH_USDC_POOL, zeroForOne: true, amountIn, slippageBps: 50, deadlineSeconds: 300,
    simulateWithBalance: parseEther("1"),
  });
  ok(true, `6-field ExactInputSingleParams swap simulates OK: ${formatEther(amountIn)} ETH -> >= ${formatUnits(plan.minOut, 6)} USDC to buyer`);
  const enc = (o: { minOut?: bigint; minHop?: bigint; deadline?: bigint }) => {
    const { commands, inputs } = encodeExactInSingleSwap({
      poolKey: ETH_USDC_POOL, zeroForOne: true, amountIn, amountOutMinimum: o.minOut ?? plan.minOut, recipient, minHopPriceX36: o.minHop,
    });
    return encodeExecute(commands, inputs, o.deadline ?? plan.deadline);
  };
  await expectRevert("minHopPriceX36 field is read (2.1.2 struct)", executor, enc({ minHop: 1n << 200n }), amountIn, "V4TooLittleReceivedPerHopSingle");
  await expectRevert("slippage guard (minOut = quote + 1)", executor, enc({ minOut: plan.quotedOut + 1n }), amountIn, "V4TooLittleReceived");
  await expectRevert("deadline guard (deadline = now - 1)", executor, enc({ deadline: head.timestamp - 1n }), amountIn, "TransactionDeadlinePassed");

  console.log("\n[6] First swap plan and funding requirement");
  console.log(`  executor (pays ETH + gas): agent 1 ${executor}`);
  console.log(`  recipient (receives USDC): buyer   ${recipient}`);
  console.log(`  amountIn ${formatEther(plan.amountIn)} ETH, quote ${formatUnits(plan.quotedOut, 6)} USDC (block ${plan.quoteBlock}), impact ${plan.priceImpactBps} bps`);
  console.log(`  slippage ${plan.slippageBps} bps -> minOut ${formatUnits(plan.minOut, 6)} USDC; deadline = block time + 300 s`);
  console.log(`  gas estimate ${plan.gasEstimate} (limit ${plan.gasLimit}) at maxFeePerGas ${plan.maxFeePerGas} wei; L1 data fee est ${plan.l1FeeEstimate} wei`);
  console.log(`  worst-case cost of one swap: ${formatEther(plan.maxTotalCostWei)} ETH`);
  const balance = await client.getBalance({ address: executor });
  console.log(`  agent 1 current balance: ${formatEther(balance)} ETH  ${addressUrl(executor)}`);
  const needed = plan.maxTotalCostWei - balance;
  console.log(needed > 0n ? `  NEEDS at least ${formatEther(needed)} more ETH for one swap` : "  funded for one swap");

  console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
  if (failures) process.exit(1);
}

main().catch((err) => {
  console.error(`\n[uniswap:validate] FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
