/**
 * Execution agent registry. Bidding strategies are simulated (deterministic
 * code, labelled as such in the UI); their wallets, payments and swaps are real.
 * Server-only: resolves account ids from env.
 */
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ConfigError, readEnv, type ConfigProblem } from "../config/env";
export const AGENT_IDS = ["agent-1", "agent-2", "agent-3"] as const;
export type AgentId = (typeof AGENT_IDS)[number];

export function isAgentId(v: string): v is AgentId {
  return (AGENT_IDS as readonly string[]).includes(v);
}

function envIndex(agentId: AgentId): number {
  return AGENT_IDS.indexOf(agentId) + 1;
}

const EVM_KEY = /^0x[0-9a-fA-F]{64}$/;
const HEDERA_ID = /^\d+\.\d+\.\d+$/;

function evmKeyFromEnv(name: string): Hex {
  const v = readEnv(name);
  if (!v) throw new ConfigError(name, "missing", "is not set");
  if (!EVM_KEY.test(v)) throw new ConfigError(name, "malformed", "is malformed (expected a 0x-prefixed 32-byte hex private key)");
  return v as Hex;
}

/**
 * Every identity variable the read-only dashboard needs, checked at once
 * (names and problem kinds only, never values).
 */
export function identityConfigProblems(): ConfigProblem[] {
  const problems: ConfigProblem[] = [];
  const keys = ["BUYER_EVM_PRIVATE_KEY", ...AGENT_IDS.map((id) => `AGENT_${envIndex(id)}_EVM_PRIVATE_KEY`)];
  for (const k of keys) {
    const v = readEnv(k);
    if (!v) problems.push({ variable: k, problem: "missing" });
    else if (!EVM_KEY.test(v)) problems.push({ variable: k, problem: "malformed" });
  }
  for (const id of AGENT_IDS) {
    const k = `HEDERA_AGENT_${envIndex(id)}_ID`;
    const v = readEnv(k);
    if (!v) problems.push({ variable: k, problem: "missing" });
    else if (!HEDERA_ID.test(v)) problems.push({ variable: k, problem: "malformed" });
  }
  return problems;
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
  const name = `HEDERA_AGENT_${envIndex(agentId)}_ID`;
  const v = readEnv(name);
  if (!v) throw new ConfigError(name, "missing", "is not set");
  if (!HEDERA_ID.test(v)) throw new ConfigError(name, "malformed", "is malformed (expected a Hedera account id like 0.0.12345)");
  return v;
}
