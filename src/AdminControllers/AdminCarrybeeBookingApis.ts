import axios from "axios";
import { timingSafeEqual } from "crypto";
import { RequestHandler } from "express";
import Courier from "../AdminModels/CourierModel";
import { CARRYBEE_BASE_URL } from "../Config";
import Order from "../Models/OrderModel";
import { AddNewHistory } from "../Utils/HistoryUtils";
import { recalculateUserOrderStats } from "../Utils/UserOrderStats";

/**
 * Carrybee Developers' API v2 (https://developers.carrybee.com).
 *
 * Every call authenticates with three per-merchant values sent as headers:
 * `Client-ID` (stored as `apiKey`), `Client-Secret` (`apiSecret`) and
 * `Client-Context` (`clientContext`). They never leave the server: the admin
 * panel only sends a `courierId`. Built the same way as the RedX integration
 * (`AdminRedxBookingApis`) so the two behave alike.
 *
 * Responses are `{ error, message, data }`; failures are `{ error: true,
 * message, causes? }`, where `causes` holds per-field validation problems.
 */

const CARRYBEE_TRACKING_URL = "https://merchant.carrybee.com/order-track";

const findCarrybeeCourier = async (courierId?: unknown) => {
  if (!courierId) return null;
  return Courier.findOne({ _id: courierId, courierType: "CARRYBEE" })
    .select("apiKey apiSecret clientContext storeId nickname")
    .lean();
};

const carrybeeClient = (courier: {
  apiKey: string;
  apiSecret: string;
  clientContext?: string;
}) =>
  axios.create({
    baseURL: CARRYBEE_BASE_URL,
    headers: {
      "Client-ID": courier.apiKey,
      "Client-Secret": courier.apiSecret,
      "Client-Context": courier.clientContext ?? "",
      "Content-Type": "application/json",
    },
    timeout: 20000,
  });

/**
 * Carrybee's message, plus the first field problem when it sent `causes`
 * ("recipient_phone: required"), so the merchant knows what to fix.
 */
const describeCarrybeeError = (data: any, fallback: string) => {
  const message: string =
    (typeof data?.message === "string" && data.message) || fallback;
  const causes = data?.causes;
  if (causes && typeof causes === "object") {
    const [field, problems] = Object.entries(causes)[0] ?? [];
    const type = Array.isArray(problems) ? (problems[0] as any)?.type : undefined;
    if (field) {
      return `${message}: ${String(field).replace(/^\d+\./, "")}${type ? ` (${type})` : ""}`;
    }
  }
  return message;
};

const sendCarrybeeError = (res: any, error: any, fallback: string) => {
  console.error(fallback, error?.response?.data || error?.message || error);
  const data = error?.response?.data;
  return res.status(error?.response?.status || 500).json({
    success: false,
    message: describeCarrybeeError(data, fallback),
    error: data || error?.message,
  });
};

/** Resolves the courier from `courierId` or answers the request. */
const withCarrybeeCourier = async (res: any, source: Record<string, any>) => {
  const { courierId } = source;
  if (!courierId) {
    res.status(400).json({
      success: false,
      message: "courierId is required",
    });
    return null;
  }

  const courier = await findCarrybeeCourier(courierId);
  if (!courier?.apiKey || !courier?.apiSecret || !courier?.clientContext) {
    res.status(404).json({
      success: false,
      message:
        "Carrybee courier not found, or its Client ID, Client Secret or Client Context is missing",
    });
    return null;
  }
  return courier;
};

/* -------------------------------------------------------------------------- */
/*  Locations                                                                 */
/* -------------------------------------------------------------------------- */

// Cities, zones and areas rarely change; keep them a while per courier rather
// than asking Carrybee every time the booking form opens.
const LOCATION_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const locationCache = new Map<string, { expiresAt: number; value: any[] }>();

