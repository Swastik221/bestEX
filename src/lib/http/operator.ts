/**
 * Guards endpoints that spend real funds (swaps, payments). The public
 * deployment is read-only unless the caller presents OPERATOR_TOKEN.
 * Without OPERATOR_TOKEN set, mutations are allowed only outside production.
 */
import { timingSafeEqual } from "node:crypto";

export function operatorError(request: Request): Response | null {
  const expected = process.env.OPERATOR_TOKEN?.trim();
  if (!expected) {
    if (process.env.NODE_ENV === "production") {
      return Response.json({ error: "Live execution is disabled on this deployment (OPERATOR_TOKEN not set)" }, { status: 503 });
    }
    return null;
  }
  const given = request.headers.get("x-operator-token")?.trim() ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return Response.json({ error: "Operator token required for live execution" }, { status: 401 });
  }
  return null;
}
