/**
 * What a confirm card shows before a write runs: a Bangla title and the values
 * the change will save, as the merchant sees them (real values: the card is
 * only ever on the merchant's own screen, never sent to the AI). Internal ids
 * are left out; a product id shows the product's name when it is known.
 */

export type PendingActionStatus = "pending" | "done" | "declined" | "failed" | "expired";

export interface PendingActionCard {
  /** The AssistantPendingAction _id the Yes/No buttons send back. */
  id: string;
  tool: string;
  title: string;
  fields: { label: string; value: string }[];
  status: PendingActionStatus;
  /** What happened after Yes or No, for the card. */
  note?: string;
  /** Where to see the result in the admin. */
  adminPath?: string;
  /** Every record a batch will touch (orders, products), from the tool's preview. */
  items?: { title: string; detail?: string; skip?: boolean }[];
  /** Removes or reverses something: the card warns in red. */
  danger?: boolean;
}

const TITLES: Record<string, string> = {
  create_product: "নতুন প্রোডাক্ট যোগ",
  update_product: "প্রোডাক্ট আপডেট",
  create_category: "নতুন ক্যাটাগরি তৈরি",
  create_brand: "নতুন ব্র্যান্ড তৈরি",
  create_banner: "নতুন ব্যানার যোগ",
  create_coupon: "নতুন কুপন তৈরি",
  update_coupon: "কুপন আপডেট",
  update_category: "ক্যাটাগরি আপডেট",
  update_brand: "ব্র্যান্ড আপডেট",
  update_shop_contact: "দোকানের যোগাযোগের তথ্য বদল",
  update_social_links: "সোশ্যাল মিডিয়া লিংক সেট",
  update_seo: "SEO টেক্সট সেট",
  add_delivery_area: "ডেলিভারি এরিয়া ও চার্জ",
  set_free_delivery: "ফ্রি ডেলিভারি",
  add_order_note: "অর্ডারে নোট যোগ",
  review_approval: "রিভিউ অনুমোদন",
  update_products: "প্রোডাক্ট আপডেট",
  delete_products: "প্রোডাক্ট ডিলিট (আর ফেরত আসবে না)",
  delete_banners: "ব্যানার ডিলিট",
  delete_categories: "ক্যাটাগরি ডিলিট",
  delete_brands: "ব্র্যান্ড ডিলিট",
  delete_coupons: "কুপন ডিলিট",
};

const STATUS_TITLES: Record<string, string> = {
  Confirmed: "অর্ডার কনফার্ম",
  Cancelled: "অর্ডার বাতিল",
  Delivered: "অর্ডার ডেলিভারড",
  "Delivery Failed": "ডেলিভারি ব্যর্থ",
  Refunded: "অর্ডার রিফান্ড",
};
/** Order moves that undo a sale: the card warns in red. */
const DANGER_STATUSES = new Set(["Cancelled", "Refunded", "Delivery Failed"]);
/** Batch arguments: the card lists their records as items instead. */
const LIST_KEYS = new Set(["items", "orders", "orderIds", "ids", "names"]);
const MAX_ITEMS = 60;

const LABELS: Record<string, string> = {
  name: "নাম",
  slug: "Slug",
  description: "বিবরণ",
  price: "দাম",
  buyingPrice: "কেনা দাম",
  brand: "ব্র্যান্ড",
  imageKeys: "ছবি",
  imageKey: "ছবি",
  isActive: "চালু থাকবে",
  stock: "স্টক",
  redirectUrl: "লিংক",
  bannerType: "ব্যানারের ধরন",
  title: "টাইটেল",
  subtitle: "সাবটাইটেল",
  ctaLabel: "বাটনের লেখা",
  couponCode: "কুপন কোড",
  newCode: "নতুন কোড",
  discountType: "ডিসকাউন্টের ধরন",
  discountAmount: "ডিসকাউন্ট",
  minimumOrderAmount: "সর্বনিম্ন অর্ডার",
  expiryDate: "মেয়াদ শেষ",
  orderId: "অর্ডার",
  address: "ঠিকানা",
  phoneNumber: "ফোন",
  whatsAppNumber: "WhatsApp",
  email: "ইমেইল",
  facebook: "Facebook",
  messenger: "Messenger",
  instagram: "Instagram",
  youtube: "YouTube",
  tiktok: "TikTok",
  twitter: "Twitter / X",
  linkedin: "LinkedIn",
  metaTitle: "Meta title",
  metaDescription: "Meta description",
  metaKeywords: "Keywords",
  label: "এরিয়া",
  amount: "চার্জ",
  on: "ফ্রি ডেলিভারি",
  note: "নোট",
  approve: "অনুমোদন",
  occasions: "অকেশন",
  fabrics: "ফ্যাব্রিক",
  origin: "উৎস / বুনন",
  category: "ক্যাটাগরি",
  productType: "প্রোডাক্টের ধরন",
  discountPrice: "বিক্রির দাম",
  size: "সাইজ",
  sku: "SKU",
  status: "নতুন স্ট্যাটাস",
  allWithStatus: "যে অর্ডারগুলো",
  reason: "কারণ",
};

