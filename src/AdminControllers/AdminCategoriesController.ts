import { RequestHandler } from "express";
import {
  GetCategorySerial,
  IncreaseCategorySerial,
} from "../Controllers/SettingsController";
// import { RedisClient } from "../Utils/RedisConfig";
import { HttpStatusCode } from "axios";
import Category from "../Models/CategoriesModel";
import { AddNewHistory } from "../Utils/HistoryUtils";
import { cleanTaxonomyBody, syncCategoryProducts } from "../Utils/TaxonomySync";

export const addNewCategory: RequestHandler = async (req, res) => {
  const initialCategoryNo = await GetCategorySerial();

  try {
    const isCategoryExist = await Category.findOne({
      id: initialCategoryNo,
    });

    if (isCategoryExist) {
      return res
        .status(201)
        .json({ message: "Category is already in list with this id" });
    }

    // Create a new product instance
    cleanTaxonomyBody(req.body);
    const newCategory = new Category({
      ...req.body,
      id: initialCategoryNo,
    });

    // Save the new product to the database
    await newCategory.save();
    await IncreaseCategorySerial();

    // const categories = await Category.find();

    // await RedisClient.set("categories", JSON.stringify(categories));

    res.status(201).json({
      message: "Category added successfully",
      result: newCategory,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add Category", error: error.message });
  }
};

export const adminUpdateSingleCategory: RequestHandler = async (req, res) => {
  const { categoryId } = req.params;
  const { tokenPayload } = req.body;
  const { tokenPayload: _ignored, ...updatedData } = cleanTaxonomyBody(req.body);

  try {
    const before = await Category.findOne({ id: categoryId }).lean();
    const updateBrandRes = await Category.findOneAndUpdate(
      { id: categoryId },
      { $set: updatedData },
      { new: true }
    );

    if (updateBrandRes) {
      // Keep products on the category's current name/slug (see TaxonomySync).
      await syncCategoryProducts(before, updateBrandRes);
      await AddNewHistory({
        userId: tokenPayload?._id,
        title: "Update Category",
        descriptions: `Updated category named with <strong>${req?.body?.name}</strong>`,
      });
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

export const adminDeleteCategory: RequestHandler = async (req, res) => {
  const { categoryId } = req.params;
  const { tokenPayload } = req.body;
  try {
    // Check if the product with the specified ID exists
    const product = await Category.findOne({ id: categoryId });

    if (!product) {
      return res.status(404).json({ message: "Brand not found" });
    }

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Delete Category",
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
