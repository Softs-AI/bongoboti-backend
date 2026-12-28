import mongoose from "mongoose";

/** The shop's text pages, written as HTML in the panel's editor. */
export const CONTENT_PAGES = ["about", "terms", "privacy", "shipping", "return"] as const;

export interface ContentPageType {
  page: (typeof CONTENT_PAGES)[number];
  content: string;
}

const contentPageSchema = new mongoose.Schema<ContentPageType>(
  {
    page: { type: String, enum: CONTENT_PAGES, required: true, unique: true },
    content: { type: String, default: "" },
  },
  { timestamps: true }
);

const ContentPage = mongoose.model("ContentPage", contentPageSchema);

export default ContentPage;