const MONEY_KEYS = new Set(["price", "buyingPrice", "minimumOrderAmount", "amount", "discountPrice"]);
const ID_KEYS = new Set(["productId", "categoryId", "bannerId", "reviewId"]);
/** On an edit, `name` is the new name. */
const RENAMES = new Set(["update_product", "update_category", "update_brand"]);
const VALUE_WORDS: Record<string, string> = {
  FIXED: "নির্দিষ্ট টাকা",
  PERCENTAGE: "শতাংশ (%)",
};

const MAX_VALUE = 300;

const show = (key: string, value: unknown, args: Record<string, unknown>): string => {
  if (typeof value === "boolean") return value ? "হ্যাঁ" : "না";
  if (Array.isArray(value)) {
    if (key === "imageKeys") return `${value.length}টি ছবি`;
    return value.map(String).join(", ");
  }
  if (key === "imageKey") return "১টি ছবি";
  if (typeof value === "number") {
    if (key === "discountAmount") {
      return args.discountType === "PERCENTAGE" ? `${value}%` : `৳${value}`;
    }
    return MONEY_KEYS.has(key) ? `৳${value}` : String(value);
  }
  const text = String(value ?? "");
  return VALUE_WORDS[text] ?? text;
};

/** The card for a write that waits for Yes. `productName` resolves productId. */
export const describeAction = (
  tool: string,
  args: Record<string, unknown>,
  opts: {
    productName?: (id: string) => string | undefined;
    items?: { title: string; detail?: string; skip?: boolean }[];
    danger?: boolean;
  } = {},
): Omit<PendingActionCard, "id" | "status"> => {
  const fields: { label: string; value: string }[] = [];
  if (typeof args.productId === "string") {
    const name = opts.productName?.(args.productId);
    if (name) fields.push({ label: "প্রোডাক্ট", value: name.slice(0, MAX_VALUE) });
  }
  for (const [key, value] of Object.entries(args)) {
    if (ID_KEYS.has(key) || LIST_KEYS.has(key) || value === undefined || value === null) continue;
    const text = show(key, value, args).trim();
    if (!text) continue;
    fields.push({
      label: key === "name" && RENAMES.has(tool) ? "নতুন নাম" : (LABELS[key] ?? key),
      value: text.length > MAX_VALUE ? `${text.slice(0, MAX_VALUE)}…` : text,
    });
  }
  const items = (opts.items ?? []).slice(0, MAX_ITEMS).map((item) => ({
    title: item.title.slice(0, 120),
    ...(item.detail ? { detail: item.detail.slice(0, 200) } : {}),
    ...(item.skip ? { skip: true } : {}),
  }));
  if (items.length) {
    const going = items.filter((item) => !item.skip).length;
    fields.push({ label: "মোট", value: `${going}টি${going < items.length ? ` (${items.length - going}টি বাদ)` : ""}` });
  }
  const status = typeof args.status === "string" ? args.status : "";
  const danger = opts.danger || DANGER_STATUSES.has(status) || tool.startsWith("delete_");
  return {
    tool,
    title: (tool === "change_order_status" ? STATUS_TITLES[status] : TITLES[tool]) ?? "পরিবর্তন",
    fields: fields.slice(0, 20),
    ...(items.length ? { items } : {}),
    ...(danger ? { danger: true } : {}),
  };
};
