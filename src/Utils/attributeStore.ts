import Attribute from "../Models/AttributeModel";
import { AttributeDoc } from "./attributeUtils";

const CACHE_MS = 30 * 1000;
let cache: { at: number; value: AttributeDoc[] } | null = null;

export const clearAttributeCache = () => {
  cache = null;
};

/** All attributes as plain objects with string ids. */
export const getAttributes = async (): Promise<AttributeDoc[]> => {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const rows: any[] = await Attribute.find().sort({ sortOrder: 1, name: 1 }).lean();
  const value: AttributeDoc[] = JSON.parse(JSON.stringify(rows));
  cache = { at: Date.now(), value };
  return value;
};
