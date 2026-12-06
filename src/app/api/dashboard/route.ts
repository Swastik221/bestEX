import { connection } from "next/server";
import { getDashboardData } from "@/lib/dashboard/data";
import { getDb } from "@/lib/db/client";

/** Read-only: everything the dashboard needs in one poll. Sends no transactions. */
export async function GET() {
  await connection();
  return Response.json(await getDashboardData(await getDb()), { headers: { "cache-control": "no-store" } });
}
