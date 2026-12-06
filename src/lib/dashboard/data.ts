/**
 * Read-only dashboard read model. Reads the DB plus live balances (Unichain
 * RPC, Hedera mirror node). A failed live read is returned as null and shown as
 * "unavailable" — never substituted with a guess. Server-only.
 */
import type { Client } from "@libsql/client";
import { agentEvmAddress, agentHederaAccount, buyerEvmAddress } from "../agents/registry";
import { AGENT_PROFILES } from "../auction/profiles";
import { getAgentStats } from "../auction/reputation";
import { HEDERA_USDC_TOKEN_ID } from "../hedera/constants";
import { getTokenBalance } from "../hedera/mirror";
import { displayStatus } from "../jobs/display-status";
import { listJobSummaries } from "../jobs/view";
import { erc20Abi } from "../uniswap/abis";
import { USDC, createUnichainClient } from "../uniswap/config";

/** Small TTL cache so several viewers polling don't hammer public RPCs. */
const cache = new Map<string, { at: number; value: unknown }>();
async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T | null> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  try {
    const value = await load();
    cache.set(key, { at: Date.now(), value });
    return value;
  } catch {
    return hit ? (hit.value as T) : null;
  }
}

const str = (v: bigint | null) => (v === null ? null : v.toString());

export async function getDashboardData(db: Client) {
  const client = createUnichainClient();
  const now = Date.now();
  const [stats, jobs, completedByAgent, totalsRow] = await Promise.all([
    getAgentStats(db),
    listJobSummaries(db, 100),
    db.execute(`SELECT b.agent_id, COUNT(*) AS n FROM jobs j JOIN bids b ON b.id = j.winning_bid_id
                WHERE j.state = 'COMPLETED' GROUP BY b.agent_id`),
    db.execute(`SELECT
        (SELECT COUNT(*) FROM jobs WHERE state = 'COMPLETED') AS completed,
        (SELECT COUNT(*) FROM executions WHERE status = 'MINED') AS swaps,
        (SELECT COALESCE(SUM(CAST(amount_in AS INTEGER)), 0) FROM executions WHERE status = 'MINED') AS eth_in_wei,
        (SELECT COALESCE(SUM(CAST(delivered AS INTEGER)), 0) FROM verifications WHERE pass = 1) AS usdc_delivered,
        (SELECT COALESCE(SUM(CAST(amount_atomic AS INTEGER)), 0) FROM settlements WHERE status = 'CONFIRMED') AS fees_settled,
        (SELECT AVG(shortfall_bps) FROM verifications WHERE pass = 1) AS avg_shortfall`),
  ]);
  const completed = new Map(completedByAgent.rows.map((r) => [String(r.agent_id), Number(r.n)]));

  const agents = await Promise.all(
    AGENT_PROFILES.map(async (p) => {
      const evmAddress = agentEvmAddress(p.id);
      const hederaAccount = agentHederaAccount(p.id);
      const [inventoryWei, hederaUsdc] = await Promise.all([
        cached(`eth:${evmAddress}`, 10_000, () => client.getBalance({ address: evmAddress })),
        cached(`husdc:${hederaAccount}`, 15_000, () => getTokenBalance(hederaAccount, HEDERA_USDC_TOKEN_ID)),
      ]);
      return {
        id: p.id, name: p.name, tagline: p.tagline, strategy: "simulated" as const,
        baseFeeAtomic: p.baseFeeAtomic.toString(), feeBps: p.feeBps, slippageBps: p.slippageBps,
        evmAddress, hederaAccount,
        inventoryWei: str(inventoryWei), hederaUsdcAtomic: str(hederaUsdc),
        completedJobs: completed.get(p.id) ?? 0,
        stats: stats[p.id],
      };
    }),
  );

  const buyerEvm = buyerEvmAddress();
  const buyerHedera = process.env.HEDERA_BUYER_ID?.trim() ?? null;
  const [buyerUsdcUnichain, buyerUsdcHedera] = await Promise.all([
    cached(`uusdc:${buyerEvm}`, 10_000, () =>
      client.readContract({ address: USDC.address, abi: erc20Abi, functionName: "balanceOf", args: [buyerEvm] })),
    buyerHedera ? cached(`husdc:${buyerHedera}`, 15_000, () => getTokenBalance(buyerHedera, HEDERA_USDC_TOKEN_ID)) : null,
  ]);

  const t = totalsRow.rows[0];
  return {
    generatedAt: new Date(now).toISOString(),
    networks: {
      execution: { name: "Unichain Sepolia", chainId: 1301 },
      settlement: { name: "Hedera Testnet", network: "hedera:testnet", asset: HEDERA_USDC_TOKEN_ID },
    },
    totals: {
      completedJobs: Number(t.completed),
      verifiedSwaps: Number(t.swaps),
      ethSwappedWei: String(t.eth_in_wei),
      usdcDeliveredAtomic: String(t.usdc_delivered),
      feesSettledAtomic: String(t.fees_settled),
      avgShortfallBps: t.avg_shortfall === null ? null : Number(t.avg_shortfall),
    },
    buyer: {
      evmAddress: buyerEvm, hederaAccount: buyerHedera,
      usdcUnichainAtomic: str(buyerUsdcUnichain), usdcHederaAtomic: str(buyerUsdcHedera),
    },
    agents,
    jobs: jobs.map((j) => ({ ...j, display: displayStatus(j, { hasTx: !!j.txHash, now }) })),
  };
}
export type DashboardData = Awaited<ReturnType<typeof getDashboardData>>;
