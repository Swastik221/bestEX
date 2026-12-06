import { connection, type NextRequest } from "next/server";
import { isAddress, parseEther, type Address } from "viem";
import { buyerEvmAddress } from "@/lib/agents/registry";
import { getDb } from "@/lib/db/client";
import { usdcToAtomic } from "@/lib/hedera/constants";
import { operatorError } from "@/lib/http/operator";
import { serverErrorResponse } from "@/lib/http/server-error";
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
 * auction. The auction itself only reads chain state (quote + agent inventory).
 * Body: { amountInEth: "0.001", maxFeeUsdc: "0.05", maxSlippageBps: 100, recipient?: "0x..." }
 */
export async function POST(request: NextRequest) {
  const denied = operatorError(request);
  if (denied) return denied;
  try {
    const body = (await request.json()) as { amountInEth?: string; maxFeeUsdc?: string; maxSlippageBps?: number; recipient?: string };
    const recipient = body.recipient && isAddress(body.recipient) ? (body.recipient as Address) : buyerEvmAddress();
    const db = await getDb();
    const job = await createSwapJob(db, {
      buyerEvmAddress: recipient,
      amountInWei: parseEther(body.amountInEth ?? "0.001"),
      maxFeeAtomic: BigInt(usdcToAtomic(body.maxFeeUsdc ?? "0.05")),
      maxSlippageBps: Number(body.maxSlippageBps ?? 100),
    });
    await runAuction(db, createLivePorts({ baseUrl: process.env.APP_BASE_URL || request.nextUrl.origin }), job.id);
    return Response.json(await getJobDetail(db, job.id), { status: 201 });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