const cachedList = async (
  key: string,
  load: () => Promise<any[]>,
): Promise<any[]> => {
  const hit = locationCache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  const value = await load();
  locationCache.set(key, { expiresAt: Date.now() + LOCATION_CACHE_TTL_MS, value });
  return value;
};

export const getCarrybeeCities: RequestHandler = async (req, res) => {
  try {
    const courier = await withCarrybeeCourier(res, req.query);
    if (!courier) return;

    const cities = await cachedList(`${courier._id}:cities`, async () => {
      const response = await carrybeeClient(courier).get("/api/v2/cities");
      return response?.data?.data?.cities ?? [];
    });

    return res
      .status(200)
      .json({ success: true, message: "Cities retrieved", results: cities });
  } catch (error: any) {
    return sendCarrybeeError(res, error, "Failed to get Carrybee cities");
  }
};

export const getCarrybeeZones: RequestHandler = async (req, res) => {
  const cityId = Number(req.params.cityId);
  try {
    const courier = await withCarrybeeCourier(res, req.query);
    if (!courier) return;
    if (!Number.isInteger(cityId) || cityId <= 0) {
      return res.status(400).json({ success: false, message: "A valid city is required" });
    }

    const zones = await cachedList(`${courier._id}:zones:${cityId}`, async () => {
      const response = await carrybeeClient(courier).get(
        `/api/v2/cities/${cityId}/zones`,
      );
      return response?.data?.data?.zones ?? [];
    });

    return res
      .status(200)
      .json({ success: true, message: "Zones retrieved", results: zones });
  } catch (error: any) {
    return sendCarrybeeError(res, error, "Failed to get Carrybee zones");
  }
};

export const getCarrybeeAreas: RequestHandler = async (req, res) => {
  const cityId = Number(req.params.cityId);
  const zoneId = Number(req.params.zoneId);
  try {
    const courier = await withCarrybeeCourier(res, req.query);
    if (!courier) return;
    if (!Number.isInteger(cityId) || cityId <= 0 || !Number.isInteger(zoneId) || zoneId <= 0) {
      return res
        .status(400)
        .json({ success: false, message: "A valid city and zone are required" });
    }

    const areas = await cachedList(
      `${courier._id}:areas:${cityId}:${zoneId}`,
      async () => {
        const response = await carrybeeClient(courier).get(
          `/api/v2/cities/${cityId}/zones/${zoneId}/areas`,
        );
        return response?.data?.data?.areas ?? [];
      },
    );

    return res
      .status(200)
      .json({ success: true, message: "Areas retrieved", results: areas });
  } catch (error: any) {
    return sendCarrybeeError(res, error, "Failed to get Carrybee areas");
  }
};

/** Type-ahead over areas, zones and cities (Carrybee wants ≥ 3 characters). */
export const searchCarrybeeAreas: RequestHandler = async (req, res) => {
  const search = String(req.query.search ?? "").trim();
  try {
    const courier = await withCarrybeeCourier(res, req.query);
    if (!courier) return;
    if (search.length < 3) {
      return res.status(200).json({ success: true, message: "Type 3+ characters", results: [] });
    }

    const response = await carrybeeClient(courier).get("/api/v2/area-suggestion", {
      params: { search },
    });

    return res.status(200).json({
      success: true,
      message: "Suggestions retrieved",
      results: response?.data?.data?.items ?? [],
    });
  } catch (error: any) {
    return sendCarrybeeError(res, error, "Failed to search Carrybee areas");
  }
};

/** City and zone guessed from a written address (Carrybee wants ≥ 10 chars). */
export const resolveCarrybeeAddress: RequestHandler = async (req, res) => {
  const query = String(req.body?.query ?? "").trim();
  try {
    const courier = await withCarrybeeCourier(res, req.body);
    if (!courier) return;
    if (query.length < 10) {
      return res.status(400).json({
        success: false,
        message: "The address must be at least 10 characters",
      });
    }

    const response = await carrybeeClient(courier).post("/api/v2/address-details", {
      query,
    });

    return res.status(200).json({
      success: true,
      message: "Address resolved",
      result: response?.data?.data ?? null,
    });
  } catch (error: any) {
    return sendCarrybeeError(res, error, "Could not resolve the address on Carrybee");
  }
};

