import { RequestHandler } from "express";
import ContentPage, { CONTENT_PAGES } from "../AdminModels/ContentPageModel";
import { AddNewHistory } from "../Utils/HistoryUtils";

export const validContentPage: RequestHandler = (req, res, next) =>
  (CONTENT_PAGES as readonly string[]).includes(req.params.page)
    ? next()
    : res.status(404).json({ status: false, message: "Page not found" });

/** A page nobody has written yet comes back empty, not as an error. */
export const getContentPage: RequestHandler = async (req, res) => {
  const { page } = req.params;
  try {
    const saved = await ContentPage.findOne({ page }).lean();
    res.status(200).json({
      status: true,
      message: "Content retrieved successfully",
      result: saved ?? { page, content: "" },
    });
  } catch (error) {
    console.error("Content page read failed:", error);
    res.status(500).json({ status: false, message: "Could not load the page" });
  }
};

export const updateContentPage: RequestHandler = async (req, res) => {
  const { page } = req.params;
  const { content, tokenPayload } = req.body;
  if (typeof content !== "string") {
    return res.status(400).json({ status: false, message: "Write the page's content first" });
  }
  try {
    const result = await ContentPage.findOneAndUpdate(
      { page },
      { $set: { content } },
      { new: true, upsert: true, runValidators: true }
    );
    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Update Content Page",
      descriptions: `Updated the <strong>${page}</strong> page`,
    });
    res.status(200).json({ status: true, message: "Content updated successfully", result });
  } catch (error) {
    console.error("Content page update failed:", error);
    res.status(500).json({ status: false, message: "Could not save the page" });
  }
};
