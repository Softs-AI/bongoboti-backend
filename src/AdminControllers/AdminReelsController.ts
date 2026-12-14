import { RequestHandler } from "express";
// import { RedisClient } from "../Utils/RedisConfig";
import { HttpStatusCode } from "axios";
import { AddNewHistory } from "../Utils/HistoryUtils";
import { selectedItems } from "../Utils/commonUtils";
import Reels from "../Models/ReelsModel";

export const getAllReels: RequestHandler = async (req, res) => {
  try {
    /*  const cacheValue = await RedisClient.get("categories");
    if (cacheValue) {
      const actualData = JSON.parse(cacheValue);
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "Categories retrieved successfully from cache",
        results: actualData,
      });
    } */

    const reels = await Reels.find({})
      .populate({
        path: "productId",
        select: selectedItems,
      })
      .populate({
        path: "categoryId",
        select: "name slug",
      })
      .sort({ order: 1 });

    /* await RedisClient.set(
      "categories",
      JSON.stringify(categoriesWithSubCategories)
    ); */

    res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Reels retrieved successfully",
      results: reels,
    });
  } catch (error: any) {
    res.status(HttpStatusCode.InternalServerError).json({
      success: false,
      message: "Failed to get reels",
      error: error.message,
    });
  }
};

export const addNewReel: RequestHandler = async (req, res) => {
  try {
    // Create a new product instance
    const newReel = new Reels({
      ...req.body,
    });

    // Save the new product to the database
    await newReel.save();

    // const categories = await Category.find();

    // await RedisClient.set("categories", JSON.stringify(categories));

    res.status(201).json({
      message: "Reel added successfully",
      result: newReel,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add Reel", error: error.message });
  }
};

export const adminUpdateSingleReel: RequestHandler = async (req, res) => {
  const { reelId } = req.params;
  const updatedData = req.body; // Make sure updatedData is an object containing the fields to update

  try {
    const updateReelRes = await Reels.findOneAndUpdate(
      { _id: reelId },
      { $set: updatedData },
      { new: true },
    );

    if (updateReelRes) {
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "Reel updated successfully",
      });
    } else {
      return res.status(HttpStatusCode.NotFound).json({
        success: false,
        message: "No Reel found with the provided Reel ID",
      });
    }
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

export const adminDeleteReel: RequestHandler = async (req, res) => {
  const { reelId } = req.params;
  const { tokenPayload } = req.body;
  try {
    // Check if the product with the specified ID exists
    const reel = await Reels.findOne({ _id: reelId });

    if (!reel) {
      return res.status(404).json({ message: "Reel not found" });
    }

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Delete Reel",
      descriptions: `<strong>${reel?._id}</strong> Deleted from list`,
    });

    // If the product exists, delete it from the database
    await reel.remove();

    res.status(200).json({
      status: true,
      message: "Reel deleted successfully",
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to delete reel", error: error.message });
  }
};

export const adminReorderReels: RequestHandler = async (req, res) => {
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
      await Reels.bulkWrite(bulkOps);
    }

    return res.status(200).json({
      success: true,
      message: "Reels items reordered successfully",
    });
  } catch (error: any) {
    console.error("Error reordering reels:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};
