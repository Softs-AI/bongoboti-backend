import { RequestHandler } from "express";
import {
  GetFabricSerial,
  IncreaseFabricSerial,
} from "../Controllers/SettingsController";
// import { RedisClient } from "../Utils/RedisConfig";
import { HttpStatusCode } from "axios";
import Fabric from "../Models/FabricModel";
import { AddNewHistory } from "../Utils/HistoryUtils";

export const getAllFabrics: RequestHandler = async (req, res) => {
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
    const banners = await Fabric.find();

    // await RedisClient.set("banners", JSON.stringify(banners));

    res.status(201).json({
      message: "Fabrics retrieved successfully",
      results: banners,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to retrieve Fabrics", error: error.message });
  }
};

export const addNewFabric: RequestHandler = async (req, res) => {
  const initialFabricNo = await GetFabricSerial();

  try {
    const isFabricExist = await Fabric.findOne({
      id: initialFabricNo,
    });

    if (isFabricExist) {
      return res
        .status(201)
        .json({ message: "Fabric is already in list with this id" });
    }

    // Create a new product instance
    const newFabric = new Fabric({
      ...req.body,
      id: initialFabricNo,
    });

    // Save the new product to the database
    await newFabric.save();
    await IncreaseFabricSerial();

    // const categories = await Fabric.find();

    // await RedisClient.set("categories", JSON.stringify(categories));

    res.status(201).json({
      message: "Fabric added successfully",
      result: newFabric,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add Fabric", error: error.message });
  }
};

export const adminUpdateSingleFabric: RequestHandler = async (
  req,
  res
) => {
  const { fabricId } = req.params;
  const updatedData = req.body; // Make sure updatedData is an object containing the fields to update

  try {
    const updateBrandRes = await Fabric.findOneAndUpdate(
      { id: fabricId },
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

export const getSingleFabric: RequestHandler = async (req, res) => {
  const { fabricId } = req.params;
  try {
    const fabric = await Fabric.findOne({ id: fabricId });

    if (!fabric) {
      return res
        .status(HttpStatusCode.NotFound)
        .json({ success: false, message: "Fabric not found" });
    }

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Fabric retrieved successfully",
      result: fabric,
    });
  } catch (error: any) {
    return res.status(HttpStatusCode.InternalServerError).json({
      success: false,
      message: "Failed to retrieve Fabric",
      error: error.message,
    });
  }
};

export const adminDeleteFabric: RequestHandler = async (req, res) => {
  const { fabricId } = req.params;
  const { tokenPayload } = req.body;
  try {
    // Check if the product with the specified ID exists
    const product = await Fabric.findOne({ id: fabricId });

    if (!product) {
      return res.status(404).json({ message: "Fabric not found" });
    }

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Delete Fabric",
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
