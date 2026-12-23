import { AdminApiError } from "../adminApiClient";
import type { ActionPreview, AssistantTool, ToolContext } from "../types";
import {
  asRec,
  compact,
  objectSchema,
  OBJECT_ID_PATTERN,
  redactSecrets,
  SLUG_PATTERN,
} from "./read";

/**
 * Shared pieces of the write tools.
 *
 * A write tool sends the user's own values to an existing `/v1/admin/*` route
 * and answers with a SMALL confirmation. It never forwards the saved document: the
 * model gets an id, a name and a link, not a record that could carry secrets
 * or shop text.
 */

export { OBJECT_ID_PATTERN, objectSchema };

/**
 * An uploaded file's key, as returned by `/aws/upload-one`
 * (`products/1731500000000`): letters, digits, "_", "-", "." and
 * "/" only, no leading "/", no "..", at most 200 characters. Never a URL.
 */
export const IMAGE_KEY_PATTERN = "^(?!/)(?!.*\\.\\.)[A-Za-z0-9_\\-./]{1,200}$";

export const imageKeySchema = {
  type: "string",
  maxLength: 200,
  pattern: IMAGE_KEY_PATTERN,
};

export const imageKeysSchema = {
  type: "array",
  minItems: 1,
  maxItems: 10,
  uniqueItems: true,
  items: imageKeySchema,
};

/** A name or title: not blank, at most 200 characters. */
export const nameSchema = {
  type: "string",
  minLength: 1,
  maxLength: 200,
  pattern: "\\S",
};

export const slugSchema = { type: "string", maxLength: 100, pattern: SLUG_PATTERN };

export const MAX_MONEY = 10_000_000;

type WriteToolDef<A> = {
  name: string;
  description: string;
  permissions: string[];
  schema: object;
  call(args: A, ctx: ToolContext): Promise<unknown>;
  /** Checks with no API call, run before the merchant is asked to confirm. */
  check?(args: A): void;
  /** What the change will touch, for the confirm card only (see AssistantTool). */
  preview?(args: A, ctx: ToolContext): Promise<ActionPreview>;
  /** Removes or reverses something: the card warns in red. */
  danger?: boolean;
};

export const writeTool = <A = any>(def: WriteToolDef<A>): AssistantTool<A> => ({
  name: def.name,
  description: def.description,
  tier: "write",
  permissions: def.permissions,
  schema: def.schema,
  run: async (args, ctx) => {
    def.check?.(args);
    return redactSecrets(await def.call(args, ctx));
  },
  ...(def.check ? { check: def.check } : {}),
  ...(def.preview ? { preview: def.preview } : {}),
  ...(def.danger ? { danger: true } : {}),
});

const text = (value: unknown, max = 200): string | undefined =>
  typeof value === "string" ? value.slice(0, max) : undefined;

/** `{ ok: true, id, name, adminPath }`: all the model ever gets back. */
export const confirmation = (parts: {
  id?: unknown;
  name?: unknown;
  adminPath: string;
}) =>
  compact({
    ok: true,
    id: text(parts.id == null ? undefined : String(parts.id), 64),
    name: text(parts.name),
    adminPath: parts.adminPath,
  });

/**
 * The saved record out of a create/update answer. A route can answer 2xx
 * without having saved anything (a duplicate coupon does), so no record means
 * failure, with the route's own message.
 */
export const savedRecord = (body: unknown, what: string) => {
  const record = asRec(asRec(body).result);
  if (record._id === undefined || record._id === null) {
    const message = text(asRec(body).message, 300);
    throw new AdminApiError(409, message || `The ${what} was not saved`);
  }
  return record;
};

/**
 * "Skin Care" becomes "skin-care". A name with no latin letters or digits
 * (Bangla, say) has no slug of its own: the caller must ask the user for one.
 */
export const slugFromName = (name: string): string =>
  name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100)
    .replace(/-+$/g, "");

export const needSlug = (name: string): string => {
  const slug = slugFromName(name);
  if (!slug) {
    throw new AdminApiError(
      400,
      "This name has no latin letters or digits, so no slug can be made from it. Ask the user for a slug (lowercase english words joined by -) and call again with slug.",
    );
  }
  return slug;
};

export const isObjectId = (value: unknown): value is string =>
  typeof value === "string" && new RegExp(OBJECT_ID_PATTERN).test(value);
