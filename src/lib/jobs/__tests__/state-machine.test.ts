import { describe, expect, it } from "vitest";
import { JOB_STATES, assertTransition, canTransition, isTerminal, InvalidTransitionError } from "../state-machine";

describe("job state machine", () => {
  it("allows the happy path in order", () => {
    const path = ["CREATED", "BIDDING", "SELECTED", "EXECUTING", "VERIFYING", "SETTLING", "COMPLETED"] as const;
    for (let i = 0; i < path.length - 1; i++) expect(canTransition(path[i], path[i + 1])).toBe(true);
  });

  it("forbids skipping verification (EXECUTING -> SETTLING)", () => {
    expect(canTransition("EXECUTING", "SETTLING")).toBe(false);
    expect(() => assertTransition("EXECUTING", "SETTLING")).toThrow(InvalidTransitionError);
  });

  it("forbids moving backwards", () => {
    expect(canTransition("SETTLING", "VERIFYING")).toBe(false);
    expect(canTransition("SELECTED", "BIDDING")).toBe(false);
  });

  it("lets every non-terminal state fail, and terminal states go nowhere", () => {
    for (const s of JOB_STATES) {
      if (isTerminal(s)) {
        for (const t of JOB_STATES) expect(canTransition(s, t)).toBe(false);
      } else {
        expect(canTransition(s, "FAILED")).toBe(true);
      }
    }
  });
});
