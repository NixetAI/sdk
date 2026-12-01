import { APIError } from "@nixet/sdk";

/**
 * What each step did, printed as it happens and summarised at the end.
 *
 * `planned` is what a dry run would have done. `warning` is a difference the
 * API cannot reconcile on its own, such as a guardrail whose rules changed:
 * guardrails have no update, so it needs a new name.
 */
export type Outcome =
  | "created"
  | "updated"
  | "unchanged"
  | "deleted"
  | "planned"
  | "skipped"
  | "warning"
  | "failed";

export interface Entry {
  step: string;
  outcome: Outcome;
  detail: string;
}

export class Report {
  readonly entries: Entry[] = [];

  add(step: string, outcome: Outcome, detail: string): void {
    this.entries.push({ step, outcome, detail });
    console.log(`  ${outcome.padEnd(9)} ${step}${detail ? ` — ${detail}` : ""}`);
  }

  get failed(): boolean {
    return this.entries.some((entry) => entry.outcome === "failed");
  }

  summary(): void {
    const counts = new Map<Outcome, number>();
    for (const { outcome } of this.entries) counts.set(outcome, (counts.get(outcome) ?? 0) + 1);
    const line = [...counts].map(([outcome, n]) => `${n} ${outcome}`).join(", ");
    console.log(`\n${line || "nothing to do"}`);

    const problems = this.entries.filter((e) => e.outcome === "failed" || e.outcome === "warning");
    for (const { step, outcome, detail } of problems) {
      console.log(`  ${outcome.toUpperCase()} ${step}: ${detail}`);
    }
  }
}

/** The error as the API gave it, with the request id support will ask for. Never a key. */
export function describeError(error: unknown): string {
  if (error instanceof APIError) {
    const request = error.requestId ? ` (request ${error.requestId})` : "";
    return `${error.status} ${error.message}${request}`;
  }
  if (error instanceof Error) return error.message;
  return String(error);
}

export function heading(text: string): void {
  console.log(`\n${text}`);
}
