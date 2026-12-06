/**
 * How a job is PRESENTED. Pure and client-safe. Never changes stored state:
 * the dashboard always shows the raw DB state next to this label.
 *
 * Unfinished jobs are described by what provably happened: an auction that
 * never reached execution has no transaction, so it is "Expired — no on-chain
 * transaction"; a job with a submitted swap is "pending", never "expired".
 */
import type { JobState } from "./state-machine";

export const LIFECYCLE = ["AUCTION", "SELECTED", "EXECUTING", "VERIFYING", "SETTLING", "COMPLETED"] as const;
export type LifecycleStage = (typeof LIFECYCLE)[number] | "FAILED";

export type Tone = "good" | "info" | "warning" | "critical" | "neutral";

export type DisplayStatus = {
  label: string;
  tone: Tone;
  detail: string;
  stage: LifecycleStage;
  /** True when the label is derived from age rather than a stored state. */
  derived: boolean;
};

/** An auction quote is only actionable for a few minutes (swap deadline is 300 s). */
export const STALE_AFTER_MS = 10 * 60_000;

export function lifecycleStage(state: JobState): LifecycleStage {
  if (state === "CREATED" || state === "BIDDING") return "AUCTION";
  return state;
}

export function displayStatus(
  job: { state: JobState; updatedAt: string; failureFault?: string | null; failureReason?: string | null },
  ctx: { hasTx: boolean; now: number; staleAfterMs?: number },
): DisplayStatus {
  const stage = lifecycleStage(job.state);
  const stale = ctx.now - Date.parse(job.updatedAt) > (ctx.staleAfterMs ?? STALE_AFTER_MS);
  switch (job.state) {
    case "COMPLETED":
      return { label: "Completed", tone: "good", stage, derived: false, detail: "Execution verified and fee settled on Hedera." };
    case "FAILED":
      if (job.failureFault === "none") {
        return { label: "Closed", tone: "neutral", stage, derived: false, detail: job.failureReason ?? "Closed without execution." };
      }
      return {
        label: job.failureFault === "agent" ? "Failed: agent" : job.failureFault === "infra" ? "Failed: infrastructure" : "Failed",
        tone: "critical", stage, derived: false, detail: job.failureReason ?? "",
      };
    case "CREATED":
    case "BIDDING":
    case "SELECTED":
      if (stale && !ctx.hasTx) {
        return {
          label: "Expired", tone: "neutral", stage, derived: true,
          detail: "Auction was never executed. No on-chain transaction was sent; the quote is stale.",
        };
      }
      return job.state === "SELECTED"
        ? { label: "Selected", tone: "info", stage, derived: false, detail: "Winner authorized; awaiting execution." }
        : { label: "Auction open", tone: "info", stage, derived: false, detail: "Bids collected; awaiting buyer authorization." };
    case "EXECUTING":
      return ctx.hasTx
        ? { label: "Pending receipt", tone: "warning", stage, derived: stale, detail: "Swap submitted on Unichain; awaiting receipt reconciliation." }
        : { label: "Executing", tone: "info", stage, derived: false, detail: "Winning agent is preparing the swap." };
    case "VERIFYING":
      return { label: stale ? "Pending verification" : "Verifying", tone: stale ? "warning" : "info", stage, derived: stale,
        detail: "Swap mined; independent verification not yet recorded." };
    case "SETTLING":
      return { label: stale ? "Pending settlement" : "Settling", tone: stale ? "warning" : "info", stage, derived: stale,
        detail: "Execution verified; the x402 fee payment on Hedera is not yet confirmed." };
  }
}
