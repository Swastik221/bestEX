/**
 * SQLite persistence via libSQL. Locally `file:data/bestex.db`; the same code
 * works against a hosted libSQL/Turso URL for deployment. Server-only.
 */
import { createClient, type Client } from "@libsql/client";
import { ConfigError, isProduction, readEnv, type ConfigProblem } from "../config/env";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    state TEXT NOT NULL,
    buyer_evm_address TEXT,
    token_in TEXT,
    token_out TEXT,
    amount_in TEXT,
    max_fee_atomic TEXT,
    max_slippage_bps INTEGER,
    deadline_unix INTEGER,
    benchmark_block TEXT,
    benchmark_quote_out TEXT,
    authorized_by TEXT,
    winning_bid_id TEXT,
    failure_stage TEXT,
    failure_fault TEXT,
    failure_reason TEXT,
    version INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS job_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id TEXT NOT NULL REFERENCES jobs(id),
    from_state TEXT,
    to_state TEXT,
    kind TEXT NOT NULL,
    data TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_job_events_job ON job_events(job_id, id)`,
  `CREATE TABLE IF NOT EXISTS bids (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES jobs(id),
    agent_id TEXT NOT NULL,
    fee_atomic TEXT NOT NULL,
    expected_amount_out TEXT NOT NULL,
    min_amount_out TEXT NOT NULL,
    reliability_bps INTEGER NOT NULL,
    score TEXT,
    rank INTEGER,
    eligible INTEGER NOT NULL DEFAULT 1,
    ineligible_reasons TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_bids_job ON bids(job_id)`,
  `CREATE TABLE IF NOT EXISTS settlements (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES jobs(id),
    agent_id TEXT NOT NULL,
    status TEXT NOT NULL,            -- SUBMITTED | CONFIRMED | FAILED
    network TEXT NOT NULL,
    asset TEXT NOT NULL,
    amount_atomic TEXT NOT NULL,
    payer TEXT,
    pay_to TEXT NOT NULL,
    transaction_id TEXT,
    consensus_timestamp TEXT,
    ledger_result TEXT,
    hashscan_url TEXT,
    facilitator TEXT NOT NULL,
    failure_stage TEXT,
    failure_fault TEXT,
    failure_reason TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_settlements_job ON settlements(job_id)`,
  `CREATE TABLE IF NOT EXISTS executions (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id),
    agent_id TEXT NOT NULL,
    executor TEXT NOT NULL,
    recipient TEXT NOT NULL,
    chain_id INTEGER NOT NULL,
    tx_hash TEXT,
    status TEXT NOT NULL,            -- SUBMITTED | MINED | REVERTED | NOT_SENT
    block_number TEXT,
    amount_in TEXT NOT NULL,
    min_amount_out TEXT NOT NULL,
    quote_block TEXT,
    quoted_out TEXT,
    deadline TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS verifications (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES jobs(id),
    agent_id TEXT NOT NULL,
    pass INTEGER NOT NULL,
    delivered TEXT,
    benchmark_out TEXT,
    benchmark_block TEXT,
    shortfall_bps INTEGER,
    price_impact_bps INTEGER,
    total_fee_wei TEXT,
    reasons TEXT,
    report TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_verifications_job ON verifications(job_id)`,
];

export async function migrate(db: Client): Promise<void> {
  await db.batch(SCHEMA, "write");
}

let shared: Promise<Client> | null = null;

const LOCAL_FALLBACK = "file:data/bestex.db";
const SCHEMES = ["libsql:", "https:", "http:", "wss:", "ws:", "file:"];

/**
 * Resolves the database URL. Outside production an unset DATABASE_URL falls
 * back to the local SQLite file; in production it is a configuration error
 * (a serverless filesystem is read-only and the local file is not deployed).
 */
export function databaseUrl(): string {
  const url = readEnv("DATABASE_URL");
  if (!url) {
    if (isProduction()) {
      throw new ConfigError("DATABASE_URL", "missing", "is not set; refusing to fall back to the local SQLite file in production");
    }
    return LOCAL_FALLBACK;
  }
  const scheme = url.slice(0, url.indexOf(":") + 1).toLowerCase();
  if (!SCHEMES.includes(scheme)) {
    throw new ConfigError("DATABASE_URL", "invalid", `has unsupported scheme "${scheme || "none"}" (expected libsql:, https: or file:)`);
  }
  if (scheme !== "file:" && /\.turso\.io(?::\d+)?(?:\/|$)/i.test(url) && !readEnv("DATABASE_AUTH_TOKEN")) {
    throw new ConfigError("DATABASE_AUTH_TOKEN", "missing", "is not set but DATABASE_URL points at Turso, which requires it");
  }
  return url;
}

/** Problems with the database configuration, as names and kinds only. */
export function databaseConfigProblems(): ConfigProblem[] {
  try {
    databaseUrl();
    return [];
  } catch (err) {
    return err instanceof ConfigError ? [{ variable: err.variable, problem: err.problem }] : [];
  }
}

/** Target description safe to log: scheme + host (or file path). Never the token. */
function describeTarget(url: string): string {
  if (url.startsWith("file:")) return url;
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return "(unparseable url)";
  }
}

/** Process-wide client, migrated on first use. */
export function getDb(): Promise<Client> {
  if (!shared) {
    shared = (async () => {
      const url = databaseUrl();
      const authToken = readEnv("DATABASE_AUTH_TOKEN");
      console.info(`[db] connecting to ${describeTarget(url)} (auth token: ${authToken ? "set" : "not set"})`);
      if (url.startsWith("file:")) mkdirSync(dirname(url.slice("file:".length)), { recursive: true });
      const db = createClient({ url, authToken });
      try {
        await migrate(db);
      } catch (err) {
        console.error(`[db] schema check failed on ${describeTarget(url)}: ${err instanceof Error ? err.message : String(err)}`);
        throw err;
      }
      return db;
    })().catch((err) => {
      shared = null;
      throw err;
    });
  }
  return shared;
}

/** Fresh isolated in-memory database (tests and proof scripts). */
export async function createMemoryDb(): Promise<Client> {
  const db = createClient({ url: ":memory:" });
  await migrate(db);
  return db;
}
