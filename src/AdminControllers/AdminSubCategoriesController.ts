import { RequestHandler } from "express";
import {
  GetSubCategorySerial,
  IncreaseSubCategorySerial,
} from "../Controllers/SettingsController";
import SubCategory from "../Models/SubCategoriesModel";
// import { RedisClient } from "../Utils/RedisConfig";
import { HttpStatusCode } from "axios";
import { AddNewHistory } from "../Utils/HistoryUtils";

export const addNewSubCategory: RequestHandler = async (req, res) => {
  const initialCategoryNo = await GetSubCategorySerial();

  try {
    const isProductExist = await SubCategory.findOne({
      id: initialCategoryNo,
    });

    if (isProductExist) {
      return res
        .status(201)
        .json({ message: "Sub Category is already in list with this id" });
    }

    // Create a new product instance
    const newCategory = new SubCategory({
      ...req.body,
      id: initialCategoryNo,
    });

    // Save the new product to the database
    await newCategory.save();
    await IncreaseSubCategorySerial();

    const subCategories = await SubCategory.find();

    // await RedisClient.set("sub-categories", JSON.stringify(subCategories));

    res.status(201).json({
      message: "Sub Category added successfully",
      result: newCategory,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add Sub Category", error: error.message });
  }
};

export const getAllSubCategories: RequestHandler = async (req, res) => {
  try {
    /*  const cacheValue = await RedisClient.get("categories");
    if (cacheValue) {
      const actualData = JSON.parse(cacheValue);
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "Categories retrieve Successful from cache",
        results: actualData,
      });
    } */
    const subCategories = await SubCategory.find();

    // await RedisClient.set("sub-categories", JSON.stringify(subCategories));

    res.status(201).json({
      message: "Sub Categories retrieved successfully",
      results: subCategories,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get Sub Categories", error: error.message });
  }
};

export const adminUpdateSingleSubCategory: RequestHandler = async (
  req,
  res
) => {
  const { categoryId } = req.params;
  const updatedData = req.body; // Make sure updatedData is an object containing the fields to update

  try {
    const updateBrandRes = await SubCategory.findOneAndUpdate(
      { id: categoryId },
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

export const adminDeleteSubCategory: RequestHandler = async (req, res) => {
  const { categoryId } = req.params;
  const { tokenPayload } = req.body;
  try {
    // Check if the product with the specified ID exists
    const product = await SubCategory.findOne({ id: categoryId });

    if (!product) {
      return res.status(404).json({ message: "Brand not found" });
    }

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Delete SubCategory",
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
