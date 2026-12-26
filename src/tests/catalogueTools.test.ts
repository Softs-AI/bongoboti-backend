import { test } from "node:test";
import assert from "node:assert/strict";
import { Card, pickShown, searchProducts } from "../Utils/catalogueTools";

const card = (id: string): Card => ({
  _id: `oid-${id}`, id, slug: id.toLowerCase(), name: `Product ${id}`, price: 1500, discountPrice: 1300,
  mainImageUrl: "p.jpg", brand: "", productCategory: "", isAvailable: true, variants: [],
});

test("pickShown shows each known product once and names the unknown ones", () => {
  const outcome = pickShown(["A", "A", "X"], new Map([["A", card("A")]]));
  assert.equal(outcome.shown?.length, 1);
  assert.match(outcome.content, /X/);
});

test("pickShown refuses an empty choice", () => {
  assert.equal(pickShown([], new Map()).isError, true);
});

test("searchProducts refuses an empty query without asking the database", async () => {
  assert.equal((await searchProducts("", new Map())).isError, true);
});
