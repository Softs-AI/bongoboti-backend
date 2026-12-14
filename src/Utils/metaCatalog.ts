import axios from "axios";

import ShopSettings from "../AdminModels/ShopSettingsModel";
import Product from "../Models/ProductsModel";

/**
 * Sending the shop's products to its Meta (Facebook / Instagram) catalog.
 *
 * Uses the Catalog Batch API (`POST /{catalog_id}/items_batch`). Each product
 * becomes one catalog item whose `id` is the product's public id (the product's `id`) —
 * the same value the storefront sends as `content_ids` on Pixel and
 * Conversions API events, so catalog ads can match views, carts and purchases
 * to items. Sending an item again updates it rather than duplicating it.
 * Meta processes batches asynchronously and hands back a `handle` per request;
 * `checkBatchStatus` reads what it made of them.
 */

const GRAPH_VERSION = process.env.META_GRAPH_VERSION || "v21.0";
const GRAPH_URL = `https://graph.facebook.com/${GRAPH_VERSION}`;
const REQUEST_TIMEOUT_MS = 30_000;

/** Meta accepts up to 5000 per request; smaller keeps each call quick. */
export const META_BATCH_SIZE = 1000;

const SITE_URL = (
  process.env.STOREFRONT_URL ||
  process.env.CLIENT_BASE_URL ||
  "https://bongoboti.com"
).replace(/\/+$/, "");
const IMAGE_BASE_URL = (
  process.env.PRODUCT_IMAGE_BASE_URL || ""
).replace(/\/+$/, "");
/** Used when a product has no brand of its own. */
const FALLBACK_BRAND = process.env.META_CATALOG_BRAND || "Bongoboti";
const CURRENCY = "BDT";

/* -------------------------------------------------------------------------- */
/*  Item mapping                                                              */
/* -------------------------------------------------------------------------- */

export interface MetaItemData {
  id: string;
  [field: string]: unknown;
}

const clip = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

const stripHtml = (value: unknown) =>
  String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();

const money = (value: number) => `${value.toFixed(2)} ${CURRENCY}`;

