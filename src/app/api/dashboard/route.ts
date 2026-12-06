import { connection } from "next/server";
import { getDashboardData } from "@/lib/dashboard/data";
import { getDb } from "@/lib/db/client";
import { serverErrorResponse } from "@/lib/http/server-error";

/** Read-only: everything the dashboard needs in one poll. Sends no transactions. */
export async function GET() {
  await connection();
  try {
    return Response.json(await getDashboardData(await getDb()), { headers: { "cache-control": "no-store" } });
  } catch (err) {
    return serverErrorResponse("GET /api/dashboard", err);
  }
}
