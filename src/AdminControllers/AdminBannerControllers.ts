import { RequestHandler } from "express";
import Banner from "../Models/BannerModel";
// import { RedisClient } from "../Utils/RedisConfig";

export const adminGetAllBanners: RequestHandler = async (req, res) => {
  try {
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

export const addNewBanner: RequestHandler = async (req, res) => {
  try {
    // await RedisClient.del("banners");
    const isBannerExist = await Banner.findOne({
      imageUrl: req.body.imageUrl,
    });

    if (isBannerExist) {
      return res
        .status(201)
        .json({ message: "Blog is already in list with this id" });
    }

    const newBanner = new Banner(req.body);

    await newBanner.save();

    res.status(201).json({
      message: "Banner added successfully",
      result: newBanner,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add banner", error: error.message });
  }
};

export const adminDeleteBanner: RequestHandler = async (req, res) => {
  const { imageUrl } = req.body;
  try {
    const banner = await Banner.findOne({ imageUrl });

    if (!banner) {
      return res.status(404).json({ message: "Banner not found" });
    }

    await banner.remove();

    res.status(200).json({
      status: true,
      message: "Banner deleted successfully",
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to delete Banner", error: error.message });
  }
};
