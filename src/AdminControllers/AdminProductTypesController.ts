import { RequestHandler } from "express";
// import { RedisClient } from "../Utils/RedisConfig";
import { HttpStatusCode } from "axios";
import Category from "../Models/CategoriesModel";
import ProductType from "../Models/ProductTypeModel";
import { AddNewHistory } from "../Utils/HistoryUtils";
import {
  cleanTaxonomyBody,
  findBySlugOrPrevious,
  syncProductTypeProducts,
} from "../Utils/TaxonomySync";

export const getAllProductTypes: RequestHandler = async (req, res) => {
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

    const productTypes = await ProductType.find({})
      .select("id name slug imageUrl banner updatedAt") // Select specific fields
      .sort({ name: 1 })
      .lean();

    /* await RedisClient.set(
      "categories",
      JSON.stringify(categoriesWithSubCategories)
    ); */

    res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Product Types retrieved successfully",
      results: productTypes,
    });
  } catch (error: any) {
    res.status(HttpStatusCode.InternalServerError).json({
      success: false,
      message: "Failed to get categories",
      error: error.message,
    });
  }
};

export const getSingleProductTypesDetailsByName: RequestHandler = async (
  req,
  res,
) => {
  const { slug } = req.params;
  try {
    const productDetails = await findBySlugOrPrevious(ProductType, slug);

    if (!productDetails) {
      return res.status(404).json({
        success: false,
        message: "Category Not Found",
      });
    }

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Category Details retrieve By slug Successful",
      result: productDetails,
    });
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

export const addNewProductType: RequestHandler = async (req, res) => {
  try {
    const isCategoryExist = await ProductType.findOne({
      name: req.body.name,
    });

    if (isCategoryExist) {
      return res
        .status(201)
        .json({ message: "Product Type is already in list with this id" });
    }

    // Create a new product instance
    cleanTaxonomyBody(req.body);
    const newCategory = new ProductType({
      ...req.body,
    });

    // Save the new product to the database
    await newCategory.save();

    // const categories = await Category.find();

    // await RedisClient.set("categories", JSON.stringify(categories));

    res.status(201).json({
      message: "Product Type added successfully",
      result: newCategory,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add Product Type", error: error.message });
  }
};

export const adminUpdateSingleProductType: RequestHandler = async (
  req,
  res,
) => {
  const { productTypeId } = req.params;
  const { tokenPayload: _ignored, ...updatedData } = cleanTaxonomyBody(req.body);

  try {
    const before = await ProductType.findOne({ _id: productTypeId }).lean();
    const updateBrandRes = await ProductType.findOneAndUpdate(
      { _id: productTypeId },
      { $set: updatedData },
      { new: true },
    );

    if (updateBrandRes) {
      // Move products (and categories) to the type's current slug.
      await syncProductTypeProducts(before, updateBrandRes);
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "Product Type updated successfully",
      });
    } else {
      return res.status(HttpStatusCode.NotFound).json({
        success: false,
        message: "No Product Type found with the provided Product Type ID",
      });
    }
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

export const adminDeleteProductType: RequestHandler = async (req, res) => {
  const { productTypeId } = req.params;
  const { tokenPayload } = req.body;
  try {
    // Check if the product with the specified ID exists
    const product = await ProductType.findOne({ _id: productTypeId });

    if (!product) {
      return res.status(404).json({ message: "Product Type not found" });
    }

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Delete Product Type",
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

export const getAllProductTypesWithCategories: RequestHandler = async (
  req,
  res,
) => {
  try {
    // 1️⃣ Get all product types
    const productTypes = await ProductType.find({})
      .select("_id name slug imageUrl banner")
      .sort({ name: 1 })
      .lean();

    // 2️⃣ Get all categories
    const categories = await Category.find({})
      .select("_id name slug imageUrl productType")
      .lean();

    // 3️⃣ Group categories by productType
    const groupedData = productTypes.map((type: any) => {
      const filteredCategories = categories.filter(
        (cat: any) => cat.productType?.toString() === type._id.toString(),
      );

      return {
        id: type._id,
        name: type.name,
        slug: type.slug,
        imageUrl: type.imageUrl,
        banner: type.banner,
        categories: filteredCategories,
      };
    });

    res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Product Types with categories retrieved successfully",
      productTypes: groupedData,
    });
  } catch (error: any) {
    res.status(HttpStatusCode.InternalServerError).json({
      success: false,
      message: "Failed to get product types with categories",
      error: error.message,
    });
  }
};