import { test } from "node:test";
import assert from "node:assert/strict";
import { wordsFor } from "../messenger/orderStages";
import { draftReceipt, moneyForAi, receiptOfDraft, receiptOfOrder, partsOf, stageMessage } from "../messenger/receipt";

const order = {
  orderId: "BB-890008", orderStatus: "Confirmed", name: "Rina", phoneNumber: "01700000000", deliveryAddress: "House 1, Dhaka",
  products: [{ name: "Red Katan", variantLabel: "Maroon", quantity: 2, price: 1500, discountPrice: 1300 }],
  discount: 400, adminDiscount: 100, deliveryCharge: 80, totalAmount: 2580, paidAmount: 500,
};
const say = (stage: Parameters<typeof wordsFor>[0], o: any = order, told: string[] = []) => stageMessage(stage, o, told, wordsFor(stage, o));

test("a confirmed order shows every sum, the customer's details and the change of status", () => {
  const { text, latin } = say("confirmed");
  for (const part of ["BB-890008", "Pending → Confirmed", "Red Katan (Maroon)", "৳1,500 × 2 = ৳3,000", "Discount: -৳400", "Special discount: -৳100", "Delivery charge: ৳80", "Shorbomot: ৳2,580", "Paid: ৳500", "Baki: ৳2,080", "Rina", "01700000000", "House 1, Dhaka"]) assert.ok(latin.includes(part), part);
  assert.match(text, /পেন্ডিং → কনফার্ম[^]*স্পেশাল ছাড়: -৳100[^]*কনফার্ম হয়েছে। এখন প্যাকেট করার প্রস্তুতি চলছে।\n\n.*সব ঠিক আছে তো\?/);
  assert.doesNotMatch(latin, /[\u0980-\u09e5]/);
});

test("discounts that were not given are left out, and free delivery says so", () => {
  const { latin } = say("placed", { ...order, adminDiscount: 0, deliveryCharge: 0, totalAmount: 2600 });
  assert.doesNotMatch(latin, /Special|Coupon|Points/);
  assert.match(latin, /Delivery charge: Free/);
});

test("sums that do not make the total are not shown", () => {
  const { latin } = say("confirmed", { ...order, totalAmount: 2000 });
  assert.doesNotMatch(latin, /Discount|3,000/);
  assert.match(latin, /Red Katan \(Maroon\) × 2[^]*Shorbomot: ৳2,000/);
  assert.equal(moneyForAi({ ...order, totalAmount: 2000 }), "");
});

test("later updates are short and never speak of money still due", () => {
  const { latin } = say("delivered", order, ["confirmed", "out"]);
  assert.match(latin, /Delivery-r jonno ber hoyeche → Delivery hoyeche/);
  assert.doesNotMatch(latin, /Baki|Paid|House 1|shob thik ache/);
});

test("a payment without an amount shows no amount due", () => {
  assert.doesNotMatch(say("paid", { ...order, paidAmount: 0 }).latin, /Baki/);
});

test("a draft counts like the checkout, and has no order number yet", () => {
  const draft = { name: "Rina", phoneNumber: "01700000000", deliveryAddress: "Sherpur" };
  const receipt = receiptOfDraft(draft, [{ product: { name: "Red", price: 1500, discountPrice: 1300 }, quantity: 2 }, { product: { name: "Blue", price: 900, discountPrice: 0 }, quantity: 1 }], 3650);
  assert.deepEqual([receipt.discount, receipt.delivery, partsOf(receipt)?.length], [400, 150, 3]);
  assert.match(draftReceipt(receipt).latin, /confirm kora baki[^]*Discount: -৳400[^]*Delivery charge: ৳150[^]*Shorbomot: ৳3,650/);
});

test("the AI gets the sums too, without an amount due once delivered", () => {
  assert.equal(moneyForAi(order), "Products before discount 3000, Discount -400, Special discount -100, Delivery charge 80, total 2580, paid 500, due 2080 BDT. All discounts together 500 BDT. No coupon, no offer, no referral discount.");
  assert.doesNotMatch(moneyForAi({ ...order, orderStatus: "Delivered" }), /due/);
  assert.equal(receiptOfOrder({}).total, 0);
});
