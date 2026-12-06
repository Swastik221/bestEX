import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentEvmAddress, agentHederaAccount, identityConfigProblems } from "../../agents/registry";
import { databaseUrl } from "../../db/client";
import { serverErrorResponse } from "../../http/server-error";
import { ConfigError, readEnv } from "../env";

const KEY = `0x${"11".repeat(32)}`;
const TURSO = "libsql://bestex-example.aws-us-east-1.turso.io";

function setIdentity() {
  vi.stubEnv("BUYER_EVM_PRIVATE_KEY", KEY);
  for (const n of [1, 2, 3]) {
    vi.stubEnv(`AGENT_${n}_EVM_PRIVATE_KEY`, KEY);
    vi.stubEnv(`HEDERA_AGENT_${n}_ID`, `0.0.${1000 + n}`);
  }
}

let errorLog: string[];
beforeEach(() => {
  errorLog = [];
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void errorLog.push(a.join(" ")));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("readEnv", () => {
  it("trims whitespace and one pair of wrapping quotes", () => {
    vi.stubEnv("X_TEST", `  "${KEY}"\n`);
    expect(readEnv("X_TEST")).toBe(KEY);
    vi.stubEnv("X_TEST", "''");
    expect(readEnv("X_TEST")).toBeUndefined();
  });
});

describe("agent identity configuration", () => {
  it("reports a missing variable by name", () => {
    vi.stubEnv("AGENT_1_EVM_PRIVATE_KEY", "");
    expect(() => agentEvmAddress("agent-1")).toThrowError(new ConfigError("AGENT_1_EVM_PRIVATE_KEY", "missing", "is not set"));
  });

  it("reports a malformed key as malformed (not 'missing') and never echoes it", () => {
    vi.stubEnv("AGENT_1_EVM_PRIVATE_KEY", "deadbeef");
    try {
      agentEvmAddress("agent-1");
      expect.unreachable();
    } catch (e) {
      expect((e as ConfigError).problem).toBe("malformed");
      expect((e as Error).message).not.toContain("deadbeef");
    }
  });

  it("accepts a key pasted with quotes", () => {
    vi.stubEnv("AGENT_1_EVM_PRIVATE_KEY", `"${KEY}"`);
    expect(agentEvmAddress("agent-1")).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });

  it("validates Hedera account ids", () => {
    vi.stubEnv("HEDERA_AGENT_2_ID", "abc");
    expect(() => agentHederaAccount("agent-2")).toThrow(/HEDERA_AGENT_2_ID: is malformed/);
  });

  it("lists every identity problem at once", () => {
    setIdentity();
    vi.stubEnv("BUYER_EVM_PRIVATE_KEY", "");
    vi.stubEnv("AGENT_3_EVM_PRIVATE_KEY", "0x12");
    vi.stubEnv("HEDERA_AGENT_1_ID", "");
    expect(identityConfigProblems()).toEqual([
      { variable: "BUYER_EVM_PRIVATE_KEY", problem: "missing" },
      { variable: "AGENT_3_EVM_PRIVATE_KEY", problem: "malformed" },
      { variable: "HEDERA_AGENT_1_ID", problem: "missing" },
    ]);
  });
});

describe("database configuration", () => {
  it("falls back to the local file outside production", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DATABASE_URL", "");
    expect(databaseUrl()).toBe("file:data/bestex.db");
  });

  it("refuses the local fallback in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "");
    expect(() => databaseUrl()).toThrow(/DATABASE_URL: is not set; refusing to fall back/);
  });

  it("requires a token for Turso and accepts it when present", () => {
    vi.stubEnv("DATABASE_URL", TURSO);
    vi.stubEnv("DATABASE_AUTH_TOKEN", "");
    expect(() => databaseUrl()).toThrow(/DATABASE_AUTH_TOKEN: is not set/);
    vi.stubEnv("DATABASE_AUTH_TOKEN", "test-token-value");
    expect(databaseUrl()).toBe(TURSO);
  });

  it("rejects unsupported schemes", () => {
    vi.stubEnv("DATABASE_URL", "postgres://x");
    expect(() => databaseUrl()).toThrow(/unsupported scheme "postgres:"/);
  });
});

describe("server error responses", () => {
  it("turns a ConfigError into 503 with variable names only", async () => {
    setIdentity();
    vi.stubEnv("DATABASE_URL", TURSO);
    vi.stubEnv("DATABASE_AUTH_TOKEN", "super-secret-token");
    vi.stubEnv("AGENT_2_EVM_PRIVATE_KEY", "");
    const res = serverErrorResponse("GET /api/dashboard", new ConfigError("AGENT_2_EVM_PRIVATE_KEY", "missing", "is not set"));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toEqual({
      error: "Server configuration incomplete",
      code: "CONFIG_INCOMPLETE",
      problems: [{ variable: "AGENT_2_EVM_PRIVATE_KEY", problem: "missing" }],
    });
    expect(JSON.stringify(body)).not.toMatch(/super-secret-token|1111111111/);
  });

  it("hides unexpected errors from the client and redacts secrets in the log", async () => {
    vi.stubEnv("DATABASE_AUTH_TOKEN", "super-secret-token");
    const res = serverErrorResponse("GET /api/agents", new Error(`boom with super-secret-token and ${KEY}`));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal server error", code: "INTERNAL" });
    const log = errorLog.join("\n");
    expect(log).toContain("[api GET /api/agents] Error: boom");
    expect(log).not.toContain("super-secret-token");
    expect(log).not.toContain(KEY);
  });
});
