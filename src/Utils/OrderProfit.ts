/**
 * Profit on an order, after every discount the customer actually got.
 *
 * A line's own margin is (selling price − buying price) × quantity, but the
 * customer also pays less through order-level discounts that aren't in the
 * line prices: the flat/cart offer (e.g. "10% off everything"), a coupon, an
 * admin discount, a referral discount and redeemed wallet points. Those are
 * taken off here, shared across the order's lines in proportion to each
 * line's value, so per-product, per-category and whole-order figures all add
 * up to the same total. Delivery charge and courier cost are left out.
 */

const num = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** Every discount on the order that isn't already in the line prices. */
export const orderLevelDiscount = (order: any) =>
  num(order?.offerDiscount) +
  num(order?.couponDiscount) +
  num(order?.adminDiscount) +
  num(order?.referralDiscount) +
  num(order?.pointsRedeemed);

const lineValue = (line: any) => num(line?.discountPrice) * num(line?.quantity);

/** This line's share of the order-level discounts. */
export const lineDiscountShare = (order: any, line: any) => {
  const discount = orderLevelDiscount(order);
  if (!discount) return 0;
  const total = (order?.products ?? []).reduce(
    (sum: number, item: any) => sum + lineValue(item),
    0,
  );
  return total > 0 ? (discount * lineValue(line)) / total : 0;
};

/** Profit on one line, after its share of the order-level discounts. */
export const lineProfit = (order: any, line: any) =>
  (num(line?.discountPrice) - num(line?.buyingPrice)) * num(line?.quantity) -
  lineDiscountShare(order, line);

/** Profit on a whole order (sum of its lines). */
export const orderProfit = (order: any) =>
  (order?.products ?? []).reduce(
    (sum: number, line: any) => sum + lineProfit(order, line),
    0,
  );
