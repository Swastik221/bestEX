/**
 * Explicit job lifecycle. Pure module: no I/O, safe to import anywhere.
 *
 *   CREATED -> BIDDING -> SELECTED -> EXECUTING -> VERIFYING -> SETTLING -> COMPLETED
 *       \_________\__________\___________\____________\___________\------> FAILED
 *
 * VERIFYING -> SETTLING is only legal when the independent verifier passed, so a
 * job in SETTLING always has verified execution behind it. Cross-chain steps
 * (Unichain execution, Hedera settlement) are sequential, NOT atomic.
 */
export const JOB_STATES = [
  "CREATED",
  "BIDDING",
  "SELECTED",
  "EXECUTING",
  "VERIFYING",
  "SETTLING",
  "COMPLETED",
  "FAILED",
] as const;
export type JobState = (typeof JOB_STATES)[number];

const TRANSITIONS: Record<JobState, readonly JobState[]> = {
  CREATED: ["BIDDING", "FAILED"],
  BIDDING: ["SELECTED", "FAILED"],
  SELECTED: ["EXECUTING", "FAILED"],
  EXECUTING: ["VERIFYING", "FAILED"],
  VERIFYING: ["SETTLING", "FAILED"],
  SETTLING: ["COMPLETED", "FAILED"],
  COMPLETED: [],
  FAILED: [],
};

export const TERMINAL_STATES: readonly JobState[] = ["COMPLETED", "FAILED"];

/**
 * Who is responsible for a failure. Only `agent` faults count against an
 * agent's reputation; infrastructure problems (RPC, facilitator, mirror node)
 * and buyer problems (underfunded/invalid payment) never do.
 */
export const FAILURE_FAULTS = ["agent", "infra", "buyer", "none"] as const;
export type FailureFault = (typeof FAILURE_FAULTS)[number];

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: JobState,
    readonly to: JobState,
  ) {
    super(`Illegal job transition ${from} -> ${to}`);
  }
}

export function canTransition(from: JobState, to: JobState): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: JobState, to: JobState): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}

export function isTerminal(state: JobState): boolean {
  return TERMINAL_STATES.includes(state);
}

export function isJobState(value: string): value is JobState {
  return (JOB_STATES as readonly string[]).includes(value);
}
