import { UserDataType } from "./UserModels";

const mongoose = require("mongoose");

const productSchema = new mongoose.Schema({
  productId: {
    type: String,
    required: true,
  },
  name: {
    type: String,
    required: true,
  },
  variantLabel: {
    type: String,
    required: false,
  },
  image: {
    type: String,
    required: true,
  },
  price: {
    type: Number,
    required: true,
  },
  discountPrice: {
    type: Number,
    default: 0,
  },
  buyingPrice: {
    type: Number,
    default: 0,
  },
  quantity: {
    type: Number,
    required: true,
  },
  brand: {
    type: String,
    required: true,
  },
  category: {
    type: String,
    required: true,
  },
  /** The product was on pre-order when this line was ordered. */
  isPreOrder: {
    type: Boolean,
    default: false,
  },
});

const trackingHistorySchema = new mongoose.Schema({
  time: {
    type: Date,
    required: true,
  },
  message: {
    type: String,
    required: true,
  },
});

const notesSchema = new mongoose.Schema({
  name: { type: String, require: false },
  time: {
    type: Date,
    required: false,
  },
  message: {
    type: String,
    required: false,
  },
});

const orderSchema = new mongoose.Schema(
  {
    orderId: {
      type: String,
      required: true,
    },
    userId: {
      type: mongoose.Types.ObjectId,
      required: true,
      ref: "Users",
    },
    name: {
      type: String,
      required: true,
    },
    phoneNumber: {
      type: String,
      required: true,
    },
    email: {
      type: String,
      required: false,
    },
    division: {
      type: String,
      required: false,
    },
    district: {
      type: String,
      required: false,
    },
    zipCode: {
      type: String,
      required: false,
      default: "",
    },
    deliveryAddress: {
      type: String,
      required: true,
    },
    deliveryMethod: {
      type: String,
      required: false,
    },
    paymentMethod: {
      type: String,
      required: true,
    },
    bkashNumber: {
      type: String,
      required: false,
    },
    transactionId: {
      type: String,
      required: false,
    },
    userIpAddress: {
      type: String,
      required: false,
    },
    orderStatus: {
      type: String,
      required: false,
      default: "Pending",
    },
    trackingHistory: [trackingHistorySchema],
    courierTracking: {
      type: String,
      required: false,
      default: "",
    },
    // Which courier the parcel was booked on (Pathao, Steadfast, RedX, Carrybee).
    bookedCourier: {
      type: String,
      required: false,
      default: "",
    },
    // Public tracking link, saved at booking when the courier needs details
    // the tracking id alone does not carry (RedX needs the merchant shop id).
    courierTrackingUrl: {
      type: String,
      required: false,
      default: "",
    },
    notes: [notesSchema],
    products: [productSchema],
    /** Any line is a pre-order — drives the tag on the admin order list. */
    isPreOrder: {
      type: Boolean,
      default: false,
    },
    productPrice: {
      type: Number,
      required: true,
    },
    deliveryCharge: {
      type: Number,
      required: true,
    },
    delivery: {
      type: String,
      required: true,
    },
    deliveryCost: {
      type: Number,
      required: true,
      default: 80,
    },
    discount: {
      type: Number,
      required: true,
    },
    couponDiscount: {
      type: Number,
      required: false,
      default: 0,
    },
    adminDiscount: {
      type: Number,
      required: false,
      default: 0,
    },
    // Storefront offers (see Utils/offerUtils): flat + cart-amount discount.
    offerDiscount: {
      type: Number,
      required: false,
      default: 0,
    },
    flatOfferDiscount: {
      type: Number,
      required: false,
      default: 0,
    },
    cartOfferDiscount: {
      type: Number,
      required: false,
      default: 0,
    },
    // Referral & wallet (see Utils/ReferralWallet). All computed server-side.
    referralCode: { type: String, required: false, default: "" },
    referralDiscount: { type: Number, required: false, default: 0 },
    referrerId: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "Users",
      default: null,
    },
    // "FIRST" = placed with the code (discount + reward); "LIFETIME" = a later
    // order of a referred customer (reward only); "" = no referral.
    referralType: { type: String, required: false, default: "" },
    // Points the referrer earned from this order.
    referralRewardPoints: { type: Number, required: false, default: 0 },
    // Points the buyer earned on their own purchase.
    purchaseRewardPoints: { type: Number, required: false, default: 0 },
    // Points the buyer redeemed here (1 point = 1 taka off).
    pointsRedeemed: { type: Number, required: false, default: 0 },
    // Set once cancellation has undone the wallet effects, so it runs once.
    walletReversed: { type: Boolean, required: false, default: false },
    // "pending": earned points wait for delivery; "credited": paid into the
    // wallets; "" (older orders): points were paid when the order was placed.
    walletCreditStatus: { type: String, required: false, default: "" },
    walletCreditedAt: { type: Date, required: false, default: null },
    isFreeDeliveryOffer: {
      type: Boolean,
      required: false,
      default: false,
    },
    offerLabel: {
      type: String,
      required: false,
      default: "",
    },
    totalAmount: {
      type: Number,
      required: true,
    },
    paidAmount: {
      type: Number,
      required: false,
      default: 0,
    },
    userSubmittedAmount: {
      type: Number,
      required: false,
      default: 0,
    },
    dueAmount: {
      type: Number,
      required: false,
      default: 0,
    },
    orderType: {
      type: String,
      required: false,
    },
    createdBy: {
      type: String,
      required: false,
    },
    createdFrom: {
      type: String,
      required: false,
      default: "admin panel",
    },
    customerSource: {
      type: String,
      required: false,
      default: "direct",
    },
    updatedBy: {
      type: String,
      required: false,
    },
    coupon: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "CouponOrder",
    },
    /** The automatic call that asks the customer to confirm; see src/calls. */
    confirmationCall: {
      ref: { type: String },
      status: { type: String },
      reason: { type: String },
      attempts: { type: Number },
      auto: { type: Boolean },
      at: { type: Date },
    },
    /** What the customer was told in Messenger; see src/messenger/orderUpdates.ts. */
    messengerUpdates: {
      since: { type: Date },
      told: { type: [String], default: undefined },
    },
    posOrderId: {
      type: String,
      required: false,
    },
    posOrderSerialNo: {
      type: String,
      required: false,
      default: null,
    },
    // Retail Pilot's internal id for the draft order (POST /draft-orders
    // returns it as `id`). Payments are recorded against this, not the
    // human draft number in posOrderSerialNo.
    posDraftOrderId: {
      type: String,
      required: false,
      default: null,
    },
    isSentToPos: {
      type: Boolean,
      required: false,
      default: false,
    },
  },
  { timestamps: true },
);

