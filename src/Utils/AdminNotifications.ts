import { customSocketIo } from "..";
import AdminNotification, {
  AdminNotificationSeverity,
  AdminNotificationType,
  NotificationChange,
} from "../AdminModels/AdminNotificationModel";

/** Roles that receive (and can open) admin notifications. */
export const NOTIFICATION_RECIPIENT_ROLES = ["super-admin", "admin"];

interface Actor {
  _id?: any;
  name?: string;
  role?: string;
}

interface CreateParams {
  type: AdminNotificationType;
  severity?: AdminNotificationSeverity;
  title: string;
  message: string;
  entityType: "order" | "product" | "conversation";
  entityId?: string;
  entityLabel?: string;
  link?: string;
  actor?: Actor | null;
  changes?: NotificationChange[];
  meta?: Record<string, any>;
}

/**
 * Store a notification and tell connected admin panels to refetch. The socket
 * event carries no content (the socket has no auth): clients load the details
 * through the authenticated API. The admin who did the action has it marked
 * read already. Never throws: a failed notification must not fail the action.
 */
export const createAdminNotification = async (params: CreateParams) => {
  try {
    const actorId = params.actor?._id;
    const doc = await AdminNotification.create({
      type: params.type,
      severity: params.severity ?? "warning",
      title: params.title,
      message: params.message,
      entityType: params.entityType,
      entityId: params.entityId ?? "",
      entityLabel: params.entityLabel ?? "",
      link: params.link ?? "",
      actor: actorId,
      actorName: params.actor?.name ?? "",
      actorRole: params.actor?.role ?? "",
      changes: params.changes ?? [],
      meta: params.meta ?? {},
      readBy: actorId ? [{ user: actorId, readAt: new Date() }] : [],
    });
    pingAdminNotifications();
    return doc;
  } catch (error) {
    console.error("createAdminNotification failed", error);
    return null;
  }
};

export const pingAdminNotifications = () => {
  try {
    customSocketIo?.emit("adminNotifications:changed", { at: Date.now() });
  } catch {
    /* socket not ready: clients still poll */
  }
};

/* ---------------------------------------------------------------- diffing */

const PRODUCT_FIELD_LABELS: Record<string, string> = {
  name: "Name",
  slug: "Slug",
  sku: "SKU",
  buyingPrice: "Buying price",
  price: "Price",
  discountPrice: "Discount price",
  availableQuantity: "Stock quantity",
  isAvailable: "Taking orders",
  isPreOrder: "Pre-order",
  brand: "Brand",
  productCategory: "Category",
  subCategory: "Sub category",
  productType: "Main category",
  optionIds: "Attributes",
  details: "Details",
  productDescription: "Description",
  howToUse: "How to use",
  banglaDescription: "Bangla description",
  mainImageUrl: "Main image",
  images: "Images",
  video: "Video",
  isFeatured: "Featured",
  isTopSelling: "Top selling",
  isCombo: "Combo",
  isOnSale: "On sale",
  isNewArrival: "New arrival",
  isBestSeller: "Best seller",
  isAvailableInLandingPage: "Landing page",
  showInHome: "Show in home",
  variants: "Variants",
  relatedProducts: "Related products",
  linkedProduct: "Linked product",
  faqs: "FAQs",
  metaTitle: "Meta title",
  metaDescription: "Meta description",
  keywords: "Keywords",
  mainImageAlt: "Main image alt",
  imageOneAlt: "Image 1 alt",
  imageTwoAlt: "Image 2 alt",
  imageThreeAlt: "Image 3 alt",
  posProductId: "POS product id",
};

/** Derived ids that change along with their name field; not worth listing. */
const IGNORED_FIELDS = new Set([
  "_id",
  "__v",
  "id",
  "createdAt",
  "updatedAt",
  "brandSlug",
  "brandId",
  "categorySlug",
  "categoryId",
  "subCategorySlug",
  "subCategoryId",
  "rating",
  "reviewCount",
  "totalSold",
  "productWiseSerial",
  "categoryWiseSerial",
  "brandWiseSerial",
  "reviewImages",
]);

