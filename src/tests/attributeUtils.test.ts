import { test } from "node:test";
import assert from "node:assert/strict";
import {
  attributeClauses,
  attributeSlug,
  describeProduct,
  findByName,
  RESERVED_SLUGS,
  variantLabels,
  presentProduct,
  removeValue,
  optionKey,
  matchingValues,
  AttributeDoc,
} from "../Utils/attributeUtils";
import Attribute from "../Models/AttributeModel";

const value = (_id: string, name: string, sortOrder = 0, previousSlugs: string[] = []) => ({
  _id, name, slug: attributeSlug(name), previousSlugs, sortOrder,
});
const attr = (name: string, sortOrder: number, values: ReturnType<typeof value>[]): AttributeDoc => ({
  _id: `a-${name}`, name, slug: attributeSlug(name), sortOrder,
  showInFilters: true, showInMenu: false, showOnHome: false, values,
});
const attrs = [
  attr("Material", 2, [value("m1", "Silk", 0, ["old-silk"]), value("m2", "Cotton", 1)]),
  attr("Colour", 1, [value("c1", "Red"), value("c2", "Blue")]),
];

test("unknown value matches nothing", () => {
  assert.deepEqual(attributeClauses({ material: "nylon" }, attrs), [{ optionIds: { $in: [] } }]);
});
test("unrelated keys are ignored", () => {
  assert.deepEqual(attributeClauses({ utm_source: "x", page: "2" }, attrs), []);
});
test("two attributes give two clauses, lists and old slugs match", () => {
  assert.deepEqual(attributeClauses({ material: "old-silk,cotton", colour: ["red"] }, attrs), [
    { optionIds: { $in: ["c1"] } },
    { optionIds: { $in: ["m1", "m2"] } },
  ]);
});
test("findByName ignores case and spacing", () => {
  assert.equal(findByName(attrs[0].values, "  sILk ")?._id, "m1");
});
test("reserved slugs cover listing parameters", () => {
  for (const key of ["page", "size", "brand", "q", "isAvailable".toLowerCase()]) {
    assert.ok(RESERVED_SLUGS.has(key), key);
  }
});
test("describeProduct orders by attribute", () => {
  assert.deepEqual(describeProduct(["m2", "c1", "gone"], attrs).map((a) => [a.slug, a.values.map((v) => v.name)]),
    [["colour", ["Red"]], ["material", ["Cotton"]]]);
});
test("labels show only differing attributes", () => {
  const labels = variantLabels([
    { _id: "1", name: "A", optionIds: ["m1", "c1"] },
    { _id: "2", name: "B", optionIds: ["m1", "c2"] },
  ], attrs);
  assert.deepEqual([labels.get("1"), labels.get("2")], ["Red", "Blue"]);
});
test("identical members fall back to their names", () => {
  const labels = variantLabels([
    { _id: "1", name: "A", optionIds: ["c1"] },
    { _id: "2", name: "B", optionIds: ["c1"] },
  ], attrs);
  assert.deepEqual([labels.get("1"), labels.get("2")], ["A", "B"]);
});
test("a single product has an empty label", () => {
  assert.equal(variantLabels([{ _id: "1", name: "A", optionIds: ["c1"] }], attrs).get("1"), "");
});

test("presentProduct adds attributes and labels to the product and its variants", () => {
  const shown = presentProduct({
    _id: "1", name: "A", optionIds: ["m1", "c1"],
    variants: [{ _id: "2", name: "B", optionIds: ["m1", "c2"] }],
  }, attrs);
  assert.equal(shown.variantLabel, "Red");
  assert.equal(shown.variants[0].variantLabel, "Blue");
  assert.deepEqual(shown.attributes.map((a) => a.slug), ["colour", "material"]);
});

test("each variant carries its own attributes, so a picker can show them", () => {
  const shown = presentProduct({
    _id: "1", name: "A", optionIds: ["c1"],
    variants: [{ _id: "2", name: "B", optionIds: ["c2"] }],
  }, attrs);
  assert.equal((shown.variants[0] as any).attributes?.[0].values[0].name, "Blue");
});

test("search words match value names, and attributes that name them", () => {
  assert.deepEqual(matchingValues("sil", attrs).map((m) => [m.attribute.slug, m.value._id]), [["material", "m1"]]);
});

test("a value can be removed from a stored attribute", () => {
  const stored: any = new Attribute({ name: "M", slug: "m", values: [{ name: "Silk", slug: "silk" }, { name: "Cotton", slug: "cotton" }] });
  removeValue(stored, String(stored.values[0]._id));
  assert.deepEqual(stored.values.map((v: any) => v.name), ["Cotton"]);
});

test("a renamed attribute still filters by its old address", () => {
  const renamed = [{ ...attrs[0], slug: "fibre", previousSlugs: ["material"] }];
  assert.deepEqual(attributeClauses({ material: "silk" }, renamed), [{ optionIds: { $in: ["m1"] } }]);
});

test("names the storefront already reads are reserved", () => {
  for (const name of ["Category", "Search Query", "Tag"]) {
    assert.ok(RESERVED_SLUGS.has(attributeSlug(name)), name);
  }
});

test("two variants are the same only when every value matches", () => {
  assert.equal(optionKey(["m1", "c1"]), optionKey(["c1", "m1"]));
  assert.notEqual(optionKey(["m1", "c2"]), optionKey(["m2", "c2"]));
});
