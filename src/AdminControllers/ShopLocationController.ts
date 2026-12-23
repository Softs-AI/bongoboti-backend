import { RequestHandler } from "express";
import ShopLocation from "../AdminModels/ShopLocationModel";
import { AddNewHistory } from "../Utils/HistoryUtils";

const readFields = (body: any) => {
  const { branchName, address, imageUrl, mapLink } = body;
  return { branchName, address, imageUrl, mapLink };
};

const fail = (res: any, error: any, message: string) =>
  res
    .status(error?.name === "ValidationError" ? 400 : 500)
    .json({ message, error: error?.message, status: false });

export const getAllShopLocations: RequestHandler = async (req, res) => {
  try {
    const results = await ShopLocation.find().sort({ createdAt: -1 });
    return res.status(200).json({
      message: "Store locations retrieved successfully",
      results,
      status: true,
    });
  } catch (error) {
    return fail(res, error, "Failed to get store locations");
  }
};

export const addShopLocation: RequestHandler = async (req, res) => {
  try {
    const result = await ShopLocation.create(readFields(req.body));
    await AddNewHistory({
      userId: req.body.tokenPayload?._id,
      title: "Add Store Location",
      descriptions: `<strong>${result.branchName}</strong> added to store locations`,
    });
    return res.status(201).json({
      message: "Store location added successfully",
      result,
      status: true,
    });
  } catch (error) {
    return fail(res, error, "Failed to add the store location");
  }
};

export const updateShopLocation: RequestHandler = async (req, res) => {
  try {
    const result = await ShopLocation.findByIdAndUpdate(
      req.params.id,
      { $set: readFields(req.body) },
      { new: true, runValidators: true }
    );
    if (!result) {
      return res
        .status(404)
        .json({ message: "Store location not found", status: false });
    }
    return res.status(200).json({
      message: "Store location updated successfully",
      result,
      status: true,
    });
  } catch (error) {
    return fail(res, error, "Failed to update the store location");
  }
};

export const deleteShopLocation: RequestHandler = async (req, res) => {
  try {
    const deleted = await ShopLocation.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res
        .status(404)
        .json({ message: "Store location not found", status: false });
    }
    await AddNewHistory({
      userId: req.body.tokenPayload?._id,
      title: "Delete Store Location",
      descriptions: `<strong>${deleted.branchName}</strong> deleted from store locations`,
    });
    return res.status(200).json({
      message: "Store location deleted successfully",
      status: true,
    });
  } catch (error) {
    return fail(res, error, "Failed to delete the store location");
  }
};
