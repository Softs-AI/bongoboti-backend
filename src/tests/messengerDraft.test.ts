import { test } from "node:test";
import assert from "node:assert/strict";
import { chargeText, checkDraft, describeOrder, mergeNotes, quoteItems } from "../messenger/orderDraft";
import { readPlace } from "../messenger/place";

const products = new Map([
  ["A", { _id: "oa", name: "Red one", price: 1500, discountPrice: 1300, isAvailable: true }],
  ["B", { _id: "ob", name: "Gone one", price: 900, discountPrice: 0, isAvailable: false }],
]);
const good = { name: "Rina", phone: "০১৭১২৩৪৫৬৭৮", address: "House 1, Dhaka", items: [{ product_id: "A", quantity: 2 }] };
const problem = (patch: object) => {
  const result = checkDraft({ ...good, ...patch }, products);
  assert.equal(result.ok, false);
  return result.ok ? "" : result.problem;
};

test("Bangla digits are accepted and the total comes from our prices", () => {
  const result = checkDraft(good, products);
  assert.ok(result.ok);
  assert.equal(result.draft.phoneNumber, "01712345678");
  assert.equal(result.subtotal, 2600);
  assert.deepEqual(result.draft.products, [{ productDetails: "oa", quantity: 2 }]);
});

test("missing or wrong details are refused", () => {
  assert.match(problem({ phone: "0171234" }), /mobile/i);
  assert.match(problem({ name: " " }), /name/i);
  assert.match(problem({ items: [] }), /product/i);
  assert.match(problem({ items: [{ product_id: "Z", quantity: 1 }] }), /Z/);
  assert.match(problem({ items: [{ product_id: "B", quantity: 1 }] }), /Gone one/);
  for (const quantity of [0, 21, 1.5, "2"]) assert.match(problem({ items: [{ product_id: "A", quantity }] }), /quantity/i);
  assert.equal(checkDraft(null, products).ok, false);
});

test("an order without an address is kept, so the customer is not lost", () => {
  const result = checkDraft({ ...good, address: undefined }, products);
  assert.ok(result.ok);
  assert.equal(result.draft.deliveryAddress, "");
});

test("the total includes delivery once the place is known", () => {
  const items = [{ product_id: "A", quantity: 2 }];
  assert.match(quoteItems(items, products, true).content, /total 2680 BDT/);
  assert.match(quoteItems(items, products, false).content, /total 2750 BDT/);
});

test("the same product twice becomes one line", () => {
  const items = [{ product_id: "A", quantity: 1 }, { product_id: "A", quantity: 2 }];
  const result = checkDraft({ ...good, items }, products);
  assert.ok(result.ok);
  assert.deepEqual(result.draft.products, [{ productDetails: "oa", quantity: 3 }]);
});

test("a quote has our total and the delivery charge that orders use", () => {
  const quote = quoteItems([{ product_id: "A", quantity: 2 }], products);
  assert.match(quote.content, /2600 BDT/);
  assert.match(quote.content, /80 BDT/);
  assert.match(quote.content, /150 BDT/);
  assert.equal(quoteItems([{ product_id: "B", quantity: 1 }], products).isError, true);
});

test("the AI's note is replaced and staff notes stay", () => {
  const staff = { name: "Admin", message: "called", time: new Date(1) };
  const old = { name: "Messenger AI", message: "old", time: new Date(0) };
  assert.deepEqual(mergeNotes([old, staff], "new", new Date(2)), [staff, { name: "Messenger AI", message: "new", time: new Date(2) }]);
});

test("an address counts as Dhaka only on a clear answer", () => {
  assert.equal(readPlace(" Inside.\n"), true);
  assert.equal(readPlace("outside"), false);
  for (const answer of ["unclear", "", undefined, "not inside", "inside or outside"]) assert.equal(readPlace(answer), null);
});

test("the customer is told the charge for their address and the total", () => {
  const far = chargeText("Nakla, Sherpur", 2600, false);
  assert.match(far.latin, /Nakla, Sherpur.*baire.*150 taka.*2750 taka/);
  assert.match(far.text, /বাইরে.*১৫০ টাকা.*২,৭৫০ টাকা/);
  assert.match(chargeText("Mirpur", 2600, true).latin, /bhitore.*80 taka.*2680 taka/);
});

test("a placed order is described with its number, products, total and status", () => {
  const order = { orderId: "BB-000123", orderStatus: "Pending", products: [{ quantity: 2, name: "Red one" }], totalAmount: 2680, deliveryAddress: "House 1, Dhaka" };
  assert.equal(describeOrder(order), "Order number BB-000123, status Pending: 2 x Red one. Total 2680 BDT, to House 1, Dhaka.");
});
