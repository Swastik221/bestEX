/**
 * Bridge ETH from Ethereum Sepolia to Unichain Sepolia through the canonical
 * OP Stack L1StandardBridge, from and to the same agent wallet.
 *
 *   pnpm evm:bridge                       dry run: verify contracts, simulate, estimate; sends nothing
 *   pnpm evm:bridge --execute             send, then wait for the L2 credit
 *   options: --amount 0.045  --wallet AGENT_1_EVM_PRIVATE_KEY
 *
 * Contract linkage is re-verified on every run (Superchain Registry addresses,
 * checked on both chains) and the run aborts on any mismatch.
 */
import { createPublicClient, createWalletClient, formatEther, http, isAddressEqual, parseAbi, parseEther, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { loadEnv } from "../lib/env-file";
import { evmKey } from "../lib/evm-env";
import { createUnichainClient } from "../../src/lib/uniswap/config";

loadEnv();

// Superchain Registry: superchain/configs/sepolia/unichain.toml
const L1_STANDARD_BRIDGE: Address = "0xea58fcA6849d79EAd1f26608855c2D6407d54Ce2";
const OPTIMISM_PORTAL: Address = "0x0d83dab629f0e0F9d36c0Cbc89B69a489f0751bD";
const SYSTEM_CONFIG: Address = "0xaeE94b9aB7752D3F7704bDE212c0C6A0b701571D";
const L2_STANDARD_BRIDGE: Address = "0x4200000000000000000000000000000000000010";
const MIN_GAS_LIMIT = 200_000;

const bridgeAbi = parseAbi([
  "function bridgeETHTo(address _to, uint32 _minGasLimit, bytes _extraData) payable",
  "function otherBridge() view returns (address)",
  "function messenger() view returns (address)",
  "function paused() view returns (bool)",
]);
const miscAbi = parseAbi([
  "function portal() view returns (address)",
  "function systemConfig() view returns (address)",
  "function l2ChainId() view returns (uint256)",
  "function paused() view returns (bool)",
]);

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const execute = process.argv.includes("--execute");
  const amount = parseEther(arg("amount") ?? "0.045");
  const account = privateKeyToAccount(evmKey(arg("wallet") ?? "AGENT_1_EVM_PRIVATE_KEY"));
  const l1 = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com") });
  const l2 = createUnichainClient();

  // 1. Re-verify the route on both chains.
  const checks: [string, boolean][] = [];
  checks.push(["L1 chain is Sepolia", (await l1.getChainId()) === 11155111]);
  checks.push(["L2 chain is Unichain Sepolia", (await l2.getChainId()) === 1301]);
  const other = await l1.readContract({ address: L1_STANDARD_BRIDGE, abi: bridgeAbi, functionName: "otherBridge" });
  checks.push(["L1 bridge -> L2StandardBridge predeploy", isAddressEqual(other, L2_STANDARD_BRIDGE)]);
  const messenger = await l1.readContract({ address: L1_STANDARD_BRIDGE, abi: bridgeAbi, functionName: "messenger" });
  const portal = await l1.readContract({ address: messenger, abi: miscAbi, functionName: "portal" });
  checks.push(["messenger -> registry OptimismPortal", isAddressEqual(portal, OPTIMISM_PORTAL)]);
  const sysCfg = await l1.readContract({ address: OPTIMISM_PORTAL, abi: miscAbi, functionName: "systemConfig" });
  checks.push(["portal -> registry SystemConfig", isAddressEqual(sysCfg, SYSTEM_CONFIG)]);
  checks.push(["SystemConfig.l2ChainId == 1301", (await l1.readContract({ address: SYSTEM_CONFIG, abi: miscAbi, functionName: "l2ChainId" })) === 1301n]);
  const back = await l2.readContract({ address: L2_STANDARD_BRIDGE, abi: bridgeAbi, functionName: "otherBridge" });
  checks.push(["L2 bridge -> this L1 bridge", isAddressEqual(back, L1_STANDARD_BRIDGE)]);
  checks.push(["bridge not paused", !(await l1.readContract({ address: L1_STANDARD_BRIDGE, abi: bridgeAbi, functionName: "paused" }))]);
  checks.push(["portal not paused", !(await l1.readContract({ address: OPTIMISM_PORTAL, abi: miscAbi, functionName: "paused" }))]);
  for (const [label, pass] of checks) console.log(`  ${pass ? "PASS" : "FAIL"}  ${label}`);
  if (checks.some(([, pass]) => !pass)) throw new Error("Bridge route verification failed; refusing to continue");

  // 2. Simulate and price the deposit.
  const [l1Bal, l2Bal, gasPrice] = await Promise.all([
    l1.getBalance({ address: account.address }),
    l2.getBalance({ address: account.address }),
    l1.getGasPrice(),
  ]);
  const request = {
    account: account.address, address: L1_STANDARD_BRIDGE, abi: bridgeAbi, functionName: "bridgeETHTo" as const,
    args: [account.address, MIN_GAS_LIMIT, "0x"] as const, value: amount,
  };
  await l1.simulateContract(request);
  const gas = await l1.estimateContractGas(request);
  const fee = (gas * 13n * gasPrice * 2n) / 10n; // 1.3x gas, 2x price headroom
  console.log(`\nwallet ${account.address}`);
  console.log(`  L1 balance ${formatEther(l1Bal)} ETH, L2 balance ${formatEther(l2Bal)} ETH`);
  console.log(`  bridgeETHTo(${account.address}, ${MIN_GAS_LIMIT}, 0x) value ${formatEther(amount)} ETH`);
  console.log(`  simulation OK; gas ${gas} at ${gasPrice} wei -> L1 fee <= ${formatEther(fee)} ETH`);
  console.log(`  expected L2 credit: exactly ${formatEther(amount)} ETH to the same address (deposits mint msg.value 1:1)`);
  if (l1Bal < amount + fee) throw new Error("Insufficient L1 balance for amount + fee");
  if (!execute) {
    console.log("\nDRY RUN: nothing sent. Re-run with --execute to bridge.");
    return;
  }

  // 3. Send and wait for the L2 credit.
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com") });
  const hash = await wallet.writeContract({ ...request, account, chain: sepolia, gas: (gas * 13n) / 10n });
  console.log(`\nL1 tx ${hash}\n  https://sepolia.etherscan.io/tx/${hash}`);
  const receipt = await l1.waitForTransactionReceipt({ hash, timeout: 180_000 });
  console.log(`  L1 status ${receipt.status} in block ${receipt.blockNumber}`);
  if (receipt.status !== "success") throw new Error("L1 deposit reverted");
  const deadline = Date.now() + 10 * 60_000;
  for (;;) {
    const now = await l2.getBalance({ address: account.address });
    if (now >= l2Bal + amount) {
      console.log(`  L2 credited: ${formatEther(l2Bal)} -> ${formatEther(now)} ETH on Unichain Sepolia`);
      break;
    }
    if (Date.now() > deadline) throw new Error("L2 credit not seen after 10 min (deposit may still be pending)");
    await new Promise((r) => setTimeout(r, 10_000));
  }
}

main().catch((err) => {
  console.error(`\n[evm:bridge] FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
