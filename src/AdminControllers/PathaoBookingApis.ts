import axios from "axios";
import { RequestHandler } from "express";
import Courier from "../AdminModels/CourierModel";
import { PATHAO_BASE_URL } from "../Config";
import Order from "../Models/OrderModel";
import Users from "../Models/UserModels";
import { AddNewHistory } from "../Utils/HistoryUtils";
import { syncOrderWalletWithStatus } from "../Utils/ReferralWallet";
import { recalculateUserOrderStats } from "../Utils/UserOrderStats";
import { isBengaliText } from "../Utils/isBanglaText";
import { SendMessageToSingleNumber } from "../Utils/SendMessage";

export const generatePathaoTokens: RequestHandler = async (req, res) => {
  const { courierId } = req.query as { courierId?: string };

  try {
    if (!courierId) {
      return res
        .status(400)
        .json({ message: "courierId is required", success: false });
    }

    const courier = await Courier.findOne({ _id: courierId, courierType: "PATHAO" })
      .select("apiKey apiSecret username password")
      .lean();

    if (!courier) {
      return res
        .status(404)
        .json({ message: "Pathao courier not found", success: false });
    }

    if (
      !courier.apiKey ||
      !courier.apiSecret ||
      !courier.username ||
      !courier.password
    ) {
      return res.status(400).json({
        message: "Pathao credentials are incomplete. Edit it in Couriers.",
        success: false,
      });
    }

    const response = await axios.post(
      `${PATHAO_BASE_URL}/aladdin/api/v1/issue-token`,
      {
        client_id: courier.apiKey,
        client_secret: courier.apiSecret,
        username: courier.username,
        password: courier.password,
        grant_type: "password",
      }
    );

    return res.status(200).json({
      message: "Tokens generated successfully",
      result: response.data,
      success: true,
    });
  } catch (err: any) {
    console.error(err?.response?.data || err?.message || err);
    return res.status(err?.response?.status || 500).json({
      message:
        err?.response?.data?.message || "Failed to get Pathao access token",
      success: false,
    });
  }
};

