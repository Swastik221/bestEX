import type { NextRequest } from "next/server";
import { getDb } from "@/lib/db/client";
import { handleJobSettlementRequest } from "@/lib/settlement/job-settlement";

/** Swap + receipt wait and x402 settlement + ledger confirmation can take tens of seconds. */
export const maxDuration = 60;

/**
 * x402-protected: an execution agent's fee for a verified job.
 * Unpaid -> 402 with PAYMENT-REQUIRED; paid -> facilitator verify+settle on hedera:testnet.
 */
export async function POST(request: NextRequest, ctx: RouteContext<"/api/agents/[agentId]/jobs/[jobId]/settle">) {
  const { agentId, jobId } = await ctx.params;
  return handleJobSettlementRequest(await getDb(), request, { agentId, jobId });
}
