/**
 * Execution agent profiles. The BIDDING LOGIC IS SIMULATED: each agent is a
 * deterministic pricing rule, not an autonomous model. Everything downstream
 * of winning — the swap, the receipt, the payment — is a real transaction from
 * that agent's own wallets.
 *
 * Custody model: the winning agent fronts the input from its own Unichain
 * inventory, delivers the output to the buyer, and is paid only its execution
 * fee via x402 on Hedera (input notional is not reimbursed in this build).
 */
import type { AgentId } from "../agents/registry";

export type AgentProfile = {
  id: AgentId;
  name: string;
  /** ENS label under the BestEx parent name (registered in the ENS milestone). */
  ensLabel: string;
  tagline: string;
  /** Flat fee in USDC atomic units (6 decimals). */
  baseFeeAtomic: bigint;
  /** Additional fee as bps of expected output (output token = USDC). */
  feeBps: number;
  /** Guarantee: on-chain amountOutMinimum = quote * (1 - slippageBps). */
  slippageBps: number;
};

export const AGENT_PROFILES: readonly AgentProfile[] = [
  {
    id: "agent-1",
    name: "Atlas",
    ensLabel: "atlas",
    tagline: "Balanced: mid fee, tight guarantee",
    baseFeeAtomic: 15_000n, // 0.015 USDC
    feeBps: 10,
    slippageBps: 30,
  },
  {
    id: "agent-2",
    name: "Vega",
    ensLabel: "vega",
    tagline: "Cheapest fee, loosest guarantee",
    baseFeeAtomic: 8_000n, // 0.008 USDC
    feeBps: 5,
    slippageBps: 100,
  },
  {
    id: "agent-3",
    name: "Orion",
    ensLabel: "orion",
    tagline: "Premium: highest fee, near-zero slippage guarantee",
    baseFeeAtomic: 30_000n, // 0.03 USDC
    feeBps: 15,
    slippageBps: 5,
  },
];

export function getProfile(id: string): AgentProfile {
  const p = AGENT_PROFILES.find((a) => a.id === id);
  if (!p) throw new Error(`Unknown agent ${id}`);
  return p;
}
