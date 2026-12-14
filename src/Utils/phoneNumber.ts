/**
 * Bangladeshi mobile numbers, normalised to the 11-digit local form.
 *
 * Customers type the same number several ways — `01712345678`,
 * `+8801712345678`, `880 1712-345678` — and storing them verbatim means the
 * same person looks like three different leads, and none of them are findable
 * by an admin searching for the number they were given.
 *
 * Returns "" when the value is not a valid BD mobile number, so callers can
 * treat empty as "reject" without a second check.
 */
export const normaliseBdPhone = (value: unknown): string => {
  if (typeof value !== "string") return "";

  // Everything that is not a digit is formatting: spaces, dashes, brackets, +.
  const digits = value.replace(/\D/g, "");

  // 8801XXXXXXXXX / 01XXXXXXXXX / 1XXXXXXXXX all describe the same number.
  let local = digits;
  if (local.startsWith("88")) local = local.slice(2);
  if (local.length === 10 && local.startsWith("1")) local = `0${local}`;

  return /^01[3-9]\d{8}$/.test(local) ? local : "";
};

/** Human-readable rule, so the API and the storefront word it the same way. */
export const BD_PHONE_HINT =
  "Enter an 11-digit Bangladeshi mobile number, e.g. 01712345678";
