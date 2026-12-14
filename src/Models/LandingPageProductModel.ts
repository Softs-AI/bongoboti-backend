const mongoose = require("mongoose");

export interface OptionsType {
  image: string;
  title: string;
  options: string[];
}

export interface GeneralQuestionType {
  question: string;
  answer: string;
}

export interface LandingPageProductType {
  id: string;
  slug: string;
  title: string;
  punchLine: string;
  sections: OptionsType[];
  generalQuestions: GeneralQuestionType[];
  video: string;
}

/**
 * The design every new landing page uses. Designs 1–7 are the legacy themes;
 * pages saved with them keep rendering as before.
 */
export const LATEST_LANDING_DESIGN = 8;

const optionsSchema = new mongoose.Schema({
  image: { type: String, require: false },
  title: { type: String, require: false },
  options: {
    type: [String],
    required: true,
  },
});

const generalQuestions = new mongoose.Schema({
  question: { type: String, require: true },
  answer: { type: String, require: true },
});

/* ------------------------------------------------------------------------
 * Design 8 content. Every field is optional: the storefront falls back to
 * the product's own data (name, price, image) or hides an empty section.
 * --------------------------------------------------------------------- */

const statSchema = new mongoose.Schema(
  {
    /** A key from the storefront's icon set (star, shield, leaf, …). */
    icon: { type: String, default: "star" },
    value: { type: String, default: "" },
    label: { type: String, default: "" },
  },
  { _id: false },
);

const textItemSchema = new mongoose.Schema(
  {
    icon: { type: String, default: "" },
    title: { type: String, default: "" },
    description: { type: String, default: "" },
  },
  { _id: false },
);

const testimonialSchema = new mongoose.Schema(
  {
    name: { type: String, default: "" },
    location: { type: String, default: "" },
    text: { type: String, default: "" },
    rating: { type: Number, default: 5, min: 1, max: 5 },
  },
  { _id: false },
);

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

const contentSchema = new mongoose.Schema(
  {
    /** Brand colour for bands and buttons; handed to an inline style. */
    accentColor: {
      type: String,
      default: "#1f5a35",
      validate: {
        validator: (value: string) => !value || HEX_COLOR.test(value),
        message: (props: any) => `${props.value} is not a valid hex colour`,
      },
    },
    announcements: { type: [String], default: [] },

    heroBadge: { type: String, default: "" },
    heroDescription: { type: String, default: "" },
    ratingText: { type: String, default: "" },
    ctaLabel: { type: String, default: "" },

    stats: { type: [statSchema], default: [] },

    problemsTitle: { type: String, default: "" },
    problemsSubtitle: { type: String, default: "" },
    problems: { type: [textItemSchema], default: [] },

    benefitsTitle: { type: String, default: "" },
    benefitsSubtitle: { type: String, default: "" },
    benefits: { type: [textItemSchema], default: [] },

    ingredientsTitle: { type: String, default: "" },
    ingredientsSubtitle: { type: String, default: "" },
    ingredients: { type: [textItemSchema], default: [] },

    beforeAfterTitle: { type: String, default: "" },
    beforeAfterSubtitle: { type: String, default: "" },
    beforeImage: { type: String, default: "" },
    afterImage: { type: String, default: "" },
    beforeLabel: { type: String, default: "" },
    afterLabel: { type: String, default: "" },

    testimonialsTitle: { type: String, default: "" },
    testimonialsSubtitle: { type: String, default: "" },
    testimonials: { type: [testimonialSchema], default: [] },

    showcaseImage: { type: String, default: "" },
    showcaseSubtitle: { type: String, default: "" },

    guaranteeTitle: { type: String, default: "" },
    guaranteeText: { type: String, default: "" },

    faqTitle: { type: String, default: "" },

    orderTitle: { type: String, default: "" },
    orderSubtitle: { type: String, default: "" },
    /** Let the customer switch between the product's variants (sizes). */
    showVariants: { type: Boolean, default: true },
    /** Heading over the related products offered as add-ons in the form. */
    addOnTitle: { type: String, default: "" },
  },
  { _id: false },
);

const landingPageProductSchema = new mongoose.Schema(
  {
    productDetails: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "Product",
    },
    id: { type: String, required: false },
    slug: { type: String, required: true },
    title: { type: String, required: true },
    punchLine: { type: String, required: true },
    priceLine: { type: String, required: false },
    sections: [optionsSchema],
    video: { type: String, required: false },
    imageUrl: { type: String, required: false },
    youtubeUrl: { type: String, required: false },
    selectedTheme: {
      type: Number,
      required: false,
      default: LATEST_LANDING_DESIGN,
    },
    generalQuestions: [generalQuestions],
    reviewImages: { type: [String], required: false },
    /** Offered as add-ons in the order form, so one order can hold several. */
    relatedProducts: [
      {
        type: mongoose.Types.ObjectId,
        ref: "Product",
        required: false,
      },
    ],
    content: { type: contentSchema, default: () => ({}) },
  },
  { timestamps: true },
);

const LandingPageProduct = mongoose.model(
  "LandingPageProduct",
  landingPageProductSchema,
);

export default LandingPageProduct;
