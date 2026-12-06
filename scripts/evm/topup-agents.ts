/**
 * Top up agents 2 and 3 with ETH inventory on Unichain Sepolia from agent 1.
 *
 *   pnpm evm:topup                 dry run (balances + gas estimate), sends nothing
 *   pnpm evm:topup --execute       send
 *   options: --amount 0.01
 */
import { createWalletClient, formatEther, http, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { loadEnv } from "../lib/env-file";
import { evmAddress, evmKey } from "../lib/evm-env";
import { CHAIN, createUnichainClient, rpcUrl, txUrl } from "../../src/lib/uniswap/config";
import { waitForBlock } from "../../src/lib/uniswap/verify";

loadEnv();

async function main() {
  const execute = process.argv.includes("--execute");
  const i = process.argv.indexOf("--amount");
  const amount = parseEther(i >= 0 ? process.argv[i + 1] : "0.01");
  const client = createUnichainClient();
  const from = privateKeyToAccount(evmKey("AGENT_1_EVM_PRIVATE_KEY"));
  const recipients = [
    ["agent 2 (Vega)", evmAddress("AGENT_2_EVM_PRIVATE_KEY")],
    ["agent 3 (Orion)", evmAddress("AGENT_3_EVM_PRIVATE_KEY")],
  ] as const;

  const balance = await client.getBalance({ address: from.address });
  console.log(`agent 1 (Atlas) ${from.address}: ${formatEther(balance)} ETH on chain ${await client.getChainId()}`);
  if (balance < amount * BigInt(recipients.length) + parseEther("0.001")) throw new Error("Agent 1 balance too low");
  for (const [label, to] of recipients) console.log(`  -> ${label} ${to}: ${formatEther(await client.getBalance({ address: to }))} ETH, sending ${formatEther(amount)}`);
  if (!execute) {
    console.log("\nDRY RUN: nothing sent. Re-run with --execute.");
    return;
  }

  const wallet = createWalletClient({ account: from, chain: CHAIN, transport: http(rpcUrl()) });
  for (const [label, to] of recipients) {
    const hash = await wallet.sendTransaction({ to, value: amount });
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
    await waitForBlock(client, receipt.blockNumber);
    console.log(`${label}: tx ${hash} status ${receipt.status} block ${receipt.blockNumber}\n  ${txUrl(hash)}`);
    if (receipt.status !== "success") throw new Error(`Transfer to ${label} reverted`);
  }
  console.log("\nbalances after:");
  console.log(`  agent 1 ${formatEther(await client.getBalance({ address: from.address }))} ETH`);
  for (const [label, to] of recipients) console.log(`  ${label} ${formatEther(await client.getBalance({ address: to }))} ETH`);
}

main().catch((err) => {
  console.error(`\n[evm:topup] FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
