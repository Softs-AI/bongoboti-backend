import { RequestHandler } from "express";
import {
  GetOccasionSerial,
  IncreaseOccasionSerial,
} from "../Controllers/SettingsController";
// import { RedisClient } from "../Utils/RedisConfig";
import { HttpStatusCode } from "axios";
import Occasion from "../Models/OccasionModel";
import { AddNewHistory } from "../Utils/HistoryUtils";

export const getAllOccasions: RequestHandler = async (req, res) => {
  try {
    // const cacheValue = await RedisClient.get("banners");
    /*  if (cacheValue) {
      const actualData = JSON.parse(cacheValue);
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "Banners retrieve Successful from cache",
        results: actualData,
      });
    } */
    const banners = await Occasion.find();

    // await RedisClient.set("banners", JSON.stringify(banners));

    res.status(201).json({
      message: "Occasions retrieved successfully",
      results: banners,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add Occasions", error: error.message });
  }
};

export const addNewOccasion: RequestHandler = async (req, res) => {
  const initialOccasionNo = await GetOccasionSerial();

  try {
    const isOccasionExist = await Occasion.findOne({
      id: initialOccasionNo,
    });

    if (isOccasionExist) {
      return res
        .status(201)
        .json({ message: "Occasion is already in list with this id" });
    }

    // Create a new product instance
    const newOccasion = new Occasion({
      ...req.body,
      id: initialOccasionNo,
    });

    // Save the new product to the database
    await newOccasion.save();
    await IncreaseOccasionSerial();

    // const categories = await Occasion.find();

    // await RedisClient.set("categories", JSON.stringify(categories));

    res.status(201).json({
      message: "Occasion added successfully",
      result: newOccasion,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add Occasion", error: error.message });
  }
};

export const adminUpdateSingleOccasion: RequestHandler = async (req, res) => {
  const { occasionId } = req.params;
  const updatedData = req.body; // Make sure updatedData is an object containing the fields to update

  try {
    const updateBrandRes = await Occasion.findOneAndUpdate(
      { id: occasionId },
      { $set: updatedData },
      { new: true }
    );

    if (updateBrandRes) {
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "Brand updated successfully",
      });
    } else {
      return res.status(HttpStatusCode.NotFound).json({
        success: false,
        message: "No Brand found with the provided Brand ID",
      });
    }
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

export const getSingleOccasion: RequestHandler = async (req, res) => {
  const { occasionId } = req.params;
  try {
    const occasion = await Occasion.findOne({ id: occasionId });

    if (!occasion) {
      return res
        .status(HttpStatusCode.NotFound)
        .json({ success: false, message: "Occasion not found" });
    }

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Occasion retrieved successfully",
      result: occasion,
    });
  } catch (error: any) {
    return res.status(HttpStatusCode.InternalServerError).json({
      success: false,
      message: "Failed to retrieve Occasion",
      error: error.message,
    });
  }
};

export const adminDeleteOccasion: RequestHandler = async (req, res) => {
  const { occasionId } = req.params;
  const { tokenPayload } = req.body;
  try {
    // Check if the product with the specified ID exists
    const product = await Occasion.findOne({ id: occasionId });

    if (!product) {
      return res.status(404).json({ message: "Occasion not found" });
    }

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Delete Occasion",
      descriptions: `<strong>${product?.name}</strong> Deleted from list`,
    });

    // If the product exists, delete it from the database
    await product.remove();

    res.status(200).json({
      status: true,
      message: "Brand deleted successfully",
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to delete brand", error: error.message });
  }
};
