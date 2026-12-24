import { RequestHandler, Response } from "express";
import Attribute from "../Models/AttributeModel";
import Product from "../Models/ProductsModel";
import { clearAttributeCache } from "../Utils/attributeStore";
import { attributeSlug, findByName, removeValue, RESERVED_SLUGS } from "../Utils/attributeUtils";
import { AddNewHistory } from "../Utils/HistoryUtils";

const ATTRIBUTE_FIELDS = ["sortOrder", "showInFilters", "showInMenu", "showOnHome"] as const;
const VALUE_FIELDS = [
  "imageUrl", "brief", "description", "metaTitle", "metaDescription", "keywords", "sortOrder",
] as const;

class Refused extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const pick = (body: any, fields: readonly string[]) =>
  Object.fromEntries(fields.filter((f) => body?.[f] !== undefined).map((f) => [f, body[f]]));

const cleanName = (name: unknown) => String(name ?? "").trim().replace(/\s+/g, " ");

/** A slug for `name`, refusing one that is empty, reserved or already taken. */
const freeSlug = (
  name: string,
  others: { name: string; slug: string }[],
  reserved: ReadonlySet<string> = new Set(),
) => {
  const slug = attributeSlug(name);
  if (!slug) throw new Refused("The name needs at least one English letter or number");
  if (reserved.has(slug)) throw new Refused(`"${name}" is a reserved name, use another`);
  if (findByName(others, name) || others.some((o) => o.slug === slug)) {
    throw new Refused(`"${name}" already exists`);
  }
  return slug;
};

const load = async (id: string) => {
  const attribute: any = await Attribute.findById(id);
  if (!attribute) throw new Refused("Attribute not found", 404);
  return attribute;
};

const loadValue = (attribute: any, valueId: string) => {
  const value = attribute.values.id(valueId);
  if (!value) throw new Refused("Value not found", 404);
  return value;
};

/** Saves, drops the cache, records who did it, and answers. */
const finish = async (req: any, res: Response, title: string, what: string, result: unknown, status = 200) => {
  clearAttributeCache();
  await AddNewHistory({
    userId: req.body.tokenPayload?._id,
    title,
    descriptions: `${title}: <strong>${what}</strong>`,
  });
  return res.status(status).json({ success: true, message: title, result });
};

const handle =
  (run: (req: any, res: Response) => Promise<unknown>): RequestHandler =>
  async (req, res) => {
    try {
      await run(req, res);
    } catch (error: any) {
      const status = error instanceof Refused ? error.status : 500;
      res.status(status).json({ success: false, message: error.message });
    }
  };

/** How many products block the delete: none once the admin forces it. */
const blocking = async (req: any, valueIds: unknown[]) =>
  req.query.force === "true"
    ? 0
    : Product.countDocuments({ optionIds: { $in: valueIds } } as any);

/** Run after the values are gone, so a failed delete never strips products. */
const releaseValues = (valueIds: unknown[]) =>
  Product.updateMany(
    { optionIds: { $in: valueIds } } as any,
    { $pull: { optionIds: { $in: valueIds } } } as any,
  );

/** An address now in use stops redirecting to whoever had it before. */
const claimSlug = (slug: string) =>
  Attribute.updateMany({ previousSlugs: slug }, { $pull: { previousSlugs: slug } });

const refuseInUse = (res: Response, inUse: number) =>
  res.status(409).json({
    success: false,
    message: `Used on ${inUse} product(s)`,
    inUse,
  });

export const getAttributesForAdmin = handle(async (_req, res) => {
  const results = await Attribute.find().sort({ sortOrder: 1, name: 1 });
  res.json({ success: true, results });
});

export const addAttribute = handle(async (req, res) => {
  const name = cleanName(req.body.name);
  const slug = freeSlug(name, await Attribute.find(), RESERVED_SLUGS);
  await claimSlug(slug);
  const attribute = await Attribute.create({ ...pick(req.body, ATTRIBUTE_FIELDS), name, slug });
  return finish(req, res, "Added attribute", name, attribute, 201);
});

