import { HttpStatusCode } from "axios";
import { RequestHandler } from "express";
import Brand from "../Models/BrandsModel";
// import { RedisClient } from "../Utils/RedisConfig";
import Category from "../Models/CategoriesModel";
import SubCategory from "../Models/SubCategoriesModel";
import { findBySlugOrPrevious } from "../Utils/TaxonomySync";

export const getAllCategories: RequestHandler = async (req, res) => {
  try {
    const { categoryType = "product" } = req.query;
    /*  const cacheValue = await RedisClient.get("categories");
    if (cacheValue) {
      const actualData = JSON.parse(cacheValue);
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "Categories retrieved successfully from cache",
        results: actualData,
      });
    } */

    const categories = await Category.find({ categoryType })
      .select("id name slug imageUrl banner productType productTypeId updatedAt") // Select specific fields
      .sort({ name: 1 })
      .lean();
    // const subCategories = await SubCategory.find().lean();

    // Aggregate subcategories with their respective categories
    /* const categoriesWithSubCategories = categories.map((category: any) => {
      return {
        ...category,
        subCategories: subCategories.filter(
          (sub: any) => sub.categoryId === category.id
        ),
      };
    }); */

    /* await RedisClient.set(
      "categories",
      JSON.stringify(categoriesWithSubCategories)
    ); */

    res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Categories retrieved successfully",
      // results: categoriesWithSubCategories,
      results: categories,
    });
  } catch (error: any) {
    res.status(HttpStatusCode.InternalServerError).json({
      success: false,
      message: "Failed to get categories",
      error: error.message,
    });
  }
};

export const getSingleCategoryDetailsByName: RequestHandler = async (
  req,
  res
) => {
  const { slug } = req.params;
  try {
    // Falls back to an old slug, so a renamed category's old URL can redirect.
    const productDetails = await findBySlugOrPrevious(Category, slug);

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
