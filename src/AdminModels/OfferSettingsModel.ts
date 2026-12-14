import mongoose, { Document, Schema } from "mongoose";

export type OfferScheduleMode = "always" | "dateRange" | "weekly";
export type OfferDiscountType = "PERCENT" | "FIXED";

/**
 * When an offer runs. Times are Bangladesh time (Asia/Dhaka, UTC+6).
 * - always: whenever the offer is switched on
 * - dateRange: between startAt and endAt (either may be left open)
 * - weekly: on the chosen weekDays (0 = Sunday … 6 = Saturday), between
 *   startTime and endTime ("HH:mm")
 */
export interface OfferSchedule {
  mode: OfferScheduleMode;
  startAt?: Date | null;
  endAt?: Date | null;
  weekDays: number[];
  startTime: string;
  endTime: string;
}

export interface FlatDiscountOffer {
  isActive: boolean;
  /** Shown on product cards, e.g. "11.11". */
  label: string;
  discountType: OfferDiscountType;
  /** Percent, or taka off each unit. */
  value: number;
  schedule: OfferSchedule;
}

export interface FreeDeliveryOffer {
  isActive: boolean;
  label: string;
  minCartAmount: number;
  schedule: OfferSchedule;
}

export interface CartDiscountOffer {
  isActive: boolean;
  label: string;
  minCartAmount: number;
  discountType: OfferDiscountType;
  value: number;
  /** Cap for percent discounts; 0 means no cap. */
  maxDiscount: number;
  schedule: OfferSchedule;
}

export interface PopupBannerOffer {
  isActive: boolean;
  imageUrl: string;
  redirectUrl: string;
  schedule: OfferSchedule;
}

export interface OfferSettingsType extends Document {
  flatDiscount: FlatDiscountOffer;
  freeDelivery: FreeDeliveryOffer;
  cartDiscount: CartDiscountOffer;
  popupBanner: PopupBannerOffer;
  updatedAt: Date;
}

const ScheduleSchema = new Schema<OfferSchedule>(
  {
    mode: {
      type: String,
      enum: ["always", "dateRange", "weekly"],
      default: "always",
    },
    startAt: { type: Date, default: null },
    endAt: { type: Date, default: null },
    weekDays: [{ type: Number, min: 0, max: 6 }],
    startTime: { type: String, default: "00:00" },
    endTime: { type: String, default: "23:59" },
  },
  { _id: false }
);

const scheduleField = { type: ScheduleSchema, default: () => ({}) };

const OfferSettingsSchema = new Schema<OfferSettingsType>(
  {
    flatDiscount: {
      type: new Schema<FlatDiscountOffer>(
        {
          isActive: { type: Boolean, default: false },
          label: { type: String, default: "" },
          discountType: {
            type: String,
            enum: ["PERCENT", "FIXED"],
            default: "PERCENT",
          },
          value: { type: Number, default: 0, min: 0 },
          schedule: scheduleField,
        },
        { _id: false }
      ),
      default: () => ({}),
    },
    freeDelivery: {
      type: new Schema<FreeDeliveryOffer>(
        {
          isActive: { type: Boolean, default: false },
          label: { type: String, default: "" },
          minCartAmount: { type: Number, default: 0, min: 0 },
          schedule: scheduleField,
        },
        { _id: false }
      ),
      default: () => ({}),
    },
    cartDiscount: {
      type: new Schema<CartDiscountOffer>(
        {
          isActive: { type: Boolean, default: false },
          label: { type: String, default: "" },
          minCartAmount: { type: Number, default: 0, min: 0 },
          discountType: {
            type: String,
            enum: ["PERCENT", "FIXED"],
            default: "PERCENT",
          },
          value: { type: Number, default: 0, min: 0 },
          maxDiscount: { type: Number, default: 0, min: 0 },
          schedule: scheduleField,
        },
        { _id: false }
      ),
      default: () => ({}),
    },
    popupBanner: {
      type: new Schema<PopupBannerOffer>(
        {
          isActive: { type: Boolean, default: false },
          imageUrl: { type: String, default: "" },
          redirectUrl: { type: String, default: "" },
          schedule: scheduleField,
        },
        { _id: false }
      ),
      default: () => ({}),
    },
  },
  { timestamps: true }
);

const OfferSettings = mongoose.model<OfferSettingsType>(
  "OfferSettings",
  OfferSettingsSchema
);

export default OfferSettings;
