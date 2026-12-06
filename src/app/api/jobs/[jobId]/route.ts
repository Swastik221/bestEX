import { connection, type NextRequest } from "next/server";
import { getDb } from "@/lib/db/client";
import { getJobDetail } from "@/lib/jobs/view";

export async function GET(_request: NextRequest, ctx: RouteContext<"/api/jobs/[jobId]">) {
  await connection();
  const { jobId } = await ctx.params;
  const detail = await getJobDetail(await getDb(), jobId);
  if (!detail) return Response.json({ error: "Unknown job" }, { status: 404 });
  return Response.json(detail, { headers: { "cache-control": "no-store" } });
}
