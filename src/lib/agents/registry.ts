/**
 * Execution agent registry. Bidding strategies are simulated (deterministic
 * code, labelled as such in the UI); their wallets, payments and swaps are real.
 * Server-only: resolves account ids from env.
 */
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
export const AGENT_IDS = ["agent-1", "agent-2", "agent-3"] as const;
export type AgentId = (typeof AGENT_IDS)[number];

export function isAgentId(v: string): v is AgentId {
  return (AGENT_IDS as readonly string[]).includes(v);
}

function envIndex(agentId: AgentId): number {
  return AGENT_IDS.indexOf(agentId) + 1;
}

function evmKeyFromEnv(name: string): Hex {
  const v = process.env[name]?.trim();
  if (!v || !/^0x[0-9a-fA-F]{64}$/.test(v)) throw new Error(`${name} is not configured`);
  return v as Hex;
}

/** Unichain Sepolia key that executes this agent's swaps. Server-only. */
export function agentEvmKey(agentId: AgentId): Hex {
  return evmKeyFromEnv(`AGENT_${envIndex(agentId)}_EVM_PRIVATE_KEY`);
}

export function agentEvmAddress(agentId: AgentId): Address {
  return privateKeyToAccount(agentEvmKey(agentId)).address;
}

/** The buyer agent's EVM address: default recipient of swap output. */
export function buyerEvmAddress(): Address {
  return privateKeyToAccount(evmKeyFromEnv("BUYER_EVM_PRIVATE_KEY")).address;
}

/** Hedera account (0.0.x) that receives this agent's x402 fees. */
export function agentHederaAccount(agentId: AgentId): string {
  const v = process.env[`HEDERA_AGENT_${envIndex(agentId)}_ID`]?.trim();
  if (!v) throw new Error(`HEDERA_AGENT_${envIndex(agentId)}_ID is not configured`);
  return v;
}
