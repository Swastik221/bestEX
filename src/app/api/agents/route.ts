import { connection } from "next/server";
import { agentEvmAddress, agentHederaAccount } from "@/lib/agents/registry";
import { AGENT_PROFILES } from "@/lib/auction/profiles";
import { getAgentStats } from "@/lib/auction/reputation";
import { getDb } from "@/lib/db/client";
import { serverErrorResponse } from "@/lib/http/server-error";
import { createUnichainClient } from "@/lib/uniswap/config";

/** Public agent directory: strategy (simulated), wallets, live inventory, verified reputation. */
export async function GET() {
  await connection();
  try {
    const db = await getDb();
    const stats = await getAgentStats(db);
    const client = createUnichainClient();
    const agents = await Promise.all(
      AGENT_PROFILES.map(async (p) => {
        const evmAddress = agentEvmAddress(p.id);
        const inventoryWei = await client.getBalance({ address: evmAddress }).catch(() => null);
        return {
          id: p.id, name: p.name, ensLabel: p.ensLabel, tagline: p.tagline, strategy: "simulated",
          baseFeeAtomic: p.baseFeeAtomic.toString(), feeBps: p.feeBps, slippageBps: p.slippageBps,
          evmAddress, hederaAccount: agentHederaAccount(p.id),
          inventoryWei: inventoryWei?.toString() ?? null,
          stats: stats[p.id],
        };
      }),
    );
    return Response.json({ agents }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    return serverErrorResponse("GET /api/agents", err);
  }
}
