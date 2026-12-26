process.env.JWT_SECRET_KEY = "test-secret";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "crypto";
import { decryptSecret, encryptSecret } from "../messenger/secrets";
import { buildCarousel, isValidSignature, splitText } from "../messenger/metaApi";
import type { Card } from "../Utils/catalogueTools";

const card = (i: number, name = `Product ${i}`): Card => ({
  _id: String(i), id: `P${i}`, slug: `p-${i}`, name, price: 1500, discountPrice: 1300,
  mainImageUrl: "/img/p.jpg", brand: "", productCategory: "", isAvailable: true, variants: [],
});

test("a secret survives the round trip and is not stored readable", () => {
  const stored = encryptSecret("EAAB-token");
  assert.equal(decryptSecret(stored), "EAAB-token");
  assert.ok(!stored.includes("EAAB"));
  assert.ok(!Buffer.from(stored, "base64").toString("latin1").includes("EAAB"));
});

test("only Meta's own signature over the exact body passes", () => {
  const body = Buffer.from('{"a":1}');
  const header = `sha256=${createHmac("sha256", "s").update(body).digest("hex")}`;
  assert.equal(isValidSignature(body, header, "s"), true);
  assert.equal(isValidSignature(Buffer.from('{"a":2}'), header, "s"), false);
  assert.equal(isValidSignature(body, header, "other"), false);
  assert.equal(isValidSignature(body, undefined, "s"), false);
  assert.equal(isValidSignature(body, "sha256=zz", "s"), false);
});

test("long text is split at spaces and nothing is lost", () => {
  const text = "a ".repeat(2000).trim();
  const parts = splitText(text);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 1900));
  assert.equal(parts.join(" "), text);
  assert.equal(splitText("x".repeat(4000)).join(""), "x".repeat(4000));
  assert.deepEqual(splitText("  "), []);
});

test("the carousel keeps Meta's limits", () => {
  const { elements } = buildCarousel(
    Array.from({ length: 12 }, (_, i) => card(i, "n".repeat(100))), "https://shop.test/", "https://img.test/",
  ).attachment.payload;
  assert.equal(elements.length, 10);
  assert.equal(elements[0].title.length, 80);
  assert.equal(elements[0].subtitle, "৳1,300");
  assert.equal(elements[0].image_url, "https://img.test/img/p.jpg");
  assert.match(elements[0].buttons[0].url!, /^https:\/\/shop\.test\/.+p-0$/);
  assert.match(elements[0].buttons[1].payload!, /^order:P0 n+$/);
});

test("a card without a full https picture address is sent without a picture", () => {
  const card = { id: "1", slug: "x", name: "X", price: 10, discountPrice: 0, mainImageUrl: "products/x.jpg" } as any;
  const element = (base: string) => buildCarousel([card], "https://shop.test", base).attachment.payload.elements[0] as any;
  assert.equal("image_url" in element(""), false);
  assert.equal(element("https://img.test").image_url, "https://img.test/products/x.jpg");
});
