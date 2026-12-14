import mongoose, { Schema, Document } from "mongoose";

export interface DeliveryCharge {
  _id: string;
  label: string;
  amount: number;
}

/** Storefront seasonal effect; "none" keeps the default look. */
export const SEASONAL_THEMES = ["none", "winter", "monsoon", "summer"] as const;
export type SeasonalTheme = (typeof SEASONAL_THEMES)[number];

export interface ShopSettingsType extends Document {
  seasonalTheme: SeasonalTheme;
  logoUrl: string;
  logoAltText: string;
  footerLogoUrl: string;
  footerLogoAltText: string;
  footerSloganText: string;
  upperNavbarScrollText: string;

  isFreeDeliveryOn: boolean;
  deliveryCharges: DeliveryCharge[];
  /** Wallet points a customer must hold before they can redeem any. */
  minRedeemPoints: number;

  // Meta (Facebook / Instagram) catalog sync
  metaCatalogId?: string;
  metaCatalogAutoSync?: boolean;
  /** Write-only: never sent back to any client. */
  metaCatalogAccessToken?: string;

  facebook?: string;
  messenger?: string;
  instagram?: string;
  twitter?: string;
  youtube?: string;
  linkedin?: string;
  tiktok?: string;
  address: string;
  phoneNumber: string;
  email: string;
  whatsAppNumber: string;

  gtmIds?: string[];
  googleTagManagerIds?: string[];
  facebookDomainVerification?: string;
  googleSiteVerification?: string;

  // ✅ Metadata fields
  metaTitle?: string;
  metaDescription?: string;
  metaKeywords?: string[];
  openGraphImages?: string[];
  openGraphUrl?: string;
  openGraphSiteName?: string;
}

const DeliveryChargeSchema = new Schema<DeliveryCharge>({
  label: { type: String, required: true },
  amount: { type: Number, required: true },
});

const ShopSettingsSchema = new Schema<ShopSettingsType>(
  {
    logoUrl: { type: String, required: true, default: "" },
    logoAltText: { type: String, required: false, default: "" },
    footerLogoUrl: { type: String, required: true, default: "" },
    footerLogoAltText: { type: String, required: false, default: "" },
    footerSloganText: { type: String, required: false, default: "" },
    upperNavbarScrollText: [{ type: String }],

    isFreeDeliveryOn: { type: Boolean, default: false },
    seasonalTheme: {
      type: String,
      enum: SEASONAL_THEMES,
      default: "none",
    },
    deliveryCharges: [DeliveryChargeSchema],
    minRedeemPoints: { type: Number, default: 100, min: 1 },

    // Meta catalog: the token is write-only — excluded from every read unless
    // a query asks for it with "+metaCatalogAccessToken".
    metaCatalogId: { type: String, default: "", trim: true },
    metaCatalogAutoSync: { type: Boolean, default: true },
    metaCatalogAccessToken: { type: String, default: "", select: false },

    facebook: { type: String },
    messenger: { type: String },
    instagram: { type: String },
    twitter: { type: String },
    youtube: { type: String },
    linkedin: { type: String },
    tiktok: { type: String },
    address: { type: String, required: true },
    phoneNumber: { type: String, required: true },
    email: { type: String, required: true },
    whatsAppNumber: { type: String, required: false },

    // GTM & verification fields
    gtmIds: [{ type: String }],
    googleTagManagerIds: [{ type: String }],
    facebookDomainVerification: { type: String },
    googleSiteVerification: { type: String },

    // ✅ Metadata
    metaTitle: { type: String },
    metaDescription: { type: String },
    metaKeywords: [{ type: String }],
    openGraphImages: [{ type: String }],
    openGraphUrl: { type: String },
    openGraphSiteName: { type: String },
  },
  { timestamps: true }
);

const ShopSettings = mongoose.model<ShopSettingsType>(
  "ShopSettings",
  ShopSettingsSchema
);

export default ShopSettings;
