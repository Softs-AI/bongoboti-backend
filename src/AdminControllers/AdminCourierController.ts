import { RequestHandler } from "express";
import Courier from "../AdminModels/CourierModel";
import { AddNewHistory } from "../Utils/HistoryUtils";
import { HttpStatusCode } from "axios";
import crypto from "crypto";

/** Only the Integration page, open to these roles, needs the saved credentials. */
const CREDENTIAL_ROLES = ["super-admin", "admin"];
const CREDENTIAL_FIELDS =
  "-apiKey -apiSecret -username -password -clientContext -webhookSecret";

export const getAllCouriers: RequestHandler = async (req, res) => {
  try {
    const couriers = await Courier.find({})
      .select(CREDENTIAL_ROLES.includes(req.body?.user?.role) ? "" : CREDENTIAL_FIELDS)
      .sort({ nickname: 1 });

    res.status(200).json({
      message: "Couriers retrieved successfully",
      results: couriers,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get couriers", error: error.message });
  }
};

export const addNewCourier: RequestHandler = async (req, res) => {
  try {
    // RedX has no API secret; the field instead holds the token RedX must
    // send back on webhook calls (see `receiveRedxWebhook`).
    if (req.body?.courierType === "REDX" && !req.body?.apiSecret) {
      req.body.apiSecret = crypto.randomBytes(24).toString("hex");
    }

    // Carrybee signs each webhook with a shared secret; make one if the form
    // did not bring Carrybee's own.
    if (req.body?.courierType === "CARRYBEE" && !req.body?.webhookSecret) {
      req.body.webhookSecret = crypto.randomBytes(24).toString("hex");
    }

    // Create the courier
    const { tokenPayload: _ignored, ...courierData } = req.body;
    const newCourier = new Courier(courierData);

    await newCourier.save();

    res.status(201).json({
      message: "Courier added successfully",
      result: newCourier,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add Courier", error: error.message });
  }
};

export const adminUpdateSingleCourier: RequestHandler = async (req, res) => {
  const { courierId } = req.params;
  const { tokenPayload: _ignored, _id: _id, ...updatedData } = req.body;
  // A blank webhook secret on edit means "keep the current one" — clearing it
  // would make every Carrybee webhook fail verification.
  if (updatedData && !updatedData.webhookSecret) delete updatedData.webhookSecret;

  try {
    const updateCourierRes = await Courier.findOneAndUpdate(
      { _id: courierId },
      { $set: updatedData },
      { new: true }
    );

    if (updateCourierRes) {
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "Courier updated successfully",
        result: updateCourierRes,
      });
    } else {
      return res.status(HttpStatusCode.NotFound).json({
        success: false,
        message: "No Courier found with the provided Courier ID",
      });
    }
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

export const adminDeleteCourier: RequestHandler = async (req, res) => {
  const { courierId } = req.params;
    const { tokenPayload } = req.body;
  try {
    
    const courier = await Courier.findOne({ _id: courierId });

    if (!courier) {
      return res.status(404).json({ message: "Courier not found" });
    }

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Delete Courier",
      descriptions: `<strong>${courier?.nickname}</strong> Deleted from list`,
    });

    
    await courier.deleteOne();

    res.status(200).json({
      status: true,
      message: "Courier deleted successfully",
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to delete Courier", error: error.message });
  }
};
