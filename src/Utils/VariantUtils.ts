import mongoose from "mongoose";
import Product from "../Models/ProductsModel";

/**
 * Keeps product variants bidirectional and grouped.
 *
 * Variants describe a group of interchangeable products (e.g. same product in
 * different sizes/shades). If product A lists B and C as variants, then B and C
 * must also list each other — and A — as their variants. This helper takes the
 * variant list an admin set on one product and propagates it across the whole
 * group so every member references all the others.
 *
 * It also handles removals: any product that was previously in the group but is
 * no longer part of it gets fully detached from the group.
 *
 * @param productObjectId   _id of the product being updated (the group anchor).
 * @param newVariantIds     variant _id list the admin just set on that product.
 * @param previousVariantIds variant _id list the product had before the update.
 */
export const syncProductVariants = async (
  productObjectId: string,
  newVariantIds: string[],
  previousVariantIds: string[] = [],
) => {
  const selfId = productObjectId.toString();

  // Normalize + de-duplicate, drop the product itself and any invalid ids.
  const isValid = (v: any) =>
    v && mongoose.Types.ObjectId.isValid(v.toString());

  const variantIds = [
    ...new Set(
      newVariantIds
        .filter(isValid)
        .map((v) => v.toString())
        .filter((v) => v !== selfId),
    ),
  ];

  // The full group is the anchor product plus its variants.
  const groupIds = [selfId, ...variantIds];

  // Every member of the group references all other members.
  const groupOps = groupIds.map((memberId) => ({
    updateOne: {
      filter: { _id: memberId },
      update: {
        $set: { variants: groupIds.filter((g) => g !== memberId) },
      },
    },
  }));

  // Products dropped from the group get the whole group pulled out of their
  // variant list, detaching them from every remaining member.
  const removedIds = previousVariantIds
    .filter(isValid)
    .map((v) => v.toString())
    .filter((v) => v !== selfId && !groupIds.includes(v));

  const removalOps = removedIds.map((removedId) => ({
    updateOne: {
      filter: { _id: removedId },
      update: {
        $pull: { variants: { $in: groupIds } },
      },
    },
  }));

  const ops = [...groupOps, ...removalOps];
  if (ops.length > 0) {
    await Product.bulkWrite(ops);
  }
};
