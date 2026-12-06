/**
 * Milestone proof: one small REAL Uniswap v4 swap on Unichain Sepolia, then
 * independent verification from on-chain data.
 *
 *   pnpm uniswap:swap                    dry run: quote + simulate, sends nothing
 *   pnpm uniswap:swap --execute          broadcast from agent 1, USDC delivered to the buyer
 *   pnpm uniswap:swap --verify <txHash>  verify an already-mined swap (sends nothing)
 *   options: --amount 0.001  --slippage-bps 50
 *
 * Verification recovers the on-chain commitments (pool, amountIn, minOut,
 * recipient, deadline) from the transaction's own calldata, then checks the
 * receipt against a benchmark quote at block N-1. The proof file
 * (proofs/uniswap-swap-<hash>.json) contains only public data.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { formatEther, formatUnits, parseEther, type Address, type Hex } from "viem";
import { loadEnv } from "../lib/env-file";
import { evmAddress, evmKey, toJson } from "../lib/evm-env";
import { erc20Abi } from "../../src/lib/uniswap/abis";
import { ETH_USDC_POOL, USDC, createUnichainClient, txUrl, type UnichainClient } from "../../src/lib/uniswap/config";
import { computePoolId, decodeSwapCalldata } from "../../src/lib/uniswap/encoding";
import { planSwap, sendSwap } from "../../src/lib/uniswap/execute";
import { verifySwapTransaction, waitForBlock } from "../../src/lib/uniswap/verify";

loadEnv();

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function verifyAndRecord(client: UnichainClient, hash: Hex, expectedExecutor: Address, toleranceBps: number) {
  const tx = await client.getTransaction({ hash });
  const committed = decodeSwapCalldata(tx.input);
  const poolKey = committed.swap.poolKey;
  if (computePoolId(poolKey) !== computePoolId(ETH_USDC_POOL)) throw new Error("Transaction targets an unexpected pool");
  const recipient = committed.take.recipient;
  console.log("\non-chain commitments (decoded from calldata)");
  console.log(`  pool ${computePoolId(poolKey)} zeroForOne=${committed.swap.zeroForOne}`);
  console.log(`  amountIn ${formatEther(committed.swap.amountIn)} ETH, minOut ${formatUnits(committed.swap.amountOutMinimum, 6)} USDC, recipient ${recipient}, deadline ${committed.deadline}`);

  const v = await verifySwapTransaction(client, {
    txHash: hash, executor: expectedExecutor, recipient, poolKey, poolId: computePoolId(poolKey),
    zeroForOne: committed.swap.zeroForOne, amountIn: committed.swap.amountIn, minOut: committed.swap.amountOutMinimum,
    deadline: committed.deadline, toleranceBps,
  });
  // Balances at N-1 and N: reproducible, unlike a live read.
  const [usdcBefore, usdcAfter] = await Promise.all(
    [v.blockNumber - 1n, v.blockNumber].map((blockNumber) =>
      client.readContract({ address: USDC.address, abi: erc20Abi, functionName: "balanceOf", args: [recipient], blockNumber }),
    ),
  );

  console.log("\nindependent verification");
  console.log(`  tx status ${v.status}, block ${v.blockNumber}, executor ${v.executor}`);
  console.log(`  delivered to buyer  ${formatUnits(v.delivered, 6)} USDC (balance at N-1 ${formatUnits(usdcBefore, 6)} -> at N ${formatUnits(usdcAfter, 6)})`);
  console.log(`  swap event          amount0 ${v.swapEvent?.amount0}  amount1 ${v.swapEvent?.amount1}  fee ${v.swapEvent?.fee}`);
  console.log(`  benchmark (quote at N-1 = ${v.benchmark.blockNumber}) ${formatUnits(v.benchmark.quoteOut, 6)} USDC; mid-price ideal ${formatUnits(v.benchmark.midPriceIdealOut, 6)}`);
  console.log(`  shortfall vs benchmark ${v.shortfallBps} bps (tolerance ${v.toleranceBps}); price impact ${v.benchmark.priceImpactBps} bps`);
  console.log(`  fees: L2 ${formatEther(v.costs.l2FeeWei)} + L1 ${formatEther(v.costs.l1FeeWei)} = ${formatEther(v.costs.totalFeeWei)} ETH (gasUsed ${v.costs.gasUsed})`);
  console.log(`  VERDICT: ${v.pass ? "PASS" : `FAIL - ${v.reasons.join("; ")}`}`);

  mkdirSync("proofs", { recursive: true });
  const file = `proofs/uniswap-swap-${hash}.json`;
  writeFileSync(file, toJson({
    kind: "bestex.uniswap-v4-swap-proof",
    createdAt: new Date().toISOString(),
    chainId: 1301,
    explorerUrl: txUrl(hash),
    committed: { ...committed, swap: { ...committed.swap } },
    recipientUsdcAtBlockBefore: usdcBefore,
    recipientUsdcAtBlock: usdcAfter,
    verification: v,
  }) + "\n");
  console.log(`\nproof: ${file}\n${txUrl(hash)}`);
  return v;
}

async function main() {
  const client = createUnichainClient();
  const slippageBps = Number(arg("slippage-bps") ?? "50");
  const executor = evmAddress("AGENT_1_EVM_PRIVATE_KEY");

  const verifyHash = arg("verify") as Hex | undefined;
  if (verifyHash) {
    const v = await verifyAndRecord(client, verifyHash, executor, slippageBps);
    if (!v.pass) process.exit(1);
    return;
  }

  const execute = process.argv.includes("--execute");
  const amountIn = parseEther(arg("amount") ?? "0.001");
  const recipient = evmAddress("BUYER_EVM_PRIVATE_KEY");
  const balance = await client.getBalance({ address: executor });
  const unfunded = balance < amountIn;
  if (execute && unfunded) throw new Error(`Agent 1 ${executor} holds ${formatEther(balance)} ETH; fund it first`);

  const plan = await planSwap(client, {
    executor, recipient, poolKey: ETH_USDC_POOL, zeroForOne: true, amountIn, slippageBps, deadlineSeconds: 300,
    simulateWithBalance: unfunded ? parseEther("1") : undefined,
  });
  console.log(`plan (quote block ${plan.quoteBlock}${unfunded ? ", simulated with balance override: wallet unfunded" : ""})`);
  console.log(`  ${formatEther(amountIn)} ETH -> quote ${formatUnits(plan.quotedOut, 6)} USDC, minOut ${formatUnits(plan.minOut, 6)} (${slippageBps} bps), impact ${plan.priceImpactBps} bps`);
  console.log(`  executor ${executor} (agent 1), recipient ${recipient} (buyer), deadline ${plan.deadline}`);
  console.log(`  gas limit ${plan.gasLimit}, worst-case cost ${formatEther(plan.maxTotalCostWei)} ETH; balance ${formatEther(balance)} ETH`);
  if (!execute) {
    console.log("\nDRY RUN: simulation succeeded, nothing was sent. Re-run with --execute to broadcast.");
    return;
  }

  console.log("\nbroadcasting (simulated again against the real balance first)...");
  const { hash, receipt } = await sendSwap(client, evmKey("AGENT_1_EVM_PRIVATE_KEY"), plan);
  console.log(`  tx ${hash} mined in block ${receipt.blockNumber}, status ${receipt.status}`);
  await waitForBlock(client, receipt.blockNumber);
  const v = await verifyAndRecord(client, hash, executor, slippageBps);
  if (!v.pass) process.exit(1);
}

main().catch((err) => {
  console.error(`\n[uniswap:swap] FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
