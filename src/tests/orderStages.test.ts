import { test } from "node:test";
import assert from "node:assert/strict";
import { isNews, STAGES, stageOf, talkTime, templateFor, wordsFor } from "../messenger/orderStages";

const at = (orderStatus: string, ...history: string[]) => stageOf({ orderStatus, trackingHistory: history.map((message) => ({ message })) });

test("the shop's status gives the stage, and an unknown one says nothing", () => {
  assert.deepEqual(["Pending", "Confirmed", "Tracking Id Added", "Parcel Sent", "Delivered", "Cancelled"].map((s) => at(s)), ["placed", "confirmed", "booked", "sent", "delivered", "cancelled"]);
  assert.deepEqual([at("Submitted To POS"), at("")], [undefined, undefined]);
});

test("the courier tells where the parcel is", () => {
  const said = (message: string) => at("Parcel Sent", "Parcel booked on Carrybee", message);
  assert.deepEqual(
    ["Picked", "At the sorting hub", "On the way to central warehouse", "At central warehouse", "In transit", "Received at last mile hub", "Assigned for delivery", "Delivery on hold", "Delivered — collected ৳500", "Delivery failed — customer not delivered", "Returned", "Partial delivery", "Pickup requested"].map((m) => said(`Carrybee: ${m}`)),
    ["sent", "hub", "transit", "hub", "transit", "near", "out", "held", "delivered", "failed", "returned", "sent", "sent"],
  );
  assert.deepEqual(["Parcel is out for delivery", "Parcel will be delivered soon", "Parcel is delivered to the customer"].map((m) => said(`RedX: ${m}`)), ["out", "sent", "delivered"]);
  // Staff settle the order; an older courier line does not count then.
  assert.equal(at("Cancelled", "Carrybee: In transit"), "cancelled");
});

test("a stage is told once, and only forward", () => {
  assert.deepEqual([isNews("hub", ["sent"]), isNews("hub", ["sent", "transit"]), isNews("sent", ["sent"]), isNews("returned", ["delivered"]), isNews("out", ["held", "near"])], [true, false, false, true, true]);
});

test("the message names the order, and the parcel when it is booked", () => {
  const order = { orderId: "BB-000007", bookedCourier: "Carrybee", courierTracking: "C1", courierTrackingUrl: "https://x.test/C1" };
  assert.match(wordsFor("booked", order).latin, /BB-000007[^]*Carrybee, C1\nhttps:\/\/x\.test\/C1$/);
  assert.doesNotMatch(wordsFor("out", order).text, /C1/);
  for (const stage of STAGES) assert.equal(templateFor(stage).text.split("{{1}}").length, 2);
});

test("how long the call lasted", () => {
  const ago = (s: number) => talkTime(new Date(1_000_000 - s * 1000), 1_000_000).latin;
  assert.deepEqual([ago(40), ago(125), ago(2), talkTime(undefined).latin], [" Call e pray 40 second kotha hoyeche.", " Call e pray 2 minute kotha hoyeche.", "", ""]);
});
