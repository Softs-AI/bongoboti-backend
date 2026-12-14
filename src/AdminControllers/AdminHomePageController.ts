import { HttpStatusCode } from "axios";
import { RequestHandler } from "express";
import Homepage from "../AdminModels/HomePageModel";
import { selectedItems } from "../Utils/commonUtils";

export const adminGetAllHomepage: RequestHandler = async (req, res) => {
  try {
    const banners = await Homepage.find().sort({ order: 1 }).populate({
      path: "products",
      select: selectedItems,
    });

    res.status(201).json({
      message: "Homepage retrieved successfully",
      results: banners,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add Homepage", error: error.message });
  }
};

export const adminGetSingleHomepage: RequestHandler = async (req, res) => {
  try {
    const banner = await Homepage.findOne({ _id: req.params.id }).populate({
      path: "products",
      select: selectedItems,
    });

    res.status(201).json({
      message: "Homepage retrieved successfully",
      results: banner,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add Homepage", error: error.message });
  }
};

export const addNewHomepage: RequestHandler = async (req, res) => {
  const {
    selectedType,
    imageUrl,
    selectedOption,
    metaTitle,
    metaDescription,
    imageAlt,
    keywords,
    name,
  } = req.body;
  try {
    const isBannerExist = await Homepage.findOne({
      selectedOption,
    });

    if (isBannerExist) {
      return res
        .status(201)
        .json({ message: "Homepage is already in list with this id" });
    }

    const newBanner = new Homepage({
      selectedType,
      imageUrl,
      selectedOption,
      metaTitle,
      metaDescription,
      imageAlt,
      keywords,
      name,
    });

    await newBanner.save();

    res.status(201).json({
      message: "Homepage added successfully",
      result: newBanner,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add Homepage", error: error.message });
  }
};

export const adminUpdateSingleHomepage: RequestHandler = async (req, res) => {
  const { id } = req.params;
  const updatedData = req.body; // Make sure updatedData is an object containing the fields to update

  try {
    const updateBrandRes = await Homepage.findOneAndUpdate(
      { _id: id },
      { $set: updatedData },
      { new: true }
    );

    if (updateBrandRes) {
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "Homepage updated successfully",
      });
    } else {
      return res.status(HttpStatusCode.NotFound).json({
        success: false,
        message: "No Homepage found with the provided Brand ID",
      });
    }
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

export const adminDeleteHomepage: RequestHandler = async (req, res) => {
  const { id } = req.params;
  try {
    const banner = await Homepage.findOneAndDelete({ _id: id });

    if (!banner) {
      return res.status(404).json({ message: "Homepage not found" });
    }

    res.status(200).json({
      status: true,
      message: "Homepage deleted successfully",
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to delete Homepage", error: error.message });
  }
};


export const adminReorderHomepages: RequestHandler = async (req, res) => {
  try {
    const { ids } = req.body; // expect { ids: ["id1", "id2", ...] }

    if (!ids || !Array.isArray(ids)) {
      return res.status(400).json({
        success: false,
        message: "Invalid request. 'ids' array is required.",
      });
    }

    // Loop through the ids and update the 'order' field
    const bulkOps = ids.map((id: string, index: number) => ({
      updateOne: {
        filter: { _id: id },
        update: { $set: { order: index } },
      },
    }));

    if (bulkOps.length > 0) {
      await Homepage.bulkWrite(bulkOps);
    }

    return res.status(200).json({
      success: true,
      message: "Homepage items reordered successfully",
    });
  } catch (error: any) {
    console.error("Error reordering homepages:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};
