const mongoose = require("mongoose");
import {
  CONTENT_ALIGNMENTS,
  NAVBAR_ANIMATIONS,
  SEE_ALL_POSITIONS,
  TITLE_ANIMATIONS,
} from "../Utils/homepageOfferStyles";

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/**
 * Colours are stored as hex and validated here, because they are handed
 * straight to an inline `style` on the storefront. An empty value means "use
 * the theme default" and is always allowed.
 */
const colorField = () => ({
  type: String,
  required: false,
  trim: true,
  default: "",
  validate: {
    validator: (value: string) => !value || HEX_COLOR.test(value),
    message: (props: any) => `${props.value} is not a valid hex colour`,
  },
});

const homepageOfferSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },
    slug: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      required: false,
    },

    bannerUrl: {
      type: String,
      required: false,
    },

    specialDiscount: {
      type: Number,
      required: false,
      min: 0,
    },

    startTime: {
      type: Date,
      required: false,
    },

    endTime: {
      type: Date,
      required: false,
    },
    order: {
      type: Number,
      default: 0,
    },

    /*
    |--------------------------------------------------------------------------
    | SEO — used by the offer's own /offers/:slug page
    |--------------------------------------------------------------------------
    */

    /** Falls back to `title` when empty. */
    metaTitle: {
      type: String,
      required: false,
    },

    /** Falls back to `description` when empty. */
    metaDescription: {
      type: String,
      required: false,
    },

    /** Comma-separated, matching every other model in this codebase. */
    keywords: {
      type: String,
      required: false,
    },

    /*
    |--------------------------------------------------------------------------
    | Homepage placement
    |--------------------------------------------------------------------------
    */

    /**
     * Whether the section renders on the homepage at all. Offers created before
     * this field existed have no value, so readers must treat "missing" as
     * visible (`{ showInHomepage: { $ne: false } }`) rather than filtering on
     * `true` — see `getHomePageContent`.
     */
    showInHomepage: {
      type: Boolean,
      default: true,
    },

    /** Hex colour for the section heading; empty means the default styling. */
    titleColor: colorField(),

    titleAnimation: {
      type: String,
      enum: TITLE_ANIMATIONS,
      default: "none",
    },

    /** Alignment of the section's title and description. */
    contentAlignment: {
      type: String,
      enum: CONTENT_ALIGNMENTS,
      default: "left",
    },

    /**
     * The "See All" link through to the offer's own page. Like
     * `showInHomepage`, a missing value counts as enabled so sections that
     * predate the field keep the button they already had.
     */
    showSeeAllButton: {
      type: Boolean,
      default: true,
    },

    /** Beside the countdown ("right") or under the product row ("bottom"). */
    seeAllPosition: {
      type: String,
      enum: SEE_ALL_POSITIONS,
      default: "right",
    },

    /*
    |--------------------------------------------------------------------------
    | Navbar placement
    |--------------------------------------------------------------------------
    */

    /** Opt-in: an offer only reaches the navbar when this is set explicitly. */
    showInNavbar: {
      type: Boolean,
      default: false,
    },

    /** Short label for the chip. Falls back to `title` when left empty. */
    navbarLabel: {
      type: String,
      required: false,
      trim: true,
      default: "",
    },

    navbarBgColor: colorField(),
    navbarTextColor: colorField(),
    navbarBorderColor: colorField(),

    navbarAnimation: {
      type: String,
      enum: NAVBAR_ANIMATIONS,
      default: "none",
    },

    /**
     * Every selected product is kept here with no cap. The homepage renders
     * only the first `HOMEPAGE_OFFER_PRODUCT_LIMIT`; the offer's own page and
     * the admin panel work with the full list.
     */
    products: [
      {
        type: mongoose.Types.ObjectId,
        ref: "Product",
        required: true,
      },
    ],
  },
  { timestamps: true },
);

const HomepageSections = mongoose.model(
  "HomepageSections",
  homepageOfferSchema,
);

export default HomepageSections;
