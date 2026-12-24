import { RequestHandler } from "express";
import Cart from "../Models/CardModel";
import Wishlist from "../Models/WishlistModels";
import Checkout from "../Models/CheckoutModel";
import Order from "../Models/OrderModel";
import Product from "../Models/ProductsModel";
import Users from "../Models/UserModels";
import { attachLabels } from "../Utils/productAttributes";

const UNSUCCESS_PRODUCT_FIELDS =
  "name price discountPrice mainImageUrl productCategory slug id deal rating brand isAvailable isPreOrder optionIds variants";
const UNSUCCESS_USER_FIELDS =
  "name email mobileNumber deliveryAddress profilePicture";

const NOT_SPENT_STATUSES = ["Cancelled", "Refunded", "Returned"];

const EMPTY_ORDER_SUMMARY = {
  orderCount: 0,
  cancelledCount: 0,
  totalSpent: 0,
  lastOrderId: null,
  lastOrderStatus: null,
  lastOrderAt: null,
};

const getPagination = (query: any) => ({
  size: Math.max(1, Number(query.size) || 20),
  page: Math.max(1, Number(query.page) || 1),
});

/** Order history at a glance for each customer, keyed by user id. */
const getOrderSummaries = async (userIds: any[]) => {
  const summaries = await Order.aggregate([
    { $match: { userId: { $in: userIds } } },
    { $sort: { createdAt: -1 } },
    {
      $group: {
        _id: "$userId",
        orderCount: { $sum: 1 },
        cancelledCount: {
          $sum: { $cond: [{ $eq: ["$orderStatus", "Cancelled"] }, 1, 0] },
        },
        totalSpent: {
          $sum: {
            $cond: [
              { $in: ["$orderStatus", NOT_SPENT_STATUSES] },
              0,
              { $ifNull: ["$totalAmount", 0] },
            ],
          },
        },
        lastOrderId: { $first: "$orderId" },
        lastOrderStatus: { $first: "$orderStatus" },
        lastOrderAt: { $first: "$createdAt" },
      },
    },
  ]);
  return new Map(
    summaries.map(({ _id, ...summary }: any) => [String(_id), summary])
  );
};

/**
 * Cart/wishlist rows grouped per customer, newest activity first. Pages are
 * counted in customers, not rows, so one customer never spans two pages.
 */
const getGroupedUnsuccessItems = async (model: any, query: any) => {
  const { size, page } = getPagination(query);

  const [aggregate] = await model.aggregate([
    { $sort: { createdAt: -1 } },
    {
      $group: {
        _id: "$userId",
        items: {
          $push: {
            _id: "$_id",
            productId: "$productId",
            quantity: { $ifNull: ["$quantity", 1] },
            createdAt: "$createdAt",
          },
        },
        itemCount: { $sum: 1 },
        totalQuantity: { $sum: { $ifNull: ["$quantity", 1] } },
        lastAddedAt: { $max: "$createdAt" },
      },
    },
    { $sort: { lastAddedAt: -1, _id: 1 } },
    {
      $facet: {
        meta: [
          {
            $group: {
              _id: null,
              totalCount: { $sum: 1 },
              totalItems: { $sum: "$itemCount" },
            },
          },
        ],
        groups: [{ $skip: (page - 1) * size }, { $limit: size }],
      },
    },
  ]);

  const groups: any[] = aggregate?.groups ?? [];
  const meta = aggregate?.meta?.[0] ?? { totalCount: 0, totalItems: 0 };

  // Fetch only the users/products on this page.
  const userIds = groups.map((group) => group._id);
  const productIds = groups.flatMap((group) =>
    group.items.map((item: any) => item.productId)
  );
  const [users, products, orderSummaries] = await Promise.all([
    Users.find({ _id: { $in: userIds } })
      .select(UNSUCCESS_USER_FIELDS)
      .lean(),
    Product.find({ _id: { $in: productIds } })
      .select(UNSUCCESS_PRODUCT_FIELDS)
      .lean(),
    getOrderSummaries(userIds),
  ]);
  await attachLabels(products);
  const userMap = new Map(users.map((user: any) => [String(user._id), user]));
  const productMap = new Map(
    products.map((product: any) => [String(product._id), product])
  );

  const results = groups.map((group) => {
    const items = group.items.map((item: any) => ({
      _id: item._id,
      quantity: item.quantity,
      createdAt: item.createdAt,
      product: productMap.get(String(item.productId)) ?? null,
    }));
    return {
      user: userMap.get(String(group._id)) ?? null,
      itemCount: group.itemCount,
      totalQuantity: group.totalQuantity,
      // What the customer would pay for everything left behind.
      totalValue: items.reduce(
        (sum: number, item: any) =>
          sum + Number(item.product?.discountPrice ?? 0) * item.quantity,
        0
      ),
      lastAddedAt: group.lastAddedAt,
      orderSummary: orderSummaries.get(String(group._id)) ?? EMPTY_ORDER_SUMMARY,
      items,
    };
  });

  return {
    totalCount: meta.totalCount,
    totalItems: meta.totalItems,
    page,
    size,
    results,
  };
};

export const getUnsuccessWishlist: RequestHandler = async (req, res) => {
  try {
    const data = await getGroupedUnsuccessItems(Wishlist, req.query);
    return res.status(200).json({
      message: "Wishlist items retrieved successfully",
      ...data,
      status: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const getUnsuccessCart: RequestHandler = async (req, res) => {
  try {
    const data = await getGroupedUnsuccessItems(Cart, req.query);
    return res.status(200).json({
      message: "Cart items retrieved successfully",
      ...data,
      status: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const getUnsuccessCheckoutList: RequestHandler = async (req, res) => {
  const { size, page } = getPagination(req.query);
  try {
    const [totalCount, checkoutItems] = await Promise.all([
      Checkout.countDocuments(),
      Checkout.find({})
        .sort({ createdAt: -1 })
        .skip((page - 1) * size)
        .limit(size)
        .populate({
          path: "products.productDetails",
          model: "Product",
          select: UNSUCCESS_PRODUCT_FIELDS,
        })
        .populate({
          path: "userId",
          select: UNSUCCESS_USER_FIELDS,
        })
        .lean(),
    ]);

    await attachLabels(
      checkoutItems.flatMap((item: any) => (item.products ?? []).map((l: any) => l.productDetails)),
    );

    const orderSummaries = await getOrderSummaries(
      checkoutItems
        .map((item: any) => item.userId?._id)
        .filter(Boolean)
    );

    return res.status(200).json({
      message: "checkout list retrieved successfully",
      totalCount: totalCount,
      page,
      size,
      result: checkoutItems.map((item: any) => ({
        ...item,
        orderSummary:
          orderSummaries.get(String(item.userId?._id)) ?? EMPTY_ORDER_SUMMARY,
      })),
      status: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};
