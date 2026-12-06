/**
 * Browser-side client for the existing job API. Client-safe (no server imports).
 *
 * The operator token is passed in per call from memory; it is never stored,
 * logged or rendered. Every state shown to the user comes from a server
 * response: nothing here assumes a transaction happened.
 */
import type { SwapRequestField } from "./request-schema";

export type ApiFailure = {
  ok: false;
  status: number;
  message: string;
  fieldErrors?: Partial<Record<SwapRequestField, string>>;
  jobId?: string;
};

type JobLike = { job: { id: string; state: string }; display?: { label: string; detail: string } };

export type CreateResult<T extends JobLike> = { ok: true; jobId: string; detail: T } | ApiFailure;

const TERMINAL = new Set(["COMPLETED", "FAILED"]);

/** Human explanation for an API failure, based on status and the server's own error text. */
export function describeApiError(status: number, body: unknown): string {
  const serverMsg = body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : "";
  if (status === 401) return "Operator token missing or incorrect. Live execution on this deployment is restricted to operators.";
  if (status === 503) return serverMsg || "Live execution is disabled on this deployment.";
  if (status === 400) return serverMsg || "The request was rejected as invalid.";
  if (status === 404) return serverMsg || "Job not found.";
  if (status === 409) return serverMsg || "The job could not advance from its current state.";
  if (status === 502) return serverMsg || "An upstream service (RPC, facilitator) failed.";
  if (status >= 500) return serverMsg || "The server failed to process the request.";
  return serverMsg || `Unexpected response (HTTP ${status}).`;
}

function headers(token: string | undefined): HeadersInit {
  const h: Record<string, string> = { "content-type": "application/json" };
  if (token) h["x-operator-token"] = token;
  return h;
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export async function createSwapRequest<T extends JobLike>(
  input: { tokenIn: string; tokenOut: string; amountInEth: string; recipient: string; maxFeeUsdc: string; maxSlippageBps: string },
  opts: { token?: string; fetchImpl?: typeof fetch } = {},
): Promise<CreateResult<T>> {
  const f = opts.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await f("/api/jobs", { method: "POST", headers: headers(opts.token), body: JSON.stringify(input) });
  } catch (err) {
    return { ok: false, status: 0, message: `Network error: ${err instanceof Error ? err.message : String(err)}. Nothing was created.` };
  }
  const body = await readJson(res);
  if (res.status === 201 && body && typeof body === "object" && "job" in body) {
    const detail = body as T;
    return { ok: true, jobId: detail.job.id, detail };
  }
  const b = (body ?? {}) as { fieldErrors?: ApiFailure["fieldErrors"]; jobId?: string };
  return { ok: false, status: res.status, message: describeApiError(res.status, body), fieldErrors: b.fieldErrors, jobId: b.jobId };
}

export type LifecycleUpdate = { state: string; label?: string };

/**
 * Drives the existing lifecycle one server step at a time (POST /api/jobs/:id/advance)
 * until the job is COMPLETED or FAILED, an error occurs, or progress stalls.
 * Never sends a bidId: the server always authorizes the rank-1 bid.
 */
export async function runLifecycle<T extends JobLike>(
  jobId: string,
  opts: { token?: string; fetchImpl?: typeof fetch; onUpdate?: (detail: T) => void; maxSteps?: number },
): Promise<{ ok: true; finalState: string; detail: T } | ApiFailure> {
  const f = opts.fetchImpl ?? fetch;
  let last = "";
  for (let step = 0; step < (opts.maxSteps ?? 8); step++) {
    let res: Response;
    try {
      res = await f(`/api/jobs/${encodeURIComponent(jobId)}/advance`, { method: "POST", headers: headers(opts.token), body: "{}" });
    } catch (err) {
      return { ok: false, status: 0, message: `Network error during execution: ${err instanceof Error ? err.message : String(err)}. Check the job state before retrying.` };
    }
    const body = await readJson(res);
    const detail = (body && typeof body === "object" && "job" in body ? body : (body as { detail?: unknown })?.detail) as T | undefined;
    if (detail?.job) opts.onUpdate?.(detail);
    if (!res.ok) return { ok: false, status: res.status, message: describeApiError(res.status, body), jobId };
    if (!detail?.job) return { ok: false, status: res.status, message: "Unexpected response from the server.", jobId };
    const state = detail.job.state;
    if (TERMINAL.has(state)) return { ok: true, finalState: state, detail };
    if (state === last) {
      return { ok: false, status: res.status, message: `The job is still ${state}. It may be waiting on a receipt; the dashboard keeps polling.`, jobId };
    }
    last = state;
  }
  return { ok: false, status: 0, message: "Stopped after the maximum number of steps.", jobId };
}

/** Wraps an async action so a second call while the first is pending is ignored (no duplicate submissions). */
export function createSubmitGuard() {
  let pending = false;
  return async function run<R>(action: () => Promise<R>): Promise<R | undefined> {
    if (pending) return undefined;
    pending = true;
    try {
      return await action();
    } finally {
      pending = false;
    }
  };
}
