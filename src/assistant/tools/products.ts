import { AdminApiError } from "../adminApiClient";
import { brandFields, categoryFields, optionFields,
  type AttributeArg, readProduct } from "./lookups";
import {
  confirmation,
  imageKeysSchema,
  MAX_MONEY,
  nameSchema,
  needSlug,
  objectSchema,
  savedRecord,
  slugSchema,
  writeTool,
} from "./writeCommon";
import { PRODUCT_ID_PATTERN } from "./read";

/**
 * Creating a product and editing its text, pictures and attributes. Price,
 * stock, visibility and category changes are in bulk.ts (update_products).
 * Nothing is made up: a missing value is a schema error, so the agent asks.
 */

const description = { type: "string", minLength: 1, maxLength: 5000, pattern: "\\S" };
const optionNames = {
  type: "array",
  minItems: 1,
  maxItems: 12,
  uniqueItems: true,
  items: { type: "string", minLength: 1, maxLength: 60, pattern: "\\S" },
};
const attributeArgs = {
  type: "array",
  maxItems: 20,
  items: {
    ...objectSchema({ attribute: { type: "string", minLength: 1, maxLength: 60 }, values: optionNames }),
    required: ["attribute", "values"],
  },
};
const optionName = { type: "string", minLength: 1, maxLength: 60, pattern: "\\S" };

/** First picture is the main one, the rest the gallery. */
const imageFields = (keys: string[]) => ({
  mainImageUrl: keys[0],
  images: keys.slice(1),
});

/** The storefront renders the description as HTML; the agent writes plain text. */
const toHtml = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => `<p>${part.replace(/\n/g, "<br>")}</p>`)
    .join("");

type CreateArgs = {
  name: string;
  price: number;
  buyingPrice: number;
  discountPrice?: number;
  categoryId: number;
  brand: string;
  imageKeys: string[];
  description: string;
  slug?: string;
  stock?: number;
  isActive?: boolean;
  attributes?: AttributeArg[];
  sku?: string;
};

type UpdateArgs = {
  productId: string;
  name?: string;
  description?: string;
  imageKeys?: string[];
  brand?: string;
  attributes?: AttributeArg[];
  sku?: string;
};

export const productTools = [
  writeTool<CreateArgs>({
    name: "create_product",
    description:
      "Create a new product. Ask the user for the name, price, cost price (buyingPrice), brand and category, and for at least one uploaded photo (imageKeys); never invent those. You may write the description yourself from what they told you. categoryId is the number from list_categories; brand and attributes are names from list_catalog_options. The product starts hidden with 0 stock unless isActive and stock are given.",
    permissions: ["products.create"],
    schema: {
      ...objectSchema({
        name: nameSchema,
        price: { type: "number", exclusiveMinimum: 0, maximum: MAX_MONEY },
        buyingPrice: { type: "number", minimum: 0, maximum: MAX_MONEY },
        discountPrice: { type: "number", exclusiveMinimum: 0, maximum: MAX_MONEY },
        categoryId: { type: "integer", minimum: 0 },
        brand: optionName,
        imageKeys: imageKeysSchema,
        description,
        slug: slugSchema,
        stock: { type: "integer", minimum: 0, maximum: 1_000_000 },
        isActive: { type: "boolean" },
        attributes: attributeArgs,
        sku: optionName,
      }),
      required: ["name", "price", "buyingPrice", "categoryId", "brand", "imageKeys", "description"],
    },
    check(args) {
      if (args.buyingPrice > args.price) {
        throw new AdminApiError(400, "The buying price cannot be higher than the price");
      }
      if (args.discountPrice !== undefined && args.discountPrice > args.price) {
        throw new AdminApiError(400, "The discount price cannot be above the price.");
      }
      if (args.slug === undefined) needSlug(args.name);
    },
    // A brand or category that does not exist is caught before the card.
    async preview(args, ctx) {
      const [category] = await Promise.all([
        categoryFields(ctx, args.categoryId),
        brandFields(ctx, args.brand),
        optionFields(ctx, args.attributes),
      ]);
      return { items: [{ title: args.name, detail: `ক্যাটাগরি: ${category.productCategory}` }] };
    },
    async call(args, ctx) {
      const [category, brand, options] = await Promise.all([
        categoryFields(ctx, args.categoryId),
        brandFields(ctx, args.brand),
        optionFields(ctx, args.attributes),
      ]);
      const body = await ctx.api.post("/products/add-new", {
        name: args.name.trim(),
        slug: args.slug ?? needSlug(args.name),
        price: args.price,
        buyingPrice: args.buyingPrice,
        // The route requires a sale price; "no discount" is the plain price.
        discountPrice: args.discountPrice ?? args.price,
        ...imageFields(args.imageKeys),
        ...brand,
        ...category,
        ...options,
        productDescription: toHtml(args.description),
        details: args.description.trim().split(/\n/)[0].slice(0, 300),
        availableQuantity: args.stock ?? 0,
        isAvailable: args.isActive ?? false,
        isFeatured: false,
        isTopSelling: false,
        isCombo: false,
        isOnSale: args.discountPrice !== undefined && args.discountPrice < args.price,
        ...(args.sku !== undefined ? { sku: args.sku } : {}),
      });
      const saved = savedRecord(body, "product");
      return confirmation({
        id: saved.id,
        name: saved.name ?? args.name,
        adminPath: `/products/edit/${saved.id}`,
      });
    },
  }),

  writeTool<UpdateArgs>({
    name: "update_product",
    description:
      "Change one product's name, description, photos, brand, attributes or SKU. For price, discount, stock, category or show/hide use update_products. imageKeys REPLACES all photos; the first becomes the main one. each attribute you pass replaces that attribute's values and leaves the others. productId is the code from list_products (like BB-P0012).",
    permissions: ["products.update"],
    schema: {
      ...objectSchema({
        productId: { type: "string", pattern: PRODUCT_ID_PATTERN },
        name: nameSchema,
        description,
        imageKeys: imageKeysSchema,
        brand: optionName,
        attributes: attributeArgs,
        sku: optionName,
      }),
      required: ["productId"],
      minProperties: 2,
    },
    async preview(args, ctx) {
      const product = await readProduct(ctx, args.productId);
      if (!product) throw new AdminApiError(404, "Product not found. Look it up with list_products.");
      await Promise.all([
        args.brand !== undefined ? brandFields(ctx, args.brand) : undefined,
        optionFields(ctx, args.attributes),
      ]);
      return { items: [{ title: String(product.name).slice(0, 80), detail: args.productId }] };
    },
    async call(args, ctx) {
      const current = args.attributes ? await readProduct(ctx, args.productId) : null;
      const [brand, options] = await Promise.all([
        args.brand !== undefined ? brandFields(ctx, args.brand) : {},
        optionFields(ctx, args.attributes, (current?.optionIds as string[]) ?? []),
      ]);
      await ctx.api.patch(`/products/update/${args.productId}`, {
        ...(args.name !== undefined ? { name: args.name.trim() } : {}),
        ...(args.description !== undefined ? { productDescription: toHtml(args.description) } : {}),
        ...(args.imageKeys !== undefined ? imageFields(args.imageKeys) : {}),
        ...brand,
        ...options,
        ...(args.sku !== undefined ? { sku: args.sku } : {}),
      });
      return confirmation({
        id: args.productId,
        name: args.name,
        adminPath: `/products/edit/${args.productId}`,
      });
    },
  }),
];
