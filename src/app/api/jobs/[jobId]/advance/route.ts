import type { NextRequest } from "next/server";
import { getDb } from "@/lib/db/client";
import { operatorError } from "@/lib/http/operator";
import { getJob } from "@/lib/jobs/repository";
import { getJobDetail } from "@/lib/jobs/view";
import { createLivePorts } from "@/lib/orchestrator/live-ports";
import { advanceJob, selectWinner } from "@/lib/orchestrator/orchestrator";

/** Swap + receipt wait and x402 settlement + ledger confirmation can take tens of seconds. */
export const maxDuration = 60;

/**
 * Runs the next lifecycle step. SPENDS REAL FUNDS at SELECTED (the agent's swap
 * on Unichain Sepolia) and SETTLING (the buyer's x402 USDC payment on Hedera).
 * Body (optional): { bidId?: string, authorizedBy?: string } — used in BIDDING.
 */
export async function POST(request: NextRequest, ctx: RouteContext<"/api/jobs/[jobId]/advance">) {
  const denied = operatorError(request);
  if (denied) return denied;
  const { jobId } = await ctx.params;
  const db = await getDb();
  const body = (await request.json().catch(() => ({}))) as { bidId?: string; authorizedBy?: string };
  try {
    const job = await getJob(db, jobId);
    if (!job) return Response.json({ error: "Unknown job" }, { status: 404 });
    if (job.state === "BIDDING" && body.bidId) {
      await selectWinner(db, jobId, { bidId: body.bidId, authorizedBy: body.authorizedBy });
    } else {
      const ports = createLivePorts({ baseUrl: process.env.APP_BASE_URL || request.nextUrl.origin });
      await advanceJob(db, ports, jobId, { authorizedBy: body.authorizedBy });
    }
    return Response.json(await getJobDetail(db, jobId));
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : String(err), detail: await getJobDetail(db, jobId) },
      { status: 409 },
    );
  }
}
