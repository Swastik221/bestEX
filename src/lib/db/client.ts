/**
 * SQLite persistence via libSQL. Locally `file:data/bestex.db`; the same code
 * works against a hosted libSQL/Turso URL for deployment. Server-only.
 */
import { createClient, type Client } from "@libsql/client";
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

export function databaseUrl(): string {
  return process.env.DATABASE_URL?.trim() || "file:data/bestex.db";
}

/** Process-wide client, migrated on first use. */
export function getDb(): Promise<Client> {
  if (!shared) {
    shared = (async () => {
      const url = databaseUrl();
      if (url.startsWith("file:")) mkdirSync(dirname(url.slice("file:".length)), { recursive: true });
      const db = createClient({ url, authToken: process.env.DATABASE_AUTH_TOKEN || undefined });
      await migrate(db);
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
