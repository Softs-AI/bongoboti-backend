import { getAttributes } from "../Utils/attributeStore";
import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import Order from "../Models/OrderModel";
import Users from "../Models/UserModels";
import { BANGLISH_WORDS } from "./memory";
import { nameForms, wordsOf } from "./privacy";

/**
 * Finds which words of a merchant's message are names of this shop's
 * customers, so "Rahim er order dekhao" reaches the AI provider without the
 * name. The server runs this check itself; the agent has no access to it or to
 * the database, and nothing is sent anywhere.
 */

// Everyday words that are never treated as a name, even when a customer
// record happens to contain one ("Test Customer", "New Shop").
const COMMON_WORDS = new Set(
  (
    "the and for with from that this what when where which who how why are was were has have had not all any can " +
    "will would should could please show give tell list find get make add set edit change update create write need want " +
    "see check help open close last first new old best top most more less many much some today yesterday week month year " +
    "day days hour time now next back only also name names number phone mobile address email customer customers order orders " +
    "product products item items price stock sale sales sell seller sold report reports shop store page coupon coupons " +
    "discount offer banner banners category categories brand brands delivery courier payment cash paid due total amount " +
    "pending confirm confirmed cancel cancelled delivered refund refunded return returned status details detail info " +
    "test demo admin user users dhaka bangla english online website facebook whatsapp color size quantity free " +
    "অর্ডার কাস্টমার প্রোডাক্ট পণ্য দোকান বিক্রি টাকা দাম স্টক কুপন ব্যানার নাম নম্বর নাম্বার ফোন ঠিকানা আমার আমাকে আমি আপনার " +
    "আপনি তুমি তোমার কি কী কেন কিভাবে কীভাবে কোন কোনটা কত কতটা কয়টা কতজন দেখাও দেখান দাও দিন করো করুন করে করতে হবে আছে নাই নেই " +
    "সব সবগুলো গুলো এই ওই সেই আজ আজকে আজকের গতকাল কাল মাস দিন দিনের সপ্তাহ মাসের বছর নতুন পুরাতন সেরা বেশি কম মোট শেষ প্রথম একটা " +
    "এবং আর থেকে জন্য সাথে পেন্ডিং ডেলিভারি রিপোর্ট বলো বলুন লাগবে চাই"
  ).split(" "),
);

const LOOKUP_MS = 4000;

const CACHE_MS = 5 * 60_000;
const MAX_CACHED = 5000;
/** A word to whether it is a name, so repeated words cost no query. */
const cache = new Map<string, { isName: boolean; until: number }>();

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const candidates = (text: string, catalogue: Set<string>): string[] => {
  const out = new Set<string>();
  for (const word of wordsOf(text)) {
    const forms = nameForms(word);
    if (forms.some((f) => COMMON_WORDS.has(f) || BANGLISH_WORDS.has(f) || catalogue.has(f.toLowerCase()))) continue;
    for (const form of forms) if (form.length >= 3) out.add(form);
  }
  // Never cut short: a skipped word could be a name. The message is capped.
  return [...out];
};

/**
 * Throws when the lookup fails: the caller must not send the message then,
 * because it cannot know whether it holds a customer's name.
 */
export const findCustomerWords = async (
  text: string,
): Promise<Set<string>> => {
  // The shop's own attribute words are catalogue talk, not people.
  const catalogue = new Set(
    (await getAttributes()).flatMap((a) =>
      [a.name, ...a.values.map((v) => v.name)].flatMap((n) => wordsOf(n).map((w) => w.toLowerCase())),
    ),
  );
  const now = Date.now();
  const found = new Set<string>();
  const unknown: string[] = [];
  for (const word of candidates(text, catalogue)) {
    const hit = cache.get(word);
    if (!hit || hit.until < now) unknown.push(word);
    else if (hit.isName) found.add(word);
  }
  if (unknown.length === 0) return found;

  const filter: any = {
    name: new RegExp(`(^|[\\s.])(${unknown.map(escapeRegex).join("|")})($|[\\s.,])`, "i"),
  };
  const lists = await Promise.all(
    [Order, Users, IncompleteOrders].map((model: any) =>
      model.distinct("name", filter).maxTimeMS(LOOKUP_MS),
    ),
  );
  const nameWords = new Set(
    lists.flat().flatMap((name: unknown) => wordsOf(String(name ?? "").toLowerCase())),
  );

  if (cache.size > MAX_CACHED) cache.clear();
  for (const word of unknown) {
    const isName = nameWords.has(word);
    cache.set(word, { isName, until: now + CACHE_MS });
    if (isName) found.add(word);
  }
  return found;
};