export const imageUrl = (key: unknown): string => {
  const text = String(key ?? "").trim();
  if (!text) return "";
  if (/^https?:\/\//i.test(text)) return text;
  if (text.startsWith("//")) return `https:${text}`;
  return `${IMAGE_BASE_URL}/${text.replace(/^\/+/, "")}`;
};

/**
 * Variants (sizes/shades) are separate products linked to each other. The
 * group's id is the smallest Mongo id among them, so every member computes
 * the same value without a lookup.
 */
const variantGroupId = (product: any): string => {
  const ids = [product?._id, ...(Array.isArray(product?.variants) ? product.variants : [])]
    .map((value) => String(value?._id ?? value ?? ""))
    .filter(Boolean);
  if (ids.length < 2) return "";
  return `group-${ids.sort()[0]}`;
};

/** The catalog id a product is sent under (matches Pixel `content_ids`). */
export const metaItemIdOf = (product: any): string => String(product?.id || product?._id || "");

/**
 * One product → its catalog item, or the reason it was left out, so a sync can
 * say what was skipped instead of sending something Meta would reject.
 *
 * Price is the list price, with the discount price as `sale_price`; a product is
 * out of stock when the admin marks it unavailable, and "preorder" when it
 * takes pre-orders. Sizes/shades of one product share an `item_group_id`, so
 * Meta shows them as variants of one item.
 */
export const mapProductToMetaItem = (
  product: any,
): { item?: MetaItemData; skipped?: { id: string; reason: string } } => {
  const id = metaItemIdOf(product);
  const mainImage = imageUrl(product.mainImageUrl);

  if (!product.slug) return { skipped: { id, reason: "No product link (slug)" } };
  if (!mainImage) return { skipped: { id, reason: "No main image" } };

  const regular = Number(product.price);
  const sale = Number(product.discountPrice);
  const base = Number.isFinite(regular) && regular > 0 ? regular : sale;
  if (!Number.isFinite(base) || base <= 0) return { skipped: { id, reason: "No valid price" } };

  const description =
    clip(stripHtml(product.productDescription || product.details), 9999) ||
    clip(product.name, 9999);
  const extraImages = (Array.isArray(product.images) ? product.images : [])
    .map(imageUrl)
    .filter((url: string) => url && url !== mainImage)
    .slice(0, 20);
  const productType = [product.productCategory, product.subCategory].filter(Boolean).join(" > ");

  return {
    item: {
      id,
      title: clip(product.name, 200),
      description,
      availability: product.isPreOrder
        ? "preorder"
        : product.isAvailable === false
          ? "out of stock"
          : "in stock",
      condition: "new",
      price: money(base),
      ...(Number.isFinite(sale) && sale > 0 && sale < base ? { sale_price: money(sale) } : {}),
      link: `${SITE_URL}/product/${encodeURIComponent(product.slug)}`,
      image_link: mainImage,
      ...(extraImages.length ? { additional_image_link: extraImages } : {}),
      brand: clip(product.brand, 100) || FALLBACK_BRAND,
      ...(productType ? { product_type: clip(productType, 750) } : {}),
      ...(variantGroupId(product) ? { item_group_id: variantGroupId(product) } : {}),
      ...(product.size ? { size: clip(product.size, 200) } : {}),
      // Custom labels let a shop/ad group items by category or brand too.
      ...(product.productCategory
        ? { custom_label_0: clip(product.productCategory, 100) }
        : {}),
      ...(product.brand ? { custom_label_1: clip(product.brand, 100) } : {}),
    },
  };
};

/* -------------------------------------------------------------------------- */
/*  Graph API                                                                 */
/* -------------------------------------------------------------------------- */

/** Meta's wording is aimed at developers; the admin has to be told what to check. */
const friendlyMetaMessage = (graph: any, fallback: string): string => {
  const code = Number(graph?.code);
  const subcode = Number(graph?.error_subcode);

  if (code === 100 && subcode === 33 && /unsupported post/i.test(String(graph?.message))) {
    return (
      "Meta refused to update this catalog. Either the ID is not a catalog ID, or the access " +
      "token can see it but is not allowed to change it. In Business Settings → Data sources → " +
      "Catalogs → your catalog → Add people/assets, give the token's system user “Manage catalog” " +
      "access, and make sure the token has the catalog_management permission."
    );
  }
  if (code === 100 && subcode === 33) {
    return (
      "Meta cannot find a catalog with this ID that your access token may use. Check that the ID " +
      "is the catalog ID (Commerce Manager → your catalog → Settings), not a Pixel, ad account or " +
      "business ID — and that the token's system user is assigned to this catalog."
    );
  }
  if (code === 190) {
    return "Meta rejected the access token — it is invalid or has expired. Generate a new one and save it.";
  }
  if (code === 10 || code === 200 || code === 299) {
    return "The access token does not have permission to manage catalogs. Generate a system-user token with the catalog_management permission.";
  }
  if ([4, 17, 32, 613].includes(code)) {
    return "Meta is limiting requests right now. Try again in a few minutes.";
  }
  return fallback;
};

export class MetaApiError extends Error {
  status?: number;
  code?: number;
  /** Safe to try again later: throttling, a Meta outage, a dropped connection. */
  retryable: boolean;

  constructor(error: any) {
    const graph = error?.response?.data?.error;
    super(
      friendlyMetaMessage(
        graph,
        graph?.error_user_msg || graph?.message || error?.message || "Meta request failed",
      ),
    );
    this.name = "MetaApiError";
    this.status = error?.response?.status;
    this.code = graph?.code;
    const throttled = [1, 2, 4, 17, 32, 613].includes(Number(graph?.code));
    this.retryable =
      throttled || !error?.response || (this.status !== undefined && this.status >= 500);
  }
}

const graph = async <T>(request: () => Promise<{ data: T }>): Promise<T> => {
  try {
    return (await request()).data;
  } catch (error: any) {
    throw new MetaApiError(error);
  }
};

export const testMetaConnection = (catalogId: string, accessToken: string) =>
  graph<{ id: string; name?: string; product_count?: number }>(() =>
    axios.get(`${GRAPH_URL}/${encodeURIComponent(catalogId)}`, {
      params: { fields: "id,name,product_count", access_token: accessToken },
      timeout: REQUEST_TIMEOUT_MS,
    }),
  );

/** What the token may do, via Meta's token debugger. Null when Meta will not say. */
export const inspectAccessToken = async (
  accessToken: string,
): Promise<{ isValid: boolean; scopes: string[] } | null> => {
  try {
    const { data } = await axios.get(`${GRAPH_URL}/debug_token`, {
      params: { input_token: accessToken, access_token: accessToken },
      timeout: REQUEST_TIMEOUT_MS,
    });
    const info = data?.data;
    if (!info || typeof info !== "object") return null;
    return {
      isValid: info.is_valid !== false,
      scopes: Array.isArray(info.scopes) ? info.scopes.map(String) : [],
    };
  } catch {
    return null;
  }
};

export type MetaBatchRequest =
  | { method: "UPDATE"; data: MetaItemData }
  | { method: "DELETE"; data: { id: string } };

/** Sends one batch (≤ `META_BATCH_SIZE`); returns Meta's handle for it. */
export const sendMetaBatch = async (
  catalogId: string,
  accessToken: string,
  requests: MetaBatchRequest[],
): Promise<string | null> => {
  if (!requests.length) return null;

  const body = new URLSearchParams();
  body.set("access_token", accessToken);
  body.set("item_type", "PRODUCT_ITEM");
  body.set("requests", JSON.stringify(requests));

  const data = await graph<{ handles?: string[] }>(() =>
    axios.post(`${GRAPH_URL}/${encodeURIComponent(catalogId)}/items_batch`, body, {
      timeout: REQUEST_TIMEOUT_MS,
    }),
  );
  return data?.handles?.[0] ?? null;
};

export interface MetaBatchStatus {
  handle: string;
  status: string;
  errorsTotal: number;
  warningsTotal: number;
  errors: { id?: string; message: string }[];
}

export const checkBatchStatus = async (
  catalogId: string,
  accessToken: string,
  handle: string,
): Promise<MetaBatchStatus> => {
  const data = await graph<any>(() =>
    axios.get(`${GRAPH_URL}/${encodeURIComponent(catalogId)}/check_batch_request_status`, {
      params: { handle, load_ids_of_invalid_requests: true, access_token: accessToken },
      timeout: REQUEST_TIMEOUT_MS,
    }),
  );

  const row = Array.isArray(data?.data) ? data.data[0] : data;
  const errors = (Array.isArray(row?.errors) ? row.errors : []).slice(0, 20).map((item: any) => ({
    id: item?.id ? String(item.id) : undefined,
    message: clip(item?.message ?? item?.error_message ?? "Rejected by Meta", 300),
  }));

  return {
    handle,
    status: String(row?.status ?? "unknown"),
    errorsTotal: Number(row?.errors_total_count ?? errors.length),
    warningsTotal: Number(row?.warnings_total_count ?? 0),
    errors,
  };
};

/* -------------------------------------------------------------------------- */
/*  Syncing                                                                   */
/* -------------------------------------------------------------------------- */

export interface MetaConnection {
  catalogId: string;
  accessToken: string;
  autoSync: boolean;
}

/** The catalog connection from the shop settings; null until id and token are both saved. */
export const getMetaConnection = async (): Promise<MetaConnection | null> => {
  const settings: any = await ShopSettings.findOne()
    .select("+metaCatalogAccessToken metaCatalogId metaCatalogAutoSync")
    .lean();
  const catalogId = String(settings?.metaCatalogId ?? "").trim();
  const accessToken = String(settings?.metaCatalogAccessToken ?? "").trim();
  if (!catalogId || !accessToken) return null;
  return { catalogId, accessToken, autoSync: settings?.metaCatalogAutoSync !== false };
};

const sendAll = async (connection: MetaConnection, requests: MetaBatchRequest[]) => {
  const handles: string[] = [];
  for (let i = 0; i < requests.length; i += META_BATCH_SIZE) {
    const handle = await sendMetaBatch(
      connection.catalogId,
      connection.accessToken,
      requests.slice(i, i + META_BATCH_SIZE),
    );
    if (handle) handles.push(handle);
  }
  return handles;
};

/** Pushes specific products: deleted ones are removed, the rest updated. */
export const syncProductsToMeta = async (connection: MetaConnection, products: any[]) => {
  const requests: MetaBatchRequest[] = [];
  const skipped: { id: string; reason: string }[] = [];

  products.forEach((product) => {
    if (product.isDeleted) {
      requests.push({ method: "DELETE", data: { id: metaItemIdOf(product) } });
      return;
    }
    const mapped = mapProductToMetaItem(product);
    if (mapped.item) requests.push({ method: "UPDATE", data: mapped.item });
    else if (mapped.skipped) skipped.push(mapped.skipped);
  });

  const handles = await sendAll(connection, requests);
  return { sent: requests.length, skipped, handles };
};

export const deleteItemsFromMeta = (connection: MetaConnection, ids: string[]) =>
  sendAll(
    connection,
    ids.filter(Boolean).map((id): MetaBatchRequest => ({ method: "DELETE", data: { id } })),
  );

export type GroupBy = "none" | "brand" | "category";

/** The product field each grouping goes by. */
const GROUP_FIELD: Record<Exclude<GroupBy, "none">, string> = {
  brand: "brand",
  category: "productCategory",
};

/** Sends products matching `filter`, a page at a time, in id order. */
const syncFiltered = async (
  connection: MetaConnection,
  filter: Record<string, unknown>,
) => {
  const PAGE = 200;
  let lastId: any = null;
  let products = 0;
  let items = 0;
  const skipped: { id: string; reason: string }[] = [];
  const handles: string[] = [];

  for (;;) {
    const page: any[] = await Product.find({
      ...filter,
      ...(lastId ? { _id: { $gt: lastId } } : {}),
    })
      .select("-buyingPrice")
      .sort({ _id: 1 })
      .limit(PAGE)
      .lean();
    if (!page.length) break;

    const result = await syncProductsToMeta(connection, page);
    products += page.length;
    items += result.sent;
    skipped.push(...result.skipped);
    handles.push(...result.handles);
    lastId = page[page.length - 1]._id;
  }

  return { products, items, skipped, handles };
};

export interface GroupResult {
  name: string;
  items: number;
}

/**
 * Sends the whole catalogue. With `groupBy`, it goes group by group (one
 * brand or category at a time, the products with none last), so Meta's
 * results come back per group; every product is still sent exactly once.
 */
export const syncAllProductsToMeta = async (
  connection: MetaConnection,
  groupBy: GroupBy = "none",
) => {
  if (groupBy === "none") {
    const result = await syncFiltered(connection, {});
    return { ...result, groups: [] as GroupResult[] };
  }

  const field = GROUP_FIELD[groupBy];
  // Raw stored values (some have stray spaces), so each filter matches
  // exactly what is stored.
  const values: string[] = (await Product.distinct(field))
    .filter((value: unknown) => typeof value === "string" && value.trim() !== "")
    .sort((a: string, b: string) => a.trim().localeCompare(b.trim()));

  let products = 0;
  let items = 0;
  const skipped: { id: string; reason: string }[] = [];
  const handles: string[] = [];
  const groups: GroupResult[] = [];

  const runGroup = async (name: string, filter: Record<string, unknown>) => {
    const result = await syncFiltered(connection, filter);
    if (!result.products) return;
    products += result.products;
    items += result.items;
    skipped.push(...result.skipped);
    handles.push(...result.handles);
    groups.push({ name, items: result.items });
  };

  for (const value of values) await runGroup(value.trim(), { [field]: value });
  // Whatever is left: no (or a blank) brand/category.
  await runGroup(groupBy === "brand" ? "(No brand)" : "(No category)", {
    [field]: { $nin: values },
  });

  return { products, items, skipped, handles, groups };
};

/* -------------------------------------------------------------------------- */
/*  Product sets (groups of the catalog's products)                           */
/* -------------------------------------------------------------------------- */

export type ProductSetKind = "brand" | "category";

const SET_LABEL: Record<ProductSetKind, string> = {
  brand: "Brand",
  category: "Category",
};

/** The product set's name; also how an existing one is recognised. */
export const productSetName = (kind: ProductSetKind, value: string) =>
  clip(`${SET_LABEL[kind]}: ${value}`, 100);

/** Names of the catalog's product sets, so re-running never duplicates them. */
const existingProductSetNames = async (connection: MetaConnection) => {
  const names = new Set<string>();
  let url: string | null = `${GRAPH_URL}/${encodeURIComponent(connection.catalogId)}/product_sets`;
  let params: Record<string, unknown> | undefined = {
    fields: "name",
    limit: 200,
    access_token: connection.accessToken,
  };
  for (let page = 0; url && page < 20; page++) {
    const current: string = url;
    const data: any = await graph<any>(() =>
      axios.get(current, { params, timeout: REQUEST_TIMEOUT_MS }),
    );
    (data?.data ?? []).forEach((set: any) => set?.name && names.add(String(set.name)));
    url = data?.paging?.next ?? null;
    params = undefined; // `next` already carries them
  }
  return names;
};

/** Brand: exact match. Category: Meta's `product_type` reads "Category > Sub". */
const productSetFilter = (kind: ProductSetKind, value: string) =>
  kind === "brand"
    ? { brand: { eq: clip(value, 100) } }
    : { product_type: { i_contains: value } };

/**
 * Makes one Meta product set per brand or per category (of the products in
 * scope), so ads and shops can target a brand or category's products. Sets
 * that already exist are left alone.
 */
export const createProductSets = async (
  connection: MetaConnection,
  kind: ProductSetKind,
) => {
  const field = kind === "brand" ? "brand" : "productCategory";
  const values: string[] = (
    await Product.distinct(field, {
      isDeleted: { $ne: true },
    })
  )
    .map((value: unknown) => String(value ?? "").trim())
    .filter(Boolean)
    .sort((a: string, b: string) => a.localeCompare(b));

  const existing = await existingProductSetNames(connection);
  let created = 0;
  let alreadyThere = 0;
  const failed: { name: string; reason: string }[] = [];

  for (const value of values) {
    const name = productSetName(kind, value);
    if (existing.has(name)) {
      alreadyThere += 1;
      continue;
    }
    try {
      const body = new URLSearchParams();
      body.set("access_token", connection.accessToken);
      body.set("name", name);
      body.set("filter", JSON.stringify(productSetFilter(kind, value)));
      await graph(() =>
        axios.post(
          `${GRAPH_URL}/${encodeURIComponent(connection.catalogId)}/product_sets`,
          body,
          { timeout: REQUEST_TIMEOUT_MS },
        ),
      );
      created += 1;
    } catch (error) {
      // A rejected token or a permission problem fails every set; stop early.
      if (error instanceof MetaApiError && !error.retryable && failed.length >= 3 && !created) {
        failed.push({ name, reason: error.message });
        break;
      }
      failed.push({
        name,
        reason: error instanceof Error ? error.message : "Rejected by Meta",
      });
    }
  }

  return { total: values.length, created, alreadyThere, failed };
};