export const getPathaoCities: RequestHandler = async (req, res) => {
  try {
    const response = await axios.get(
      `${PATHAO_BASE_URL}/aladdin/api/v1/city-list`,
      {
        headers: {
          Authorization: `Bearer ${req?.body?.access_token}`,
        },
      }
    );
    // Send the report as a response
    return res.status(200).json({
      message: "Cities retrieved successfully",
      results: response.data.data.data,
      success: true,
    });
  } catch (err: any) {
    // Handle errors
    console.error(err);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const getPathaoZones: RequestHandler = async (req, res) => {
  try {
    const response = await axios.get(
      `${PATHAO_BASE_URL}/aladdin/api/v1/cities/${req.body.city}/zone-list`,
      {
        headers: {
          Authorization: `Bearer ${req?.body?.access_token}`,
        },
      }
    );

    return res.status(200).json({
      message: "Cities retrieved successfully",
      results: response.data.data.data,
      success: true,
    });
  } catch (err: any) {
    console.error(err);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const getPathaoAreas: RequestHandler = async (req, res) => {
  try {
    const response = await axios.get(
      `${PATHAO_BASE_URL}/aladdin/api/v1/zones/${req.body.zone}/area-list`,
      {
        headers: {
          Authorization: `Bearer ${req?.body?.access_token}`,
        },
      }
    );

    return res.status(200).json({
      message: "Cities retrieved successfully",
      results: response.data.data.data,
      success: true,
    });
  } catch (err: any) {
    console.error(err);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const addNewOrderInPathao: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const {
    access_token,
    courierId,
    storeId,
    merchant_order_id,
    recipient_name,
    recipient_phone,
    recipient_address,
    recipient_city,
    recipient_zone,
    recipient_area,
    delivery_type,
    item_type,
    special_instruction,
    item_quantity,
    item_weight,
    amount_to_collect,
    item_description,
  } = req.body;
  const data: any = {
    merchant_order_id,
    recipient_name,
    recipient_phone,
    recipient_address,
    recipient_city,
    recipient_zone,
    recipient_area,
    delivery_type,
    item_type,
    special_instruction,
    item_quantity,
    item_weight,
    amount_to_collect,
    item_description,
    store_id: storeId,
  };

  try {
    if (!courierId || !storeId) {
      return res.status(400).json({
        success: false,
        message: "courierId and storeId are required",
      });
    }

    const response = await axios.post(
      `${PATHAO_BASE_URL}/aladdin/api/v1/orders`,
      data,
      {
        headers: {
          Authorization: `Bearer ${access_token}`,
        },
      }
    );

    // Extract trackingId and delivery cost from Pathao's response
    const { consignment_id, delivery_fee } = response?.data?.data;

    // Step 2: Find the order in your database using merchant_order_id
    const order = await Order.findOne({ orderId: merchant_order_id });
    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    const oldStatus = order.orderStatus;
    const codCost =
      order?.deliveryCharge === 80
        ? Number(order?.dueAmount) * 0.005
        : Number(order?.dueAmount) * 0.01;

    order.courierTracking = consignment_id;
    order.bookedCourier = "Pathao";
    order.deliveryCost = Number(delivery_fee) + Number(codCost);
    order.orderStatus = "Tracking Id Added";
    await order.save();

    await recalculateUserOrderStats(order.userId);

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Courier Entry",
      descriptions: `Order with order id <strong>${merchant_order_id}</strong> booked on Pathao Courier`,
    });

    const messageData = {
      phoneNumber: order?.phoneNumber,
      message: `Hi Dear ${
        isBengaliText(order?.name && order?.name?.split(" ")[0])
          ? "Sir/Maam"
          : order?.name && order?.name?.split(" ")[0]
      }, Your  Order ${
        order?.orderId
      } is confirmed and processed for delivery. Due Amount: ${
        order?.dueAmount
      }. For more, call: 01XXX-XXXXXX. Visit: https://bongoboti.com/`,
      userId: tokenPayload?._id,
    };
    // await SendMessageToSingleNumber(messageData);

    return res.status(200).json({
      message: "Order Updated Successfully",
      result: order,
      success: true,
    });
  } catch (err: any) {
    console.error(err);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const getPathaoOrderStatus: RequestHandler = async (req, res) => {
  try {
    const response = await axios.get(
      `${PATHAO_BASE_URL}/aladdin/api/v1/orders/${req.body.trackingId}/info`,
      {
        headers: {
          Authorization: `Bearer ${req?.body?.access_token}`,
        },
      }
    );

    return res.status(200).json({
      message: "Order Status retrieved successfully",
      result: response.data.data,
      success: true,
    });
  } catch (err: any) {
    console.error(err);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const syncOrderWithPathao: RequestHandler = async (req, res) => {
  const { access_token, orders, tokenPayload } = req.body;
  try {
    const ordersList = [];
    for (const order of orders) {
      const response = await axios.get(
        `${PATHAO_BASE_URL}/aladdin/api/v1/orders/${order.trackingId}/info`,
        {
          headers: {
            Authorization: `Bearer ${access_token}`,
          },
        }
      );
      if (response?.data?.data?.order_status === "Delivered") {
        const orderDetails = await Order.findOneAndUpdate(
          { orderId: order.orderId },
          {
            $set: {
              orderStatus: "Delivered",
            },
            $push: {
              trackingHistory: {
                time: new Date(),
                message: "Order delivered",
              },
            },
          },
          { new: true }
        );
        ordersList.push(orderDetails);
        await AddNewHistory({
          userId: tokenPayload?._id,
          title: "Order Status Update",
          descriptions: `Order Status of order id <strong>${order?.orderId}</strong> updated to <strong>Delivered</strong> by syncing with Pathao`,
        });
        await syncOrderWalletWithStatus(orderDetails);
        await recalculateUserOrderStats(orderDetails?.userId);
      } else if (response?.data?.data?.order_status === "Return") {
        const orderDetails = await Order.findOneAndUpdate(
          { orderId: order.orderId },
          {
            $set: {
              orderStatus: "Delivery Failed",
            },
            $push: {
              trackingHistory: {
                time: new Date(),
                message: "Delivery failed",
              },
            },
          },
          { new: true }
        );
        ordersList.push(orderDetails);
        await AddNewHistory({
          userId: tokenPayload?._id,
          title: "Order Status Update",
          descriptions: `Order Status of order id <strong>${order?.orderId}</strong> updated to <strong>Delivery Failed</strong> by syncing with Pathao`,
        });
        await syncOrderWalletWithStatus(orderDetails);
        await recalculateUserOrderStats(orderDetails?.userId);
      } else if (
        response?.data?.data?.order_status !== "Return" &&
        response?.data?.data?.order_status !== "Delivered" &&
        response?.data?.data?.order_status !== "Pickup Requested"
      ) {
        const orderDetails = await Order.findOneAndUpdate(
          { orderId: order.orderId },
          {
            $set: {
              orderStatus: "Parcel Sent",
            },
            $push: {
              trackingHistory: {
                time: new Date(),
                message: "Parcel sent to courier",
              },
            },
          },
          { new: true }
        );
        ordersList.push(orderDetails);
        await AddNewHistory({
          userId: tokenPayload?._id,
          title: "Order Status Update",
          descriptions: `Order Status of order id <strong>${order?.orderId}</strong> updated to <strong>Parcel Sent</strong> by syncing with Pathao`,
        });
      }
    }

    return res.status(200).json({
      message: "Orders Synced successfully",
      result: ordersList,
      success: true,
    });
  } catch (err: any) {
    console.error(err);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const phoneNumberCheck: RequestHandler = async (req, res) => {
  const { access_token, phoneNumber } = req.body;
  const data: any = {
    phone: phoneNumber,
  };

  try {
    const response = access_token
      ? await axios.post(
          `https://merchant.pathao.com/api/v1/user/success`,
          data,
          {
            headers: {
              Authorization: `Bearer ${access_token}`,
            },
          },
        )
      : { data: { data: null } };

    const allCourierResponse = await axios.post(
      "https://bdcourier.com/api/courier-check",
      { phone: phoneNumber },
      {
        headers: {
          Authorization: `Bearer wBb2DzqiGhwLIo2kyEHFbMHPB1o0WZMQ5AWWtrF1lOrjZhrJG7udRqbAiziO`,
          "Content-Type": "application/json",
        },
      }
    );

    return res.status(200).json({
      message: "Fraud checked Successfully",
      result: access_token ? response.data.data : null,
      allCourierResponse: allCourierResponse.data,
      success: true,
    });
  } catch (err: any) {
    console.error(err);
    res.status(500).json({ message: "Internal server error" });
  }
};
export const addressParser: RequestHandler = async (req, res) => {
  const { access_token, address, phoneNumber } = req.body;
  const addressData: any = {
    address: address,
  };

  const phoneNumberData: any = {
    phone: phoneNumber,
  };

  try {
    const addressResponse = await axios.post(
      `https://merchant.pathao.com/api/v1/address-parser`,
      addressData,
      {
        headers: {
          Authorization: `Bearer ${access_token}`,
        },
      }
    );

    const phoneNumberResponse = await axios.post(
      `https://merchant.pathao.com/api/v1/user/success`,
      phoneNumberData,
      {
        headers: {
          Authorization: `Bearer ${access_token}`,
        },
      }
    );

    return res.status(200).json({
      message: "address parsed Successfully",
      result: addressResponse.data.data,
      successData: phoneNumberResponse.data.data,
      success: true,
    });
  } catch (err: any) {
    console.error(err);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const courierHistoryCheck: RequestHandler = async (req, res) => {
  const { phoneNumber } = req.body;

  if (!phoneNumber) {
    return res
      .status(400)
      .json({ message: "Phone number is required", success: false });
  }

  try {
    const response = await axios.post(
      "https://bdcourier.com/api/courier-check",
      { phone: phoneNumber },
      {
        headers: {
          Authorization: `Bearer wBb2DzqiGhwLIo2kyEHFbMHPB1o0WZMQ5AWWtrF1lOrjZhrJG7udRqbAiziO`,
          "Content-Type": "application/json",
        },
      }
    );

    return res.status(200).json({
      message: "Courier Data Retrieved Successfully",
      result: response.data, // Return only the actual data
      success: true,
    });
  } catch (error: any) {
    return res.status(error.response?.status || 500).json({
      message: error.response?.data?.message || "Internal server error",
      success: false,
    });
  }
};