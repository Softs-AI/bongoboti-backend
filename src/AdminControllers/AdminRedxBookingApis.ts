import axios from "axios";
import { timingSafeEqual } from "crypto";
import { RequestHandler } from "express";
import Courier from "../AdminModels/CourierModel";
import { REDX_BASE_URL } from "../Config";
import Order from "../Models/OrderModel";
import { AddNewHistory } from "../Utils/HistoryUtils";
import { recalculateUserOrderStats } from "../Utils/UserOrderStats";

/**
 * RedX OpenAPI (https://redx.com.bd → Developer APIs).
 *
 * Every call authenticates with the merchant's API token in the
 * `API-ACCESS-TOKEN` header. The token is stored on the courier as `apiKey`
 * and never leaves the server: the admin panel only sends a `courierId`.
 */

const findRedxCourier = async (courierId?: unknown) => {
  if (!courierId) return null;
  return Courier.findOne({ _id: courierId, courierType: "REDX" })
    .select("apiKey apiSecret storeId shopId nickname")
    .lean();
};

const redxClient = (apiToken: string) =>
  axios.create({
    baseURL: REDX_BASE_URL,
    headers: {
      "API-ACCESS-TOKEN": `Bearer ${apiToken}`,
      "Content-Type": "application/json",
    },
    timeout: 20000,
  });

/** Sends a RedX failure back with RedX's own message when it gave one. */
const sendRedxError = (res: any, error: any, fallback: string) => {
  console.error(fallback, error?.response?.data || error?.message || error);
  const data = error?.response?.data;
  return res.status(error?.response?.status || 500).json({
    success: false,
    message:
      data?.message ||
      (typeof data?.error === "string" ? data.error : undefined) ||
      fallback,
    error: data || error?.message,
  });
};

/** Resolves the courier from `courierId` or answers the request. */
const withRedxCourier = async (
  res: any,
  source: Record<string, any>,
) => {
  const { courierId } = source;
  if (!courierId) {
    res.status(400).json({
      success: false,
      message: "courierId is required",
    });
    return null;
  }

  const courier = await findRedxCourier(courierId);
  if (!courier?.apiKey) {
    res.status(404).json({
      success: false,
      message: "RedX courier not found or its API token is missing",
    });
    return null;
  }
  return courier;
};

// Areas rarely change and the full list is large, so it is kept for a while
// per courier rather than fetched every time the booking form opens.
const AREA_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const areaCache = new Map<string, { expiresAt: number; areas: any[] }>();

