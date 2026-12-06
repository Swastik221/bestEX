/**
 * Server configuration helpers. Error messages name the variable and the
 * problem only; a value is never included in a message or a log line.
 */

export type ConfigProblem = { variable: string; problem: "missing" | "malformed" | "invalid" };

export class ConfigError extends Error {
  constructor(
    readonly variable: string,
    readonly problem: ConfigProblem["problem"],
    detail: string,
  ) {
    super(`${variable}: ${detail}`);
    this.name = "ConfigError";
  }
}

/**
 * Reads an env var, trimming whitespace and one pair of wrapping quotes
 * (a common paste mistake in hosting dashboards). Empty → undefined.
 */
export function readEnv(name: string): string | undefined {
  let v = process.env[name]?.trim();
  if (v && v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) v = v.slice(1, -1).trim();
  return v ? v : undefined;
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}