export const updateAttribute = handle(async (req, res) => {
  const attribute = await load(req.params.id);
  attribute.set(pick(req.body, ATTRIBUTE_FIELDS));
  if (req.body.name !== undefined) {
    const name = cleanName(req.body.name);
    const others = await Attribute.find({ _id: { $ne: attribute._id } });
    const slug = freeSlug(name, others, RESERVED_SLUGS);
    if (slug !== attribute.slug) {
      attribute.previousSlugs = [...new Set([...attribute.previousSlugs, attribute.slug])].filter(
        (old) => old !== slug,
      );
      attribute.slug = slug;
      await claimSlug(slug);
    }
    attribute.name = name;
  }
  await attribute.save();
  return finish(req, res, "Updated attribute", attribute.name, attribute);
});

export const deleteAttribute = handle(async (req, res) => {
  const attribute = await load(req.params.id);
  const valueIds = attribute.values.map((v: any) => v._id);
  const inUse = await blocking(req, valueIds);
  if (inUse) return refuseInUse(res, inUse);
  await attribute.deleteOne();
  await releaseValues(valueIds);
  return finish(req, res, "Deleted attribute", attribute.name, null);
});

export const addValue = handle(async (req, res) => {
  const attribute = await load(req.params.id);
  const name = cleanName(req.body.name);
  const slug = freeSlug(name, attribute.values);
  attribute.values.push({ ...pick(req.body, VALUE_FIELDS), name, slug });
  await attribute.save();
  return finish(req, res, "Added attribute value", name, attribute, 201);
});

export const updateValue = handle(async (req, res) => {
  const attribute = await load(req.params.id);
  const value = loadValue(attribute, req.params.valueId);
  value.set(pick(req.body, VALUE_FIELDS));
  if (req.body.name !== undefined) {
    const name = cleanName(req.body.name);
    const others = attribute.values.filter((v: any) => String(v._id) !== String(value._id));
    const slug = freeSlug(name, others);
    if (slug !== value.slug) {
      value.previousSlugs = [...new Set([...value.previousSlugs, value.slug])].filter((s) => s !== slug);
      value.slug = slug;
    }
    value.name = name;
  }
  await attribute.save();
  return finish(req, res, "Updated attribute value", value.name, attribute);
});

export const deleteValue = handle(async (req, res) => {
  const attribute = await load(req.params.id);
  const value = loadValue(attribute, req.params.valueId);
  const name = value.name;
  const valueId = value._id;
  const inUse = await blocking(req, [valueId]);
  if (inUse) return refuseInUse(res, inUse);
  removeValue(attribute, valueId);
  await attribute.save();
  await releaseValues([valueId]);
  return finish(req, res, "Deleted attribute value", name, attribute);
});

/** Create-on-the-spot from the product editor: reuses whatever already exists. */
export const quickCreate = handle(async (req, res) => {
  const attributeName = cleanName(req.body.attributeName);
  const valueName = cleanName(req.body.valueName);
  const all: any[] = await Attribute.find();
  let attribute: any =
    findByName(all, attributeName) ?? all.find((a) => a.slug === attributeSlug(attributeName));
  let created = false;
  if (!attribute) {
    const slug = freeSlug(attributeName, all, RESERVED_SLUGS);
    await claimSlug(slug);
    attribute = new Attribute({ name: attributeName, slug });
    created = true;
  }
  let value: any;
  if (valueName) {
    value =
      findByName(attribute.values as any[], valueName) ??
      attribute.values.find((v: any) => v.slug === attributeSlug(valueName));
    if (!value) {
      attribute.values.push({ name: valueName, slug: freeSlug(valueName, attribute.values) });
      value = attribute.values[attribute.values.length - 1];
      created = true;
    }
  }
  const result = { attribute, valueId: value ? String(value._id) : undefined };
  if (!created) return res.json({ success: true, message: "Already exists", result });
  await attribute.save();
  return finish(req, res, "Added attribute", valueName || attributeName, result, 201);
});
