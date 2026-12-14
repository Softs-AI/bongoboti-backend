import { HttpStatusCode } from "axios";
import { RequestHandler } from "express";
import Origin from "../AdminModels/OriginModel";
import { normalizeSlug } from "../Utils/TaxonomySync";

export const adminGetAllOrigin: RequestHandler = async (req, res) => {
  try {
    const banners = await Origin.find();

    res.status(201).json({
      message: "Origin retrieved successfully",
      results: banners,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add origin", error: error.message });
  }
};

export const getSingleOriginDetailsBySlug: RequestHandler = async (
  req,
  res,
) => {
  const { slug } = req.params;
  try {
    const originDetails = await Origin.findOne({
      slug: slug,
    });

    if (!originDetails) {
      return res.status(404).json({
        success: false,
        message: "Origin Not Found",
      });
    }

    // await RedisClient.set(productName, JSON.stringify(productDetails));

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Origin Details retrieve By slug Successful",
      result: originDetails,
    });
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

export const addNewOrigin: RequestHandler = async (req, res) => {
  const body = req.body || {};
  const name = String(body.name ?? "").trim().replace(/\s+/g, " ");
  try {
    if (!name) {
      return res
        .status(400)
        .json({ message: "Region name is required", status: false });
    }

    const slug = normalizeSlug(body.slug) || normalizeSlug(name);
    if (!slug) {
      return res
        .status(400)
        .json({ message: "Could not build a slug from this name", status: false });
    }

    const clash = await Origin.findOne({
      $or: [{ name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") }, { slug }],
    });
    if (clash) {
      return res.status(409).json({
        message: `Region "${clash.name}" already exists (slug: ${clash.slug || "-"})`,
        status: false,
      });
    }

    const newOrigin = new Origin({
      name,
      title: String(body.title ?? "").trim() || name,
      slug,
      metaTitle: body.metaTitle,
      metaDescription: body.metaDescription,
      keywords: body.keywords,
      imageAlt: body.imageAlt,
    });

    await newOrigin.save();

    res.status(201).json({
      message: "Origin added successfully",
      result: newOrigin,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add origin", error: error.message });
  }
};

export const adminUpdateSingleOrigin: RequestHandler = async (req, res) => {
  const { id } = req.params;
  const updatedData = { ...(req.body || {}) };

  try {
    if (typeof updatedData.name === "string") {
      updatedData.name = updatedData.name.trim().replace(/\s+/g, " ");
    }
    if (updatedData.slug !== undefined) {
      updatedData.slug =
        normalizeSlug(updatedData.slug) || normalizeSlug(updatedData.name);
      if (!updatedData.slug) delete updatedData.slug;
    }
    if (updatedData.title !== undefined && !String(updatedData.title).trim()) {
      updatedData.title = updatedData.name;
      if (!updatedData.title) delete updatedData.title;
    }
    delete updatedData._id;

    if (updatedData.slug) {
      const clash = await Origin.findOne({ slug: updatedData.slug, _id: { $ne: id } });
      if (clash) {
        return res.status(409).json({
          message: `Slug "${updatedData.slug}" is already used by "${clash.name}"`,
          success: false,
        });
      }
    }

    const updated = await Origin.findOneAndUpdate(
      { _id: id },
      { $set: updatedData },
      { new: true },
    );

    if (updated) {
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "Origin updated successfully",
      });
    }
    return res.status(HttpStatusCode.NotFound).json({
      success: false,
      message: "No Origin found with the provided ID",
    });
  } catch (error: any) {
    return res.status(HttpStatusCode.InternalServerError).json({
      success: false,
      message: error?.message || "Internal server error",
    });
  }
};

export const adminDeleteOrigin: RequestHandler = async (req, res) => {
  const { id } = req.params;
  try {
    const banner = await Origin.findOneAndDelete({ _id: id });

    if (!banner) {
      return res.status(404).json({ message: "Origin not found" });
    }

    res.status(200).json({
      status: true,
      message: "Origin deleted successfully",
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to delete Origin", error: error.message });
  }
};
