import { RequestHandler } from "express";
import Product from "../Models/ProductsModel";
import { getAttributes } from "../Utils/attributeStore";

/** Available products per attribute value. */
const countByValue = async () => {
  const rows: { _id: unknown; count: number }[] = await Product.aggregate([
    { $match: { isAvailable: true } },
    { $unwind: "$optionIds" },
    { $group: { _id: "$optionIds", count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.count]));
};

export const getPublicAttributes: RequestHandler = async (_req, res) => {
  try {
    const [attributes, counts] = await Promise.all([getAttributes(), countByValue()]);
    res.json({
      success: true,
      results: attributes.map((a) => ({
        ...a,
        values: [...a.values]
          .sort((x, y) => x.sortOrder - y.sortOrder || x.name.localeCompare(y.name))
          .map((v) => ({ ...v, count: counts.get(v._id) ?? 0 })),
      })),
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/** One value's page. An old slug answers with the current one, so the page redirects. */
export const getPublicAttributeValue: RequestHandler = async (req, res) => {
  try {
    const attributes = await getAttributes();
    const slug = String(req.params.value).toLowerCase();
    const wanted = String(req.params.attribute).toLowerCase();
    const attribute =
      attributes.find((a) => a.slug === wanted) ??
      attributes.find((a) => a.previousSlugs?.includes(wanted));
    const value =
      attribute?.values.find((v) => v.slug === slug) ??
      attribute?.values.find((v) => v.previousSlugs?.includes(slug));
    if (!attribute || !value) {
      return res.status(404).json({ success: false, message: "Not found" });
    }
    const { values, ...rest } = attribute;
    res.json({ success: true, result: { attribute: rest, value } });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};
