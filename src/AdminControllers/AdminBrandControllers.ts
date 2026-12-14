import { RequestHandler } from "express";
import {
  GetBrandSerial,
  IncreaseBrandSerial,
} from "../Controllers/SettingsController";
import { HttpStatusCode } from "axios";
import { AddNewHistory } from "../Utils/HistoryUtils";
import Brand from "../Models/BrandsModel";
import { cleanTaxonomyBody, syncBrandProducts } from "../Utils/TaxonomySync";

export const addNewBrand: RequestHandler = async (req, res) => {
  const initialBrandNo = await GetBrandSerial();

  try {
    const isBrandExist = await Brand.findOne({
      id: initialBrandNo,
    });

    if (isBrandExist) {
      return res
        .status(201)
        .json({ message: "Brand is already in list with this id" });
    }

    // Create a new Brand instance
    cleanTaxonomyBody(req.body);
    const newBrand = new Brand({
      ...req.body,
      id: initialBrandNo,
    });

    // Save the new Brand to the database
    await newBrand.save();
    await IncreaseBrandSerial();

    res.status(201).json({
      message: "Brand added successfully",
      result: newBrand,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add brand", error: error.message });
  }
};

export const adminUpdateSingleBrand: RequestHandler = async (req, res) => {
  const { brandId } = req.params;
  const { tokenPayload } = req.body;
  const { tokenPayload: _ignored, ...updatedData } = cleanTaxonomyBody(req.body);

  try {
    const before = await Brand.findOne({ id: brandId }).lean();
    const updateBrandRes = await Brand.findOneAndUpdate(
      { id: brandId },
      { $set: updatedData },
      { new: true }
    );

    if (updateBrandRes) {
      // Keep products on the brand's current name/slug (see TaxonomySync).
      await syncBrandProducts(before, updateBrandRes);
      await AddNewHistory({
        userId: tokenPayload?._id,
        title: "Update Brand",
        descriptions: `Updated brand named with <strong>${req?.body?.name}</strong>`,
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

export const adminDeleteDelete: RequestHandler = async (req, res) => {
  const { brandId } = req.params;
  const { tokenPayload } = req.body;
  try {
    // Check if the product with the specified ID exists
    const product = await Brand.findOne({ id: brandId });

    if (!product) {
      return res.status(404).json({ message: "Brand not found" });
    }

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Delete Brand",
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
