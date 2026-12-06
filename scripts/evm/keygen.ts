/**
 * Generates separate EVM wallets for the buyer agent and execution agents 1-3.
 * Keys go only to .env.local (gitignored, chmod 600); only addresses are printed.
 *
 *   pnpm evm:keygen
 */
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { loadEnv, upsertEnv } from "../lib/env-file";

loadEnv();

const WALLETS = [
  ["BUYER_EVM_PRIVATE_KEY", "buyer agent (swap output recipient)"],
  ["AGENT_1_EVM_PRIVATE_KEY", "execution agent 1"],
  ["AGENT_2_EVM_PRIVATE_KEY", "execution agent 2"],
  ["AGENT_3_EVM_PRIVATE_KEY", "execution agent 3"],
] as const;

for (const [envVar, label] of WALLETS) {
  let key = process.env[envVar]?.trim() as Hex | undefined;
  let status = "existing";
  if (!key) {
    key = generatePrivateKey();
    upsertEnv({ [envVar]: key });
    process.env[envVar] = key;
    status = "generated";
  }
  console.log(`${label.padEnd(38)} ${privateKeyToAccount(key).address}  (${status})`);
}