export const getCarrybeeStores: RequestHandler = async (req, res) => {
  try {
    const courier = await withCarrybeeCourier(res, req.query);
    if (!courier) return;

    const response = await carrybeeClient(courier).get("/api/v2/stores");

    return res.status(200).json({
      success: true,
      message: "Stores retrieved",
      results: response?.data?.data?.stores ?? [],
      defaultStoreId: courier.storeId ?? "",
    });
  } catch (error: any) {
    return sendCarrybeeError(res, error, "Failed to get Carrybee stores");
  }
};

/* -------------------------------------------------------------------------- */
/*  Booking                                                                   */
/* -------------------------------------------------------------------------- */

const clip = (value: unknown, max: number) =>
  String(value ?? "").trim().slice(0, max);

/** Carrybee expects a local 11-digit number (01XXXXXXXXX). */
const toLocalPhone = (value: unknown) => {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.startsWith("880")) digits = digits.slice(2);
  else if (digits.startsWith("88")) digits = digits.slice(2);
  return digits;
};

const positiveInt = (value: unknown) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

export const addNewOrderInCarrybee: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const {
    merchant_order_id,
    store_id,
    recipient_name,
    recipient_phone,
    recipient_secondary_phone,
    recipient_address,
    city_id,
    zone_id,
    area_id,
    delivery_type,
    product_type,
    item_weight,
    item_quantity,
    collectable_amount,
    product_description,
    special_instruction,
    is_closed_box,
  } = req.body;

  try {
    const courier = await withCarrybeeCourier(res, req.body);
    if (!courier) return;

    const phone = toLocalPhone(recipient_phone);
    const address = clip(recipient_address, 200);
    const name = clip(recipient_name, 99);
    const weight = positiveInt(item_weight);
    const storeId = String(store_id || courier.storeId || "").trim();
    const cod = Math.trunc(Number(collectable_amount) || 0);

    // Carrybee's own limits, checked here so the merchant gets one clear
    // message instead of a validation error to decode.
    const problems = [
      !merchant_order_id ? "order id" : null,
      !storeId ? "pickup store" : null,
      name.length < 2 ? "recipient name (2+ characters)" : null,
      !/^01\d{9}$/.test(phone) ? "a valid 11-digit phone (01XXXXXXXXX)" : null,
      address.length < 10 ? "an address of at least 10 characters" : null,
      !weight || weight > 25000 ? "weight in grams (1–25000)" : null,
      cod < 0 || cod > 100000 ? "COD amount between 0 and 100000" : null,
    ].filter(Boolean);
    if (problems.length) {
      return res.status(400).json({
        success: false,
        message: `Please provide: ${problems.join(", ")}`,
      });
    }

    // Look the order up before booking so a typo in the order id cannot create
    // a Carrybee parcel that nothing here points at.
    const order = await Order.findOne({ orderId: merchant_order_id });
    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }
    if (order.courierTracking) {
      return res.status(409).json({
        success: false,
        message: `Order is already booked (${order.bookedCourier || "courier"}: ${order.courierTracking})`,
      });
    }

    const client = carrybeeClient(courier);

    // City and zone are optional to Carrybee, but a parcel without them is
    // routed by guesswork. When the form did not pick them, ask Carrybee to
    // read them off the address — best effort, the booking goes on without.
    let cityId = positiveInt(city_id);
    let zoneId = positiveInt(zone_id);
    if (!cityId || !zoneId) {
      try {
        const resolved = await client.post("/api/v2/address-details", { query: address });
        cityId = cityId ?? positiveInt(resolved?.data?.data?.city_id);
        zoneId = zoneId ?? positiveInt(resolved?.data?.data?.zone_id);
      } catch (resolveError: any) {
        console.error(
          "Carrybee address lookup failed",
          resolveError?.response?.data || resolveError?.message,
        );
      }
    }

    const payload: Record<string, any> = {
      store_id: storeId,
      merchant_order_id: clip(merchant_order_id, 49),
      delivery_type: Number(delivery_type) === 2 ? 2 : 1,
      product_type: [1, 2, 3].includes(Number(product_type)) ? Number(product_type) : 1,
      recipient_phone: phone,
      recipient_name: name,
      recipient_address: address,
      item_weight: weight,
      collectable_amount: cod,
      is_closed_box: Boolean(is_closed_box),
    };
    const secondary = toLocalPhone(recipient_secondary_phone);
    if (/^01\d{9}$/.test(secondary) && secondary !== phone) {
      payload.recipient_secondary_phone = secondary;
    }
    if (cityId) payload.city_id = cityId;
    if (zoneId) payload.zone_id = zoneId;
    const areaId = positiveInt(area_id);
    if (areaId) payload.area_id = areaId;
    const quantity = positiveInt(item_quantity);
    if (quantity) payload.item_quantity = Math.min(quantity, 200);
    const description = clip(product_description, 254);
    if (description) payload.product_description = description;
    const instruction = clip(special_instruction, 254);
    if (instruction) payload.special_instruction = instruction;

    const response = await client.post("/api/v2/orders", payload);
    const created = response?.data?.data?.order ?? {};
    const consignmentId: string = created?.consignment_id ?? "";

    if (!consignmentId) {
      return res.status(502).json({
        success: false,
        message: "Carrybee did not return a consignment id",
        courierResponse: response?.data,
      });
    }

    const deliveryFee = Number(created?.delivery_fee);

    order.bookedCourier = "Carrybee";
    order.courierTracking = consignmentId;
    order.courierTrackingUrl = `${CARRYBEE_TRACKING_URL}/${encodeURIComponent(consignmentId)}`;
    order.orderStatus = "Tracking Id Added";
    if (Number.isFinite(deliveryFee) && deliveryFee > 0) order.deliveryCost = deliveryFee;
    order.trackingHistory.push({
      time: new Date(),
      message: "Parcel booked on Carrybee",
    });
    await order.save();

    await recalculateUserOrderStats(order.userId);

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Courier Entry",
      descriptions: `Order with order id <strong>${merchant_order_id}</strong> booked on Carrybee Courier`,
    });

    return res.status(200).json({
      success: true,
      message: "Order booked on Carrybee successfully",
      result: order,
      courierResponse: response.data,
    });
  } catch (error: any) {
    return sendCarrybeeError(res, error, "Failed to book order on Carrybee");
  }
};

