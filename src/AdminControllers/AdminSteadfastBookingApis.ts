import axios from "axios";
import { RequestHandler } from "express";
import Courier from "../AdminModels/CourierModel";
import { STEADFAST_BASE_URL } from "../Config";
import Order from "../Models/OrderModel";
import { AddNewHistory } from "../Utils/HistoryUtils";
import { recalculateUserOrderStats } from "../Utils/UserOrderStats";

export const addNewOrderInSteadfast: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const {
    invoice,
    recipient_name,
    recipient_phone,
    alternative_phone,
    recipient_email,
    recipient_address,
    cod_amount,
    note,
    item_description,
    total_lot,
    delivery_type,
    courierId,
  } = req.body;

  try {
    if (!courierId) {
      return res.status(400).json({
        success: false,
        message: "courierId is required",
      });
    }

    const courier = await Courier.findOne({
      _id: courierId,
      courierType: "STEADFAST",
    })
      .select("apiKey apiSecret courierType nickname")
      .lean();

    if (!courier) {
      return res.status(404).json({
        success: false,
        message: "Steadfast courier not found",
      });
    }

    const payload = {
      invoice,
      recipient_name,
      recipient_phone,
      alternative_phone,
      recipient_email,
      recipient_address,
      cod_amount,
      note,
      item_description,
      total_lot,
      delivery_type,
    };

    const response = await axios.post(
      `${STEADFAST_BASE_URL}/create_order`,
      payload,
      {
        headers: {
          "Content-Type": "application/json",
          "Api-Key": courier.apiKey,
          "Secret-Key": courier.apiSecret,
        },
      },
    );

    const order = await Order.findOne({ orderId: invoice });

    if (!order) {
      return res.status(200).json({
        message: "Order booked on Steadfast but local order was not found",
        success: true,
        courierResponse: response.data,
      });
    }


    const steadfastResult = response?.data?.data ?? response?.data;
    const trackingId =
      steadfastResult?.tracking_code ??
      steadfastResult?.consignment?.tracking_code ??
      steadfastResult?.consignment_id ??
      steadfastResult?.invoice ??
      "";

    if (trackingId) {
      order.courierTracking = trackingId;
    }
    order.bookedCourier = "Steadfast";
    order.orderStatus = "Tracking Id Added";
    await order.save();

    await recalculateUserOrderStats(order.userId);

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Courier Entry",
      descriptions: `Order with order id <strong>${invoice}</strong> booked on Steadfast Courier`,
    });

    return res.status(200).json({
      message: "Order booked on Steadfast successfully",
      result: order,
      courierResponse: response.data,
      success: true,
    });
  } catch (error: any) {
    console.error("Steadfast booking error:", error?.response?.data || error);
    return res.status(error?.response?.status || 500).json({
      success: false,
      message:
        error?.response?.data?.message || "Failed to book order on Steadfast",
      error: error?.response?.data || error?.message || error,
    });
  }
};
