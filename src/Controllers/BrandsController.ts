import { HttpStatusCode } from "axios";
import { RequestHandler } from "express";
import Brand from "../Models/BrandsModel";
import { RedisClient } from "../Utils/RedisConfig";
import { findBySlugOrPrevious } from "../Utils/TaxonomySync";

export const getAllBrands: RequestHandler = async (req, res) => {
  try {
    /* const cacheValue = await RedisClient.get("brands");
     if (cacheValue) {
      const actualData = JSON.parse(cacheValue);
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "brands retrieve Successful from cache",
        results: actualData,
      });
    } */
    const brands = await Brand.find()
      .select("id name slug imageUrl banner updatedAt")
      .sort({ name: 1 });

    // await RedisClient.set("brands", JSON.stringify(brands));

    res.status(201).json({
      message: "Brands retrieved successfully",
      results: brands,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get Brands", error: error.message });
  }
};
export const getSingleBrandDetailsByName: RequestHandler = async (req, res) => {
  const { slug } = req.params;
  try {
    // Falls back to an old slug, so a renamed brand's old URL can redirect.
    const productDetails = await findBySlugOrPrevious(Brand, slug);

    if (!productDetails) {
      return res.status(404).json({
        success: false,
        message: "Brand Not Found",
      });
    }

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Brand Details retrieve By slug Successful",
      result: productDetails,
    });
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};