/** Parcel status and money details, for the order details page. */
export const getCarrybeeParcelInfo: RequestHandler = async (req, res) => {
  const { consignmentId } = req.params;
  try {
    const courier = await withCarrybeeCourier(res, req.query);
    if (!courier) return;

    const response = await carrybeeClient(courier).get(
      `/api/v2/orders/${encodeURIComponent(consignmentId)}/details`,
    );

    return res.status(200).json({
      success: true,
      message: "Parcel info retrieved successfully",
      result: response?.data?.data ?? null,
    });
  } catch (error: any) {
    return sendCarrybeeError(res, error, "Failed to get Carrybee parcel info");
  }
};

/* -------------------------------------------------------------------------- */
/*  Webhook                                                                   */
/* -------------------------------------------------------------------------- */

const SECRET_HEADER = "X-CB-Webhook-Integration-Header";

const isSameSecret = (expected?: string, received?: unknown) => {
  if (!expected || typeof received !== "string") return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** Carrybee events meaning the parcel has left the shop but is not settled. */
const CARRYBEE_IN_TRANSIT_EVENTS = new Set([
  "order.picked",
  "order.at-the-sorting-hub",
  "order.on-the-way-to-central-warehouse",
  "order.at-central-warehouse",
  "order.in-transit",
  "order.received-at-last-mile-hub",
  "order.assigned-for-delivery",
  "order.delivery-on-hold",
]);

/** "order.received-at-last-mile-hub" → "Received at last mile hub". */
const describeEvent = (event: string) => {
  const words = event.replace(/^order\./, "").replace(/-/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Status updated";
};

/**
 * Carrybee calls this on every parcel status change. Set the URL on Carrybee's
 * Webhook Integration page as `{API}/v1/admin/courier-webhooks/carrybee/<courierId>`
 * with the courier's webhook secret; the Couriers page shows both.
 *
 * Carrybee sends the secret in `X-CB-Webhook-Integration-Header` and expects it
 * echoed back with status 202 — that is how it accepts the integration.
 *
 * Like RedX: every event goes into the order's tracking history, and only the
 * move from "Tracking Id Added" to "Parcel Sent" is applied automatically.
 * Final states (delivered, returned) change stock, customer and affiliate
 * totals, so they stay with the admin status update that handles all of that.
 */
export const receiveCarrybeeWebhook: RequestHandler = async (req, res) => {
  const { courierId } = req.params;
  const secret = req.get(SECRET_HEADER);

  try {
    const courier = await Courier.findOne({ _id: courierId, courierType: "CARRYBEE" })
      .select("webhookSecret")
      .lean()
      .catch(() => null);

    if (!courier || !isSameSecret(courier.webhookSecret, secret)) {
      return res.status(401).json({ success: false, message: "Invalid webhook secret" });
    }

    // Carrybee checks the echo on every call, the integration test included.
    res.set(SECRET_HEADER, courier.webhookSecret);

    const body = req.body ?? {};
    const event = String(body.event ?? "");
    const consignmentId = body.consignment_id ? String(body.consignment_id) : "";
    const merchantOrderId = body.merchant_order_id ? String(body.merchant_order_id) : "";

    // The integration check, or an event about no particular parcel.
    if (!consignmentId && !merchantOrderId) {
      return res.status(202).json({ success: true, message: "Webhook accepted" });
    }

    const order = await Order.findOne({
      ...(consignmentId
        ? { courierTracking: consignmentId }
        : { orderId: merchantOrderId }),
    });

    // Accept anyway: an unknown parcel will not become known by retrying.
    if (!order) {
      return res.status(202).json({ success: true, message: "No matching order; ignored" });
    }

    const details = [
      body.reason && String(body.reason).trim(),
      body.agent_name ? `agent ${body.agent_name}${body.agent_phone ? ` (${body.agent_phone})` : ""}` : "",
      body.collected_amount !== undefined ? `collected ৳${body.collected_amount}` : "",
    ].filter(Boolean);
    const historyMessage = `Carrybee: ${describeEvent(event)}${details.length ? ` — ${details.join(", ")}` : ""}`;

    const lastEntry = order.trackingHistory[order.trackingHistory.length - 1];
    if (lastEntry?.message !== historyMessage) {
      const eventTime = body.timestamptz ? new Date(body.timestamptz) : new Date();
      order.trackingHistory.push({
        time: Number.isNaN(eventTime.getTime()) ? new Date() : eventTime,
        message: historyMessage,
      });
    }

    // Carrybee's delivery fee can change after booking (weight re-measured).
    const deliveryFee = Number(body.delivery_fee);
    if (event === "order.updated" && Number.isFinite(deliveryFee) && deliveryFee > 0) {
      order.deliveryCost = deliveryFee;
    }

    if (CARRYBEE_IN_TRANSIT_EVENTS.has(event) && order.orderStatus === "Tracking Id Added") {
      order.orderStatus = "Parcel Sent";
    }

    await order.save();

    return res.status(202).json({ success: true, message: "Webhook received" });
  } catch (error: any) {
    console.error("Carrybee webhook error", error?.message || error);
    return res.status(500).json({ success: false, message: "Internal server error" });
  }
};
