import Product from "../Models/ProductsModel";
import { getAttributes } from "./attributeStore";
import { presentProduct, variantLabels } from "./attributeUtils";

export const present = async (product: any) =>
  presentProduct(
    typeof product?.toObject === "function" ? product.toObject() : product,
    await getAttributes(),
  );

/**
 * Variant label per product id, for cart, checkout and order lines. Takes
 * products carrying `_id`, `name`, `optionIds` and `variants` (ids).
 */
export const labelsFor = async (products: any[]): Promise<Map<string, string>> => {
  const attributes = await getAttributes();
  const found = products.filter(Boolean);
  const siblingIds = found.flatMap((p) => p.variants ?? []);
  const siblings: any[] = siblingIds.length
    ? await Product.find({ _id: { $in: siblingIds } }).select("name optionIds").lean()
    : [];
  const byId = new Map(siblings.map((s) => [String(s._id), s]));
  return new Map(
    found.map((p) => {
      const group = [p, ...(p.variants ?? []).map((id: any) => byId.get(String(id?._id ?? id))).filter(Boolean)];
      return [String(p._id), variantLabels(group, attributes).get(String(p._id)) ?? ""];
    }),
  );
};

/** Writes `variantLabel` onto lean, populated products (with `optionIds` and `variants`). */
export const attachLabels = async (products: any[]) => {
  const labels = await labelsFor(products);
  products.forEach((p) => {
    if (p) p.variantLabel = labels.get(String(p._id)) ?? "";
  });
};
