import { HttpStatusCode } from "axios";
import { RequestHandler } from "express";
import Origin from "../AdminModels/OriginModel";

export const adminGetAllOrigin: RequestHandler = async (req, res) => {
  try {
    const banners = await Origin.find();

    res.status(201).json({
      message: "Origin retrieved successfully",
      results: banners,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add origin", error: error.message });
  }
};

export const getSingleOriginDetailsBySlug: RequestHandler = async (
  req,
  res,
) => {
  const { slug } = req.params;
  try {
    const originDetails = await Origin.findOne({
      slug: slug,
    });

    if (!originDetails) {
      return res.status(404).json({
        success: false,
        message: "Origin Not Found",
      });
    }

    // await RedisClient.set(productName, JSON.stringify(productDetails));

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Origin Details retrieve By slug Successful",
      result: originDetails,
    });
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

export const addNewOrigin: RequestHandler = async (req, res) => {
  const { name } = req.body;
  try {
    const isBannerExist = await Origin.findOne({
      name,
    });

    if (isBannerExist) {
      return res
        .status(201)
        .json({ message: "Origin is already in list with this id" });
    }

    const newBanner = new Origin({
      name,
    });

    await newBanner.save();

    res.status(201).json({
      message: "Origin added successfully",
      result: newBanner,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add origin", error: error.message });
  }
};

export const adminUpdateSingleOrigin: RequestHandler = async (req, res) => {
  const { id } = req.params;
  const updatedData = req.body; // Make sure updatedData is an object containing the fields to update

  try {
    const updateBrandRes = await Origin.findOneAndUpdate(
      { _id: id },
      { $set: updatedData },
      { new: true }
    );

    if (updateBrandRes) {
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "Origin updated successfully",
      });
    } else {
      return res.status(HttpStatusCode.NotFound).json({
        success: false,
        message: "No Origin found with the provided Brand ID",
      });
    }
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

export const adminDeleteOrigin: RequestHandler = async (req, res) => {
  const { id } = req.params;
  try {
    const banner = await Origin.findOneAndDelete({ _id: id });

    if (!banner) {
      return res.status(404).json({ message: "Origin not found" });
    }

    res.status(200).json({
      status: true,
      message: "Origin deleted successfully",
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to delete Origin", error: error.message });
  }
};
