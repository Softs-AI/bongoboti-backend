/**
 * Normalisation for the customer profile we collect at sign-up: the birthday.
 *
 * It lives in one place because two controllers write these fields — sign-up
 * and the account update.
 */

/** Nobody shopping here is older than this; anything beyond is a typo. */
const MAX_AGE_YEARS = 120;
const MIN_AGE_YEARS = 5;

export interface ProfileFields {
  dateOfBirth?: Date | null;
  birthMonth?: number | null;
  birthDay?: number | null;
}

const toTrimmedString = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

/**
 * Reads a `YYYY-MM-DD` (or ISO) birthday and pins it to UTC midnight.
 *
 * The time is deliberately dropped: we only ever compare the month and day, and
 * a local-midnight Date would shift across the date line and wish some
 * customers a happy birthday a day early. Returns null for anything unusable so
 * a bad value never blocks a registration.
 */
export const parseDateOfBirth = (value: unknown): Date | null => {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : normaliseToUtcDate(value);
  }

  const raw = toTrimmedString(value);
  if (!raw) return null;

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;

  const dateOfBirth = normaliseToUtcDate(parsed);
  const now = new Date();
  const ageInYears =
    (now.getTime() - dateOfBirth.getTime()) / (365.25 * 24 * 60 * 60 * 1000);

  if (ageInYears < MIN_AGE_YEARS || ageInYears > MAX_AGE_YEARS) return null;

  return dateOfBirth;
};

const normaliseToUtcDate = (value: Date): Date =>
  new Date(
    Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()),
  );

/**
 * Builds the profile fields to persist from a request body.
 *
 * Only keys the caller actually sent come back, so a PATCH that touches the
 * delivery address alone never wipes a saved birthday. `birthMonth` and
 * `birthDay` are denormalised alongside the date because the birthday greeting
 * job asks "who has a birthday today?", which a plain Date column cannot answer
 * with an index.
 */
export const buildProfileFields = (body: any): ProfileFields => {
  const fields: ProfileFields = {};
  const has = (key: string) =>
    body && Object.prototype.hasOwnProperty.call(body, key);

  if (has("dateOfBirth")) {
    const dateOfBirth = parseDateOfBirth(body.dateOfBirth);
    fields.dateOfBirth = dateOfBirth;
    fields.birthMonth = dateOfBirth ? dateOfBirth.getUTCMonth() + 1 : null;
    fields.birthDay = dateOfBirth ? dateOfBirth.getUTCDate() : null;
  }

  return fields;
};
