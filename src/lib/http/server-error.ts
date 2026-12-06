/**
 * Turns an unexpected error in a read-only API route into a diagnosable
 * response instead of an empty 500.
 *   - ConfigError → 503 CONFIG_INCOMPLETE with every config problem (names only)
 *   - anything else → 500 INTERNAL with no detail in the body
 * The server log gets the error with known secret values and private keys redacted.
 */
import { identityConfigProblems } from "../agents/registry";
import { ConfigError, type ConfigProblem } from "../config/env";
import { databaseConfigProblems } from "../db/client";

const SECRET_VARS = ["DATABASE_AUTH_TOKEN", "OPERATOR_TOKEN", "BUYER_EVM_PRIVATE_KEY", "HEDERA_BUYER_KEY", "HEDERA_OPERATOR_KEY"];

export function redact(text: string): string {
  let out = text.replace(/0x[0-9a-fA-F]{64}/g, "[redacted-hex]");
  const values = [
    ...SECRET_VARS.map((k) => process.env[k]),
    ...[1, 2, 3].flatMap((n) => [process.env[`AGENT_${n}_EVM_PRIVATE_KEY`], process.env[`HEDERA_AGENT_${n}_KEY`]]),
  ];
  for (const v of values) if (v && v.trim().length >= 8) out = out.split(v.trim()).join("[redacted]");
  return out;
}

export function configProblems(): ConfigProblem[] {
  return [...databaseConfigProblems(), ...identityConfigProblems()];
}

export function serverErrorResponse(route: string, err: unknown): Response {
  const headers = { "cache-control": "no-store" };
  if (err instanceof ConfigError) {
    const problems = configProblems();
    console.error(`[api ${route}] configuration error: ${redact(err.message)}; problems: ${problems.map((p) => `${p.variable}=${p.problem}`).join(", ") || "none detected"}`);
    return Response.json(
      { error: "Server configuration incomplete", code: "CONFIG_INCOMPLETE", problems: problems.length ? problems : [{ variable: err.variable, problem: err.problem }] },
      { status: 503, headers },
    );
  }
  const e = err instanceof Error ? err : new Error(String(err));
  console.error(`[api ${route}] ${e.name}: ${redact(e.message)}${e.stack ? `\n${redact(e.stack)}` : ""}`);
  return Response.json({ error: "Internal server error", code: "INTERNAL" }, { status: 500, headers });
}
