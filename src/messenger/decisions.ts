import MessengerDecision from "../AdminModels/MessengerDecisionModel";
import type { Decision } from "./replyJob";

/** Never throws: the customer's answer does not depend on it. */
export const noteDecision = async (decision: Decision): Promise<void> => {
  try {
    await MessengerDecision.create(decision);
  } catch (error: any) {
    console.error(`messenger: decision not saved (${error?.name ?? "Error"})`);
  }
};

type Saved = Pick<Decision, "outcome" | "tools" | "corrected" | "durationMs">;

/** Sums for the report. Exported for tests. */
export const countDecisions = (decisions: Saved[]) => {
  // A newer message made these stale, so another decision stands for them.
  const real = decisions.filter((d) => d.outcome !== "skipped");
  const tally = (names: string[]) => names.reduce<Record<string, number>>((all, name) => ({ ...all, [name]: (all[name] ?? 0) + 1 }), {});
  const calls = real.flatMap((d) => d.tools);
  const times = real.map((d) => d.durationMs).sort((a, b) => a - b);
  return {
    answered: real.filter((d) => d.outcome === "sent").length,
    handedOver: real.filter((d) => d.outcome === "handover").length,
    tools: tally(calls.map((c) => c.name)),
    toolsFailed: tally(calls.filter((c) => !c.ok).map((c) => c.name)),
    corrected: tally(real.flatMap((d) => d.corrected)),
    medianMs: times.length ? times[Math.floor(times.length / 2)] : null,
  };
};

export const decisionReport = async (from: Date, to: Date) =>
  countDecisions(await MessengerDecision.find({ createdAt: { $gte: from, $lt: to } }).select("outcome tools corrected durationMs").lean());
