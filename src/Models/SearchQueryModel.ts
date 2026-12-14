import mongoose from "mongoose";

/**
 * One row per search a customer runs on the storefront. Kept raw (with the
 * exact text typed) so the admin panel can both list recent searches and
 * aggregate the popular / zero-result ones.
 */
const searchQuerySchema = new mongoose.Schema(
  {
    /** Exactly what the customer typed, trimmed only. */
    query: {
      type: String,
      required: true,
      trim: true,
    },
    /** Lowercased + whitespace-collapsed, used for grouping in reports. */
    normalizedQuery: {
      type: String,
      required: true,
      index: true,
    },
    /** How many products the search returned. */
    resultCount: {
      type: Number,
      default: 0,
    },
    /** False when the search found nothing - the list worth acting on. */
    hasResults: {
      type: Boolean,
      default: false,
      index: true,
    },
    /**
     * "exact"      - the full query matched products
     * "suggestion" - no match, suggestions were shown instead
     * "none"       - nothing at all was returned
     */
    matchType: {
      type: String,
      enum: ["exact", "suggestion", "none"],
      default: "none",
    },
    /** Anonymous browser session id from the storefront, when sent. */
    sessionId: {
      type: String,
      default: "",
      index: true,
    },
    userId: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "Users",
    },
    device: {
      type: String,
      enum: ["Mobile", "Tablet", "Desktop", "Unknown"],
      default: "Unknown",
    },
    source: {
      type: String,
      default: "Direct",
    },
    userAgent: {
      type: String,
      default: "",
    },
    ip: {
      type: String,
      default: "",
    },
  },
  { timestamps: true },
);

// Admin listing always sorts by newest first.
searchQuerySchema.index({ createdAt: -1 });
// Top-queries / zero-result reports group by term inside a date range.
searchQuerySchema.index({ normalizedQuery: 1, createdAt: -1 });

const SearchQuery = mongoose.model("SearchQuery", searchQuerySchema);

export default SearchQuery;