export const getRedxAreas: RequestHandler = async (req, res) => {
  const { post_code, district_name } = req.query as Record<string, string>;

  try {
    const courier = await withRedxCourier(res, req.query);
    if (!courier) return;

    const isFiltered = Boolean(post_code || district_name);
    const cacheKey = String(courier._id);
    const cached = areaCache.get(cacheKey);
    if (!isFiltered && cached && cached.expiresAt > Date.now()) {
      return res.status(200).json({
        success: true,
        message: "Areas retrieved successfully",
        results: cached.areas,
      });
    }

    const response = await redxClient(courier.apiKey).get("/areas", {
      params: post_code
        ? { post_code }
        : district_name
          ? { district_name }
          : undefined,
    });
    const areas = response?.data?.areas ?? [];

    if (!isFiltered) {
      areaCache.set(cacheKey, {
        expiresAt: Date.now() + AREA_CACHE_TTL_MS,
        areas,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Areas retrieved successfully",
      results: areas,
    });
  } catch (error: any) {
    return sendRedxError(res, error, "Failed to get RedX areas");
  }
};

export const getRedxPickupStores: RequestHandler = async (req, res) => {
  try {
    const courier = await withRedxCourier(res, req.query);
    if (!courier) return;

    const response = await redxClient(courier.apiKey).get("/pickup/stores");

    return res.status(200).json({
      success: true,
      message: "Pickup stores retrieved successfully",
      results: response?.data?.pickup_stores ?? [],
      defaultStoreId: courier.storeId ?? "",
    });
  } catch (error: any) {
    return sendRedxError(res, error, "Failed to get RedX pickup stores");
  }
};

export const calculateRedxCharge: RequestHandler = async (req, res) => {
  const { delivery_area_id, pickup_area_id, cash_collection_amount, weight } =
    req.query as Record<string, string>;

  try {
    const courier = await withRedxCourier(res, req.query);
    if (!courier) return;

    if (!delivery_area_id || !pickup_area_id) {
      return res.status(400).json({
        success: false,
        message: "delivery_area_id and pickup_area_id are required",
      });
    }

    const response = await redxClient(courier.apiKey).get(
      "/charge/charge_calculator",
      {
        params: {
          delivery_area_id,
          pickup_area_id,
          cash_collection_amount: Number(cash_collection_amount) || 0,
          weight: Number(weight) || 500,
        },
      },
    );

    return res.status(200).json({
      success: true,
      message: "Charge calculated successfully",
      result: response.data,
    });
  } catch (error: any) {
    return sendRedxError(res, error, "Failed to calculate RedX charge");
  }
};

export const addNewOrderInRedx: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const {
    customer_name,
    customer_phone,
    delivery_area,
    delivery_area_id,
    customer_address,
    merchant_invoice_id,
    cash_collection_amount,
    parcel_weight,
    instruction,
    value,
    is_closed_box,
    pickup_store_id,
    parcel_details_json,
  } = req.body;

  try {
    const courier = await withRedxCourier(res, req.body);
    if (!courier) return;

    if (
      !customer_name ||
      !customer_phone ||
      !customer_address ||
      !delivery_area ||
      !delivery_area_id ||
      !merchant_invoice_id
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Customer name, phone, address, delivery area and invoice id are required",
      });
    }

    // Look the order up before booking so a typo in the invoice id cannot
    // create a RedX parcel that nothing here points at.
    const order = await Order.findOne({ orderId: merchant_invoice_id });
    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }
    if (order.courierTracking) {
      return res.status(409).json({
        success: false,
        message: `Order is already booked (${order.bookedCourier || "courier"}: ${order.courierTracking})`,
      });
    }

    const pickupStoreId = pickup_store_id || courier.storeId;
    const payload: Record<string, any> = {
      customer_name,
      customer_phone,
      delivery_area,
      delivery_area_id: Number(delivery_area_id),
      customer_address,
      merchant_invoice_id,
      cash_collection_amount: String(Number(cash_collection_amount) || 0),
      parcel_weight: String(Number(parcel_weight) || 500),
      instruction: instruction || "",
      value: String(Number(value) || 0),
      is_closed_box: Boolean(is_closed_box),
    };
    if (pickupStoreId) payload.pickup_store_id = Number(pickupStoreId);
    if (Array.isArray(parcel_details_json) && parcel_details_json.length) {
      payload.parcel_details_json = parcel_details_json.map((item: any) => ({
        name: String(item?.name ?? ""),
        category: String(item?.category ?? ""),
        value: Math.round(Number(item?.value) || 0),
      }));
    }

    const client = redxClient(courier.apiKey);
    const response = await client.post("/parcel", payload);
    const trackingId: string = response?.data?.tracking_id ?? "";

    if (!trackingId) {
      return res.status(502).json({
        success: false,
        message: "RedX did not return a tracking id",
        courierResponse: response?.data,
      });
    }

    // The create call only returns the tracking id; the delivery charge comes
    // from the parcel details. Best-effort: the booking already succeeded.
    let deliveryCharge: number | undefined;
    try {
      const info = await client.get(`/parcel/info/${trackingId}`);
      const charge = Number(info?.data?.parcel?.charge);
      if (Number.isFinite(charge) && charge > 0) deliveryCharge = charge;
    } catch (infoError: any) {
      console.error(
        "RedX parcel info lookup failed",
        infoError?.response?.data || infoError?.message,
      );
    }

    order.bookedCourier = "RedX";
    order.courierTracking = trackingId;
    order.courierTrackingUrl = `https://redx.com.bd/track-parcel/?trackingId=${trackingId}${
      courier.shopId ? `&shopId=${courier.shopId}` : ""
    }`;
    order.orderStatus = "Tracking Id Added";
    if (deliveryCharge !== undefined) order.deliveryCost = deliveryCharge;
    order.trackingHistory.push({
      time: new Date(),
      message: "Parcel booked on RedX",
    });
    await order.save();

    await recalculateUserOrderStats(order.userId);

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Courier Entry",
      descriptions: `Order with order id <strong>${merchant_invoice_id}</strong> booked on RedX Courier`,
    });

    return res.status(200).json({
      success: true,
      message: "Order booked on RedX successfully",
      result: order,
      courierResponse: response.data,
    });
  } catch (error: any) {
    return sendRedxError(res, error, "Failed to book order on RedX");
  }
};