/** Rich-text fields: say they changed, don't store the whole HTML twice. */
const LONG_TEXT_FIELDS = new Set([
  "details",
  "productDescription",
  "howToUse",
  "banglaDescription",
]);

const MAX_VALUE_LENGTH = 300;

const normalize = (value: any): any => {
  if (value === undefined || value === null || value === "") return "";
  if (Array.isArray(value)) return value.map(normalize);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    if (typeof value.toHexString === "function") return value.toHexString();
    const out: Record<string, any> = {};
    Object.keys(value)
      .filter((key) => key !== "_id")
      .sort()
      .forEach((key) => (out[key] = normalize(value[key])));
    return out;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    // Numbers and booleans arrive as strings from some forms.
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
    if (trimmed !== "" && !isNaN(Number(trimmed))) return Number(trimmed);
    return trimmed;
  }
  return value;
};

const stripHtml = (value: string) =>
  value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const display = (field: string, value: any): string => {
  if (value === "" || value === undefined || value === null) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) {
    if (field === "variants" || field === "relatedProducts")
      return `${value.length} product${value.length === 1 ? "" : "s"}`;
    if (field === "optionIds") return `${value.length} value${value.length === 1 ? "" : "s"}`;
    if (field === "images" || field === "faqs")
      return `${value.length} item${value.length === 1 ? "" : "s"}`;
    if (!value.length) return "—";
    return value.map((v) => (typeof v === "object" ? JSON.stringify(v) : String(v))).join(", ");
  }
  if (typeof value === "object") return JSON.stringify(value);
  let text = String(value);
  if (LONG_TEXT_FIELDS.has(field)) text = stripHtml(text);
  return text.length > MAX_VALUE_LENGTH
    ? `${text.slice(0, MAX_VALUE_LENGTH)}…`
    : text;
};

/**
 * Field-by-field changes between a product before the update and the fields
 * that were sent. Only fields that were sent and actually differ are listed.
 */
export const diffProduct = (
  before: Record<string, any>,
  sent: Record<string, any>,
): NotificationChange[] => {
  const changes: NotificationChange[] = [];
  Object.keys(sent).forEach((field) => {
    if (IGNORED_FIELDS.has(field)) return;
    if (!(field in PRODUCT_FIELD_LABELS)) return;
    const from = normalize(before?.[field]);
    const to = normalize(sent[field]);
    if (JSON.stringify(from) === JSON.stringify(to)) return;
    changes.push({
      field,
      label: PRODUCT_FIELD_LABELS[field],
      from: LONG_TEXT_FIELDS.has(field) && String(from).length > MAX_VALUE_LENGTH
        ? "(previous text)"
        : display(field, from),
      to: display(field, to),
    });
  });
  return changes;
};

/** Changes that deserve a "warning" instead of "info". */
const SENSITIVE_PRODUCT_FIELDS = new Set([
  "price",
  "discountPrice",
  "buyingPrice",
  "availableQuantity",
  "isAvailable",
  "name",
  "slug",
]);

export const productChangeSeverity = (
  changes: NotificationChange[],
): AdminNotificationSeverity =>
  changes.some((change) => SENSITIVE_PRODUCT_FIELDS.has(change.field))
    ? "warning"
    : "info";

const escapeHtml = (value: string) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

/** History-log HTML: "<strong>Name</strong> updated: Price 900 → 850, …" */
export const changesToHistoryHtml = (
  label: string,
  changes: NotificationChange[],
) => {
  if (!changes.length)
    return `<strong>${escapeHtml(label)}</strong> was saved with no field changes`;
  const items = changes
    .map(
      (change) =>
        `<li><strong>${escapeHtml(change.label)}</strong>: ${escapeHtml(change.from)} → ${escapeHtml(change.to)}</li>`,
    )
    .join("");
  return `<strong>${escapeHtml(label)}</strong> updated (${changes.length} change${
    changes.length === 1 ? "" : "s"
  }):<ul>${items}</ul>`;
};
