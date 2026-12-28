import MessengerCase from "../AdminModels/MessengerCaseModel";
import MessengerConversation from "../AdminModels/MessengerConversationModel";
import { median } from "./answerTime";

/** Neither may throw: the customer's answer does not depend on them. */
export const openCase = async (conversationId: string, reason: string): Promise<void> => {
  try {
    await MessengerCase.updateOne(
      { conversationId, open: true },
      { $setOnInsert: { openedAt: new Date() }, $set: { reason: reason.slice(0, 300) } },
      { upsert: true },
    );
  } catch (error: any) {
    // 11000: opened by another call for help at the same moment.
    if (error?.code !== 11000) console.error(`messenger: case not opened (${error?.name ?? "Error"})`);
  }
};

export const closeCase = async (conversationId: string, closedBy: string): Promise<void> => {
  try {
    await MessengerCase.updateOne({ conversationId, open: true }, { $set: { closedAt: new Date(), closedBy }, $unset: { open: 1 } });
  } catch (error: any) {
    console.error(`messenger: case not closed (${error?.name ?? "Error"})`);
  }
};

export interface CaseLine {
  openedAt: Date;
  closedAt?: Date | null;
  closedBy?: string;
}

/** Sums for the report. Without a database. */
export const countCases = (cases: CaseLine[], from: Date, to: Date) => {
  const within = (at?: Date | null) => Boolean(at) && Number(at) >= Number(from) && Number(at) < Number(to);
  const settled = cases.filter((c) => within(c.closedAt));
  const seconds = (list: CaseLine[]) => median(list.map((c) => (Number(c.closedAt) - Number(c.openedAt)) / 1000));
  const people = new Map<string, CaseLine[]>();
  for (const c of settled) people.set(c.closedBy ?? "", [...(people.get(c.closedBy ?? "") ?? []), c]);
  return {
    opened: cases.filter((c) => within(c.openedAt)).length,
    settled: settled.length,
    settleSeconds: seconds(settled),
    people: [...people].map(([name, list]) => ({ name, settled: list.length, settleSeconds: seconds(list) })),
  };
};

export const caseReport = async (from: Date, to: Date) => {
  const inPeriod = { $gte: from, $lt: to };
  const [cases, waiting, assigned] = await Promise.all([
    MessengerCase.find({ $or: [{ openedAt: inPeriod }, { closedAt: inPeriod }] }).select("openedAt closedAt closedBy").lean(),
    // As the inbox counts them, so it includes those from before cases were kept.
    MessengerConversation.countDocuments({ needsHuman: true }),
    MessengerConversation.aggregate([
      { $match: { "assignedTo.name": { $exists: true } } },
      { $group: { _id: "$assignedTo.name", customers: { $sum: 1 }, waiting: { $sum: { $cond: ["$needsHuman", 1, 0] } } } },
      { $sort: { waiting: -1, customers: -1 } },
    ]),
  ]);
  return {
    ...countCases(cases, from, to),
    /** Now, not in the period. */
    waiting,
    workload: assigned.map((a: any) => ({ name: String(a._id), customers: a.customers, waiting: a.waiting })),
  };
};
