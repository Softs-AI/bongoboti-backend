import type { ToolContext } from "../types";
import { asRec } from "./read";
import { MAX_MONEY, objectSchema, writeTool } from "./writeCommon";

/**
 * Shop settings. `PUT /settings/update` sets only the keys it is sent, so each
 * tool leaves every other setting as it was. The Settings page is for super
 * admins, so these are too.
 */

const PERMISSIONS = ["settings.manage"];
const PHONE_PATTERN = "^[0-9+\\-() ]{6,25}$";
const HTTPS_URL = "^https://[^\\s]{4,290}$";
const SOCIALS = [
  "facebook",
  "messenger",
  "instagram",
  "youtube",
  "tiktok",
  "twitter",
  "linkedin",
] as const;

const save = async (ctx: ToolContext, changes: Record<string, unknown>) => {
  await ctx.api.put("/settings/update", changes);
  return { ok: true, updated: Object.keys(changes), adminPath: "/settings" };
};

export const settingsTools = [
  writeTool<Partial<Record<"address" | "phoneNumber" | "whatsAppNumber" | "email", string>>>({
    name: "update_shop_contact",
    description:
      "Change the shop's contact details shown to customers: address, phoneNumber, whatsAppNumber, email. Send only the ones the user wants changed.",
    permissions: PERMISSIONS,
    schema: {
      ...objectSchema({
        address: { type: "string", minLength: 1, maxLength: 300, pattern: "\\S" },
        phoneNumber: { type: "string", pattern: PHONE_PATTERN },
        whatsAppNumber: { type: "string", pattern: PHONE_PATTERN },
        email: { type: "string", maxLength: 254, pattern: "^[^@\\s]{1,64}@[^@\\s]{1,189}$" },
      }),
      minProperties: 1,
    },
    call: (args, ctx) => save(ctx, args),
  }),

  writeTool<Partial<Record<(typeof SOCIALS)[number], string>>>({
    name: "update_social_links",
    description:
      "Set the shop's social media links shown on the storefront. Each must be a full https:// link the merchant gave. Send only the ones to change.",
    permissions: PERMISSIONS,
    schema: {
      ...objectSchema(
        Object.fromEntries(SOCIALS.map((key) => [key, { type: "string", pattern: HTTPS_URL }])),
      ),
      minProperties: 1,
    },
    call: (args, ctx) => save(ctx, args),
  }),

  writeTool<{ metaTitle?: string; metaDescription?: string; metaKeywords?: string[] }>({
    name: "update_seo",
    description:
      "Set the shop's search engine text: metaTitle (up to 70 characters), metaDescription (up to 170), metaKeywords (up to 15 short words; replaces the list). You may write these yourself when the merchant asks you to.",
    permissions: PERMISSIONS,
    schema: {
      ...objectSchema({
        metaTitle: { type: "string", minLength: 1, maxLength: 70, pattern: "\\S" },
        metaDescription: { type: "string", minLength: 1, maxLength: 170, pattern: "\\S" },
        metaKeywords: {
          type: "array",
          minItems: 1,
          maxItems: 15,
          items: { type: "string", minLength: 1, maxLength: 40, pattern: "\\S" },
        },
      }),
      minProperties: 1,
    },
    call: (args, ctx) => save(ctx, args),
  }),

  writeTool<{ label: string; amount: number }>({
    name: "add_delivery_area",
    description:
      "Set the delivery charge of an area, for example label 'Inside Dhaka' amount 60. An area with the same name gets the new charge; a new name is added. Other areas stay as they are. The merchant must give the amount.",
    permissions: PERMISSIONS,
    schema: {
      ...objectSchema({
        label: { type: "string", minLength: 1, maxLength: 60, pattern: "\\S" },
        amount: { type: "number", minimum: 0, maximum: MAX_MONEY },
      }),
      required: ["label", "amount"],
    },
    async call(args, ctx) {
      const settings = asRec(asRec(await ctx.api.get("/settings/get-all")).result);
      const label = args.label.trim();
      const areas = (Array.isArray(settings.deliveryCharges) ? settings.deliveryCharges : []).map(
        (area: unknown) => ({ ...asRec(area) }),
      );
      const same = areas.find(
        (area) => String(area.label ?? "").trim().toLowerCase() === label.toLowerCase(),
      );
      if (same) same.amount = args.amount;
      else areas.push({ label, amount: args.amount });
      return save(ctx, { deliveryCharges: areas });
    },
  }),

  writeTool<{ on: boolean }>({
    name: "set_free_delivery",
    description: "Turn free delivery on every order on (true) or off (false).",
    permissions: PERMISSIONS,
    schema: { ...objectSchema({ on: { type: "boolean" } }), required: ["on"] },
    call: (args, ctx) => save(ctx, { isFreeDeliveryOn: args.on }),
  }),
];
