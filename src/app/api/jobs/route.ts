import { connection, type NextRequest } from "next/server";
import { buyerEvmAddress } from "@/lib/agents/registry";
import { ConfigError } from "@/lib/config/env";
import { getDb } from "@/lib/db/client";
import { operatorError } from "@/lib/http/operator";
import { serverErrorResponse } from "@/lib/http/server-error";
import { validateSwapRequest, type SwapRequestRaw } from "@/lib/jobs/request-schema";
import { getJobDetail, listJobSummaries } from "@/lib/jobs/view";
import { createLivePorts } from "@/lib/orchestrator/live-ports";
import { createSwapJob, runAuction } from "@/lib/orchestrator/orchestrator";

export async function GET() {
  await connection();
  try {
    return Response.json({ jobs: await listJobSummaries(await getDb()) }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    return serverErrorResponse("GET /api/jobs", err);
  }
}

/**
 * Create a swap request (ETH -> USDC on Unichain Sepolia) and run the reverse
 * auction. Operator-only (x-operator-token). The auction itself only reads
 * chain state (quote + agent inventory); it sends no transaction.
 * Body: { tokenIn?: "ETH", tokenOut?: "USDC", amountInEth: "0.001", maxFeeUsdc: "0.05",
 *         maxSlippageBps: 100, recipient?: "0x..." }  — recipient defaults to the demo buyer
 *         agent only when omitted; an invalid recipient is rejected, never replaced.
 * Responses: 201 job detail · 400 { error, fieldErrors } · 401/503 auth · 502 { error, jobId } if the auction failed.
 */
export async function POST(request: NextRequest) {
  const denied = operatorError(request);
  if (denied) return denied;

  let body: SwapRequestRaw;
  try {
    body = (await request.json()) as SwapRequestRaw;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
  } catch {
    return Response.json({ error: "Request body must be a JSON object" }, { status: 400 });
  }
  const parsed = validateSwapRequest(body, { requireRecipient: false });
  if (!parsed.ok) return Response.json({ error: "Invalid swap request", fieldErrors: parsed.fieldErrors }, { status: 400 });

  let jobId: string | null = null;
  try {
    const req = parsed.value;
    const db = await getDb();
    const job = await createSwapJob(db, {
      buyerEvmAddress: req.recipient ?? buyerEvmAddress(),
      amountInWei: req.amountInWei,
      maxFeeAtomic: req.maxFeeAtomic,
      maxSlippageBps: req.maxSlippageBps,
    });
    jobId = job.id;
    await runAuction(db, createLivePorts({ baseUrl: process.env.APP_BASE_URL || request.nextUrl.origin }), job.id);
    return Response.json(await getJobDetail(db, job.id), { status: 201 });
  } catch (err) {
    if (err instanceof ConfigError) return serverErrorResponse("POST /api/jobs", err);
    const message = err instanceof Error ? err.message : String(err);
    // The job exists but its auction could not run (e.g. RPC unavailable): it is recorded as FAILED (infra).
    if (jobId) return Response.json({ error: `Auction could not run: ${message}`, jobId }, { status: 502 });
    return Response.json({ error: message }, { status: 400 });
  }
}
