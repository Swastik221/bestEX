/**
 * Minimal .env.local reader/writer for local setup scripts.
 * Values are written to a gitignored file with 0600 permissions and are
 * never printed, so private keys stay out of terminal logs.
 */
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

export const ENV_FILE = resolve(process.cwd(), ".env.local");

export function readEnvFile(path = ENV_FILE): Record<string, string> {
  if (!existsSync(path)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

/** Inserts or replaces keys, preserving every other line. */
export function upsertEnv(values: Record<string, string>, path = ENV_FILE): void {
  const lines = existsSync(path) ? readFileSync(path, "utf8").split(/\r?\n/) : [];
  const pending = new Map(Object.entries(values));
  const next = lines.map((line) => {
    const m = /^\s*([A-Z0-9_]+)\s*=/.exec(line);
    if (m && pending.has(m[1])) {
      const v = pending.get(m[1])!;
      pending.delete(m[1]);
      return `${m[1]}=${v}`;
    }
    return line;
  });
  while (next.length && next[next.length - 1] === "") next.pop();
  for (const [k, v] of pending) next.push(`${k}=${v}`);
  writeFileSync(path, next.join("\n") + "\n", { mode: 0o600 });
  chmodSync(path, 0o600);
}

/** Loads .env.local into process.env without overriding already-set variables. */
export function loadEnv(path = ENV_FILE): void {
  for (const [k, v] of Object.entries(readEnvFile(path))) {
    if (process.env[k] === undefined) process.env[k] = v;
  }
}

export function requireEnv(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`Missing required env var ${name} (set it in .env.local)`);
  return v;
}