orderSchema.index({ name: 1 });
orderSchema.index({ phoneNumber: 1 });
orderSchema.index({ orderId: 1 });
orderSchema.index({ orderStatus: 1 });
orderSchema.index({ createdAt: 1 });
orderSchema.index({ "confirmationCall.ref": 1 }, { sparse: true });
orderSchema.index({ "confirmationCall.at": -1 }, { sparse: true });

const Order = mongoose.model("Order", orderSchema);

export default Order;

export interface OrderedProductType {
  productId: string;
  name: string;
  variantLabel: string;
  image: string;
  price: number;
  discountPrice: number;
  buyingPrice: number;
  quantity: number;
  brand: string;
  category: string;
}

export interface TrackingHistoryType {
  time: Date;
  message: string;
}

export interface NotesType {
  name?: string;
  time?: Date;
  message?: string;
}

export interface OrderType {
  orderId: string;
  userId: UserDataType;
  name: string;
  phoneNumber: string;
  customerSource: string;
  email?: string;
  division: string;
  district: string;
  deliveryAddress: string;
  deliveryMethod?: string;
  paymentMethod: string;
  bkashNumber?: string;
  transactionId?: string;
  orderStatus: string;
  trackingHistory: TrackingHistoryType[];
  courierTracking?: string;
  bookedCourier?: string;
  courierTrackingUrl?: string;
  notes: NotesType[];
  products: OrderedProductType[];
  productPrice: number;
  deliveryCharge: number;
  deliveryCost: number;
  delivery: string;
  discount: number;
  couponDiscount?: number;
  offerDiscount?: number;
  flatOfferDiscount?: number;
  cartOfferDiscount?: number;
  isFreeDeliveryOffer?: boolean;
  offerLabel?: string;
  referralCode?: string;
  referralDiscount?: number;
  referralRewardPoints?: number;
  purchaseRewardPoints?: number;
  walletCreditStatus?: "" | "pending" | "credited";
  walletCreditedAt?: Date | null;
  pointsRedeemed?: number;
  totalAmount: number;
  paidAmount?: number;
  userSubmittedAmount?: number;
  dueAmount?: number;
  orderType?: string;
  createdBy?: string;
  createdFrom: string;
  updatedBy?: string;
  createdAt?: Date;
  updatedAt?: Date;
}