/** Parcel details plus its tracking timeline, for the order details page. */
export const getRedxParcelInfo: RequestHandler = async (req, res) => {
  const { trackingId } = req.params;

  try {
    const courier = await withRedxCourier(res, req.query);
    if (!courier) return;

    const client = redxClient(courier.apiKey);
    const [info, track] = await Promise.all([
      client.get(`/parcel/info/${encodeURIComponent(trackingId)}`),
      client
        .get(`/parcel/track/${encodeURIComponent(trackingId)}`)
        .catch(() => null),
    ]);

    return res.status(200).json({
      success: true,
      message: "Parcel info retrieved successfully",
      result: {
        parcel: info?.data?.parcel ?? null,
        tracking: track?.data?.tracking ?? [],
      },
    });
  } catch (error: any) {
    return sendRedxError(res, error, "Failed to get RedX parcel info");
  }
};

const isSameSecret = (expected?: string, received?: unknown) => {
  if (!expected || typeof received !== "string") return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  return a.length === b.length && timingSafeEqual(a, b);
};

// RedX statuses meaning the parcel has left the shop but is not settled yet.
const REDX_IN_TRANSIT_STATUSES = new Set([
  "ready-for-delivery",
  "delivery-in-progress",
  "agent-hold",
  "agent-area-change",
  "agent-returning",
]);

/**
 * RedX calls this on every parcel status change. Configure the callback URL in
 * the RedX merchant panel (Developer APIs → Webhook) as
 * `{API}/v1/admin/courier-webhooks/redx/<courierId>?token=<courier apiSecret>`;
 * the Couriers page in the admin panel shows it ready to copy.
 *
 * Every event is recorded in the order's tracking history. Only the move from
 * "Tracking Id Added" to "Parcel Sent" is applied automatically: final states
 * (delivered, returned) change stock, customer and affiliate totals, so they
 * stay with the admin status update that already handles all of that.
 */
export const receiveRedxWebhook: RequestHandler = async (req, res) => {
  const { courierId } = req.params;
  const token = req.get("x-webhook-token") ?? req.query.token;

  try {
    const courier = await Courier.findOne({
      _id: courierId,
      courierType: "REDX",
    })
      .select("apiSecret")
      .lean()
      .catch(() => null);

    if (!courier || !isSameSecret(courier.apiSecret, token)) {
      return res
        .status(401)
        .json({ success: false, message: "Invalid webhook token" });
    }

    const {
      tracking_number,
      status,
      message_en,
      invoice_number,
      timestamp,
    } = req.body ?? {};

    if (!tracking_number && !invoice_number) {
      return res
        .status(400)
        .json({ success: false, message: "tracking_number is required" });
    }

    const order = await Order.findOne({
      ...(tracking_number
        ? { courierTracking: tracking_number }
        : { orderId: invoice_number }),
    });

    // Answer 200 anyway: RedX retries failed deliveries, and an unknown parcel
    // will not become known by retrying.
    if (!order) {
      return res
        .status(200)
        .json({ success: true, message: "No matching order; ignored" });
    }

    const historyMessage = `RedX: ${message_en || status || "Status updated"}`;
    const lastEntry = order.trackingHistory[order.trackingHistory.length - 1];
    const isDuplicate = lastEntry?.message === historyMessage;

    if (!isDuplicate) {
      const eventTime = timestamp ? new Date(timestamp) : new Date();
      order.trackingHistory.push({
        time: Number.isNaN(eventTime.getTime()) ? new Date() : eventTime,
        message: historyMessage,
      });
    }

    if (
      REDX_IN_TRANSIT_STATUSES.has(String(status)) &&
      order.orderStatus === "Tracking Id Added"
    ) {
      order.orderStatus = "Parcel Sent";
    }

    await order.save();

    return res.status(200).json({ success: true, message: "Webhook received" });
  } catch (error: any) {
    console.error("RedX webhook error", error?.message || error);
    return res
      .status(500)
      .json({ success: false, message: "Internal server error" });
  }
};
