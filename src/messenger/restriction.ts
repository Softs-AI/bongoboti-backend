import MessengerSettings from "../AdminModels/MessengerSettingsModel";

/** Meta's subcode for "You are temporarily restricted from sending messages". It holds for the whole Page. */
const RESTRICTED = 1893063;
/** Too many messages: the limits of the app and of the Page. */
const TOO_MANY = [4, 32, 613, 80001, 80006];
/** The same codes, but about one customer or another kind of message, so the Page may go on. */
const NOT_THE_PAGE = [2018338, 2018354];
/** Meta takes no message from the Page for now, and will later. */
export const isRestriction = (error: any): boolean =>
  error?.subcode === RESTRICTED || (TOO_MANY.includes(error?.code) && !NOT_THE_PAGE.includes(error?.subcode));

const MINUTE = 60 * 1000;
/**
 * When Meta says how long it lasts, a minute after that. Else knocking often
 * may prolong it: every half hour at first, then every two hours.
 */
export const nextTryAfter = (since: number, now: number, told?: number): Date =>
  new Date(now + (told ? told + MINUTE : (now - since < 180 * MINUTE ? 30 : 120) * MINUTE));

const ONLY = { key: "page" };

export interface Restriction {
  since: Date;
  nextTryAt: Date;
  /** Missing when it began before reasons were kept. */
  reason?: string;
}

/** Null while Meta lets the Page write. */
export const loadRestriction = async (): Promise<Restriction | null> => {
  const saved = await MessengerSettings.findOne(ONLY).select("restrictedSince nextTryAt restrictedReason").lean();
  return saved?.restrictedSince ? { since: saved.restrictedSince, nextTryAt: saved.nextTryAt ?? saved.restrictedSince, reason: saved.restrictedReason } : null;
};

/** True when a reply may go out: always without a restriction, else for the one that gets this turn to try. */
export const claimTry = async (now = Date.now()): Promise<boolean> => {
  const restriction = await loadRestriction();
  if (!restriction) return true;
  const { modifiedCount } = await MessengerSettings.updateOne(
    { ...ONLY, restrictedSince: { $ne: null }, nextTryAt: { $lte: new Date(now) } },
    { $set: { nextTryAt: nextTryAfter(Number(restriction.since), now) } },
  );
  return modifiedCount > 0;
};

/** Meta's words with its code, as in "… (code 10, 1893063)". */
export const reasonOf = (error: any): string => {
  const codes = [error?.code, error?.subcode].filter(Boolean).join(", ");
  return `${error?.message ?? "Meta gave no reason"}${codes ? ` (code ${codes})` : ""}`;
};

/** `told`: how long it lasts, if Meta said so. Returns true when this is news. */
export const noteRestriction = async (reason: string, told?: number, now = Date.now()): Promise<boolean> => {
  const { modifiedCount } = await MessengerSettings.updateOne(
    { ...ONLY, restrictedSince: null },
    { $set: { restrictedSince: new Date(now), nextTryAt: nextTryAfter(now, now, told), restrictedReason: reason } },
  );
  if (!modifiedCount) {
    await MessengerSettings.updateOne({ ...ONLY, restrictedSince: { $ne: null } }, { $set: { restrictedReason: reason, ...(told ? { nextTryAt: nextTryAfter(now, now, told) } : {}) } });
  }
  return modifiedCount > 0;
};

/** After a message went out. Returns true when that ended a restriction. */
export const endRestriction = async (): Promise<boolean> => {
  const { modifiedCount } = await MessengerSettings.updateOne(
    { ...ONLY, restrictedSince: { $ne: null } },
    { $unset: { restrictedSince: "", nextTryAt: "", restrictedReason: "" } },
  );
  return modifiedCount > 0;
};
