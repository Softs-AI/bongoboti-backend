import { RequestHandler } from "express";
import Banner from "../Models/BannerModel";
// import { RedisClient } from "../Utils/RedisConfig";
import { HttpStatusCode } from "axios";

export const getAllBanners: RequestHandler = async (req, res) => {
  try {
    /* const cacheValue = await RedisClient.get("banners");
    if (cacheValue) {
      const actualData = JSON.parse(cacheValue);
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "Banners retrieve Successful from cache",
        results: actualData,
      });
    } */
    const banners = await Banner.find();

    // await RedisClient.set("banners", JSON.stringify(banners));

    res.status(201).json({
      message: "Banner retrieved successfully",
      results: banners,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add banner", error: error.message });
  }
};
