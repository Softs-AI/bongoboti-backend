import axios from "axios";
import { RequestHandler } from "express";
import { POS_BASE_URL, POS_SHOP_ID } from "../Config";
import Order from "../Models/OrderModel";
import CouponOrder from "../Models/CouponOrderModel";
import AffiliateUsers from "../AdminModels/AffiliateUserModel";
import { handleAffiliateEarnings } from "../Utils/AffiliateUtils";
import { AddNewHistory } from "../Utils/HistoryUtils";
import Users from "../Models/UserModels";
import { createDraftOrderInRetailPilot } from "../workers/orderPostProcessing";
import Payment from "../Models/PaymentModel";
import {
  syncOrderWalletWithStatus,
} from "../Utils/ReferralWallet";
import { recalculateUserOrderStats } from "../Utils/UserOrderStats";

export const submitOrderToPos: RequestHandler = async (req, res) => {
  const { orderId, tokenPayload } = req.body;

  try {
    const orderDetails = await Order.findOne({ orderId });

    if (!orderDetails) {
      return res.status(404).json({
        message: "Order not found",
        status: false,
      });
    }

    await createDraftOrderInRetailPilot({
      userDetails: {
        name: orderDetails?.name,
        mobileNumber: orderDetails?.phoneNumber,
      },
      reqBody: {
        name: orderDetails?.name,
        phoneNumber: orderDetails?.phoneNumber,
        deliveryAddress: orderDetails?.deliveryAddress,
        notes: orderDetails?.notes,
        couponDiscount: orderDetails?.couponDiscount ?? 0,
      },
      products: orderDetails?.products ?? [],
      deliveryCharge: orderDetails?.deliveryCharge ?? 0,
      discount: orderDetails?.discount ?? 0,
      orderId,
      offerDiscount: orderDetails?.offerDiscount ?? 0,
    });

    await Order.updateOne(
      { orderId },
      {
        $set: {
          orderStatus: "Submitted To POS",
          isSentToPos: true,
        },
      },
    );
    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Submit Order To POS",
      descriptions: `Order ${orderId} submitted to POS successfully`,
    });

    res.status(200).json({
      message: "Order sent to POS successfully",
      status: true,
    });
  } catch (error) {
    res.status(500).json({
      message: "Failed to send order to POS",
      error: error,
    });
  }
};

// Order-lifecycle statuses reported via data.newOrderStatus
const orderStatusMap: Record<string, string> = {
  PENDING: "Pending",
  READY_FOR_SHIPMENT: "Ready For Shipment",
  BOOKED: "Booked",
  CANCELLED: "Cancelled",
  COMPLETED: "Completed",
  DELIVERED: "Delivered",
  RETURNED: "Return",
  ON_HOLD: "On Hold",
};

// Courier/shipment-lifecycle statuses reported via data.newShipmentStatus
const shipmentStatusMap: Record<string, string> = {
  BOOKED: "Booked",
  CANCELLED: "Cancelled",
  PICKUP_REQUESTED: "Pickup Requested",
  ASSIGNED_FOR_PICKUP: "Assign For Pickup",
  PICKED: "Parcel Sent",
  PICKUP_FAILED: "Pickup Cancel",
  PICKUP_CANCELLED: "Pickup Cancel",
  AT_THE_SORTING_HUB: "In Courier",
  IN_TRANSIT: "In Courier",
  RECEIVED_AT_LAST_MILE_HUB: "In Courier",
  ASSIGNED_FOR_DELIVERY: "Assign For Delivery",
  DELIVERED: "Delivered",
  PARTIAL_DELIVERY: "Partial Delivery",
  RETURN: "Return",
  DELIVERY_FAILED: "Delivery Failed",
  ON_HOLD: "On Hold",
  PAYMENT_INVOICE: "Tracking Id Added",
  PAID_RETURN: "Paid Return",
  EXCHANGE: "Exchange Parcel",
};

// Draft-order lifecycle statuses reported via data.draftOrder.status
const draftOrderStatusMap: Record<string, string> = {
  CANCELLED: "Cancelled",
};

type PosWebhookScope = "order" | "shipment" | "draftOrder" | "unknown";

const firstDefined = (...values: any[]) =>
  values.find(
    (value) => value !== undefined && value !== null && value !== "",
  ) ?? null;

const normalizeStatus = (value: any) =>
  String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

const asFiniteNumber = (value: any) => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * POS sends several payload shapes on the same endpoint:
 *  - ORDER_*    -> data.order (full snapshot) + data.change
 *  - SHIPMENT_* -> data.shipment + data.order (minimal) + data.change
 *  - DRAFT_ORDER_* -> data.draftOrder
 *  - legacy     -> flat data.newOrderStatus / data.newShipmentStatus
 * `data.change.newStatus` belongs to whichever entity the event is about, so
 * the scope has to be resolved before any status is read off it.
 */
const resolveScope = (eventType: string, data: any): PosWebhookScope => {
  const hasOrder = Boolean(data?.order);
  const hasShipment = Boolean(data?.shipment);
  const hasDraftOrder = Boolean(data?.draftOrder);

  // Legacy flat payload (newOrderStatus / newShipmentStatus side by side):
  // no entity owns the event, so shipment keeps precedence as before.
  if (!hasOrder && !hasShipment && !hasDraftOrder) return "unknown";

  if (hasDraftOrder || eventType.startsWith("DRAFT_ORDER")) return "draftOrder";
  if (eventType.startsWith("SHIPMENT") || eventType.startsWith("COURIER"))
    return "shipment";
  if (eventType.startsWith("ORDER")) return "order";
  return hasShipment ? "shipment" : "order";
};

export const parsePosWebhook = (body: any) => {
  const data = body?.data ?? {};
  const eventType = normalizeStatus(
    body?.webhookEvent ?? body?.event ?? "UNKNOWN",
  );
  const scope = resolveScope(eventType, data);

  const order = data?.order ?? {};
  const shipment = data?.shipment ?? {};
  const draftOrder = data?.draftOrder ?? {};
  const change = data?.change ?? {};

  // e.g. ORDER_DELIVERED -> DELIVERED, used when the snapshot omits a status.
  const eventSuffix = eventType.includes("_")
    ? eventType.slice(eventType.indexOf("_") + 1)
    : "";

  const orderStatus = firstDefined(
    order?.status,
    scope === "order" ? change?.newStatus : null,
    data?.newOrderStatus,
    scope === "order" ? eventSuffix : null,
  );
  const shipmentStatus = firstDefined(
    shipment?.status,
    scope === "shipment" ? change?.newStatus : null,
    data?.newShipmentStatus,
    scope === "shipment" ? eventSuffix : null,
  );
  const draftStatus = firstDefined(
    draftOrder?.status,
    scope === "draftOrder" ? change?.newStatus : null,
    scope === "draftOrder" ? eventSuffix : null,
  );

  const rawPayments =
    order?.payments ?? data?.payments ?? data?.payment ?? null;

  return {
    eventType,
    scope,
    webhookId: body?.webhookId ?? null,
    order,
    shipment,
    draftOrder,
    orderStatus,
    shipmentStatus,
    draftStatus,
    identifiers: {
      // externalId is our Order.orderId; POS-native orders (WALK_IN, FACEBOOK)
      // and draft-converted orders can arrive without one.
      externalId: firstDefined(
        order?.externalId,
        draftOrder?.externalId,
        data?.externalId,
        body?.externalId,
      ),
      orderNo: firstDefined(
        order?.orderNo,
        shipment?.invoiceId,
        data?.orderNo,
        body?.orderNo,
      ),
      draftOrderNo: firstDefined(draftOrder?.draftOrderNo, data?.draftOrderNo),
      draftOrderId: firstDefined(draftOrder?.id, data?.draftOrderId),
      serialNo: firstDefined(
        body?.serialNo,
        order?.systemRecordNo,
        data?.systemRecordNo,
      ),
      trackingNumber: firstDefined(
        shipment?.trackingCode,
        shipment?.trackingNumber,
        shipment?.trackingId,
        shipment?.consignmentId,
        body?.trackingNumber,
        body?.trackingId,
        data?.trackingNumber,
      ),
    },
    trackingUrl: firstDefined(shipment?.trackingUrl),
    consignmentId: firstDefined(shipment?.consignmentId),
    customerName: firstDefined(
      order?.customerName,
      draftOrder?.customerName,
      shipment?.recipientName,
      data?.customerName,
      body?.customerName,
    ),
    customerPhone: firstDefined(
      order?.customerPhone,
      draftOrder?.customerPhone,
      shipment?.recipientPhone,
      data?.customerPhone,
      body?.customerPhone,
    ),
    paymentStatus: normalizeStatus(order?.paymentStatus),
    paidAmount: asFiniteNumber(order?.paidAmount ?? data?.paidAmount),
    dueAmount: asFiniteNumber(order?.dueAmount ?? data?.dueAmount),
    total: asFiniteNumber(order?.total ?? data?.total),
    payments: Array.isArray(rawPayments)
      ? rawPayments
      : rawPayments && typeof rawPayments === "object"
        ? [rawPayments]
        : [],
    reason: firstDefined(change?.reason, data?.reason),
    previousStatus: firstDefined(change?.previousStatus),
  };
};

const findOrderFromIdentifiers = async (
  identifiers: ReturnType<typeof parsePosWebhook>["identifiers"],
) => {
  const lookups = [
    identifiers.externalId ? { orderId: identifiers.externalId } : null,
    identifiers.orderNo ? { posOrderId: identifiers.orderNo } : null,
    identifiers.draftOrderNo
      ? { posOrderSerialNo: String(identifiers.draftOrderNo) }
      : null,
    identifiers.serialNo
      ? { posOrderSerialNo: String(identifiers.serialNo) }
      : null,
    identifiers.trackingNumber
      ? { courierTracking: identifiers.trackingNumber }
      : null,
  ].filter(Boolean) as Record<string, any>[];

  for (const lookup of lookups) {
    const match = await Order.findOne(lookup);
    if (match) return match;
  }

  return null;
};

export const syncOrderStatusWithPos: RequestHandler = async (req, res) => {
  const body = req.body ?? {};
  const webhook = parsePosWebhook(body);
  const {
    eventType,
    scope,
    identifiers,
    orderStatus: incomingOrderStatus,
    shipmentStatus: incomingShipmentStatus,
    draftStatus: incomingDraftStatus,
  } = webhook;

  console.log(
    `Received POS webhook ${eventType} (scope: ${scope}, id: ${webhook.webhookId})`,
  );

  try {
    const hasIdentifier = Object.values(identifiers).some(Boolean);

    if (!hasIdentifier) {
      return res.status(400).json({
        message:
          "Webhook payload has no usable identifier (externalId, orderNo, draftOrderNo, serialNo or tracking number)",
        status: false,
      });
    }

    const orderDetails = await findOrderFromIdentifiers(identifiers);

    if (!orderDetails) {
      // POS-native orders (WALK_IN / FACEBOOK) have no counterpart here. Ack
      // with 200 so POS does not keep retrying a webhook we can never match.
      console.log(
        `No matching e-commerce order for POS ${eventType} (${
          identifiers.orderNo ??
          identifiers.externalId ??
          identifiers.draftOrderNo ??
          identifiers.trackingNumber ??
          "unknown"
        }); skipping sync.`,
      );
      return res.status(200).json({
        message:
          "No matching e-commerce order found; skipped sync (likely a POS-only order)",
        status: true,
      });
    }

    const previousStatus = orderDetails.orderStatus;

    const mappedFromShipment =
      shipmentStatusMap[normalizeStatus(incomingShipmentStatus)];
    const mappedFromOrder =
      orderStatusMap[normalizeStatus(incomingOrderStatus)];
    const mappedFromDraft =
      draftOrderStatusMap[normalizeStatus(incomingDraftStatus)];

    // The entity the event is about wins; the other snapshot is only a
    // fallback (shipment first for unknown scopes, as it is more granular).
    let mappedStatus: string;
    if (scope === "draftOrder") {
      mappedStatus = mappedFromDraft ?? previousStatus;
    } else if (scope === "order") {
      mappedStatus = mappedFromOrder ?? mappedFromShipment ?? previousStatus;
    } else {
      mappedStatus = mappedFromShipment ?? mappedFromOrder ?? previousStatus;
    }

    orderDetails.orderStatus = mappedStatus;

    if (identifiers.orderNo) {
      orderDetails.posOrderId = identifiers.orderNo;
    }

    if (identifiers.serialNo || identifiers.draftOrderNo) {
      orderDetails.posOrderSerialNo = String(
        identifiers.serialNo ?? identifiers.draftOrderNo,
      );
    }

    if (identifiers.trackingNumber) {
      orderDetails.courierTracking = identifiers.trackingNumber;
    }

    // Fills in the draft order id for orders sent to POS before it was saved,
    // so advance payments can be recorded against them.
    if (identifiers.draftOrderId && !orderDetails.posDraftOrderId) {
      orderDetails.posDraftOrderId = String(identifiers.draftOrderId);
    }

    if (webhook.paidAmount !== null) {
      orderDetails.paidAmount = webhook.paidAmount;
    }
    if (webhook.dueAmount !== null) {
      orderDetails.dueAmount = webhook.dueAmount;
    }
    if (webhook.total !== null) {
      orderDetails.totalAmount = webhook.total;
    }

    // ORDER_* and SHIPMENT_* fire for the same transition (e.g. DELIVERED), so
    // only log a status line when the status actually moved.
    const statusChanged = mappedStatus !== previousStatus;
    const trackingChanged =
      Boolean(identifiers.trackingNumber) &&
      orderDetails.isModified("courierTracking");

    const historyMessageParts = [
      statusChanged
        ? scope === "shipment"
          ? `Order status updated to ${mappedStatus} from POS shipment status ${incomingShipmentStatus}`
          : `Order status updated to ${mappedStatus} from POS order status ${
              incomingOrderStatus ?? incomingDraftStatus
            }`
        : null,
      trackingChanged ? `tracking ${identifiers.trackingNumber}` : null,
      trackingChanged && webhook.trackingUrl
        ? `track at ${webhook.trackingUrl}`
        : null,
      statusChanged && webhook.reason ? `reason: ${webhook.reason}` : null,
    ].filter(Boolean);

    if (historyMessageParts.length) {
      orderDetails.trackingHistory.push({
        time: new Date(),
        message: historyMessageParts.join(", "),
      });
    }

    // POS reports settlements either through ORDER_PAID or by flipping
    // order.paymentStatus to PAID; both carry the payments array.
    const isPaidPayload =
      eventType === "ORDER_PAID" || webhook.paymentStatus === "PAID";

    if (isPaidPayload && webhook.payments.length) {
      let lastSyncedPaymentId: any = null;

      for (const paymentItem of webhook.payments) {
        const transactionId =
          typeof paymentItem?.transactionId === "string"
            ? paymentItem.transactionId.trim()
            : "";

        if (!transactionId) {
          continue;
        }

        const paymentStatus = "PAID";
        const paymentMethod =
          typeof paymentItem?.method === "string" ? paymentItem.method : null;
        const systemRecordNo =
          paymentItem?.systemRecordNo !== undefined &&
          paymentItem?.systemRecordNo !== null
            ? String(paymentItem.systemRecordNo)
            : "";

        if (paymentMethod) {
          orderDetails.paymentMethod = paymentMethod;
        }

        const paymentAmount =
          asFiniteNumber(paymentItem?.amount) ??
          webhook.paidAmount ??
          webhook.total ??
          (orderDetails?.paidAmount || orderDetails?.totalAmount || 0);

        // Webhook retries repeat the same transactionId — upsert so a redelivery
        // does not create duplicate payment rows.
        const existingPayment = await Payment.findOne({
          orderId: orderDetails._id,
          transactionId,
        });

        const paymentRecord = await Payment.findOneAndUpdate(
          { orderId: orderDetails._id, transactionId },
          {
            $set: {
              amount: paymentAmount,
              status: paymentStatus,
              paymentId: systemRecordNo || transactionId,
              mobileNumber:
                orderDetails?.phoneNumber ?? webhook.customerPhone ?? undefined,
              userId: orderDetails?.userId,
            },
          },
          { new: true, upsert: true, setDefaultsOnInsert: true },
        );

        if (paymentRecord?._id) {
          lastSyncedPaymentId = paymentRecord._id;
        }

        if (!existingPayment) {
          const paymentMetaParts = [
            `payment ${paymentStatus}`,
            `txn ${transactionId}`,
            systemRecordNo ? `record ${systemRecordNo}` : null,
            paymentMethod ? `method ${paymentMethod}` : null,
          ].filter(Boolean);

          orderDetails.trackingHistory.push({
            time: new Date(),
            message: `POS ${paymentMetaParts.join(", ")}`,
          });
        }
      }

      if (lastSyncedPaymentId) {
        orderDetails.paymentDetails = lastSyncedPaymentId;
      }

      const firstTxn = webhook.payments
        .map((item: any) => item?.transactionId)
        .find((txn: any) => typeof txn === "string" && txn.trim());

      if (firstTxn) {
        orderDetails.transactionId = firstTxn;
      }
    }

    // POS can also send a new total; either change moves the customer's stats.
    const amountChanged = orderDetails.isModified("totalAmount");

    await orderDetails.save();

    if (statusChanged) {
      await syncOrderWalletWithStatus(orderDetails);
    }

    if (statusChanged || amountChanged) {
      await recalculateUserOrderStats(orderDetails.userId);
    }

    /* await AddNewHistory({
      userId: orderDetails?.userId,
      title: "POS Webhook Synced",
      descriptions: JSON.stringify({
        webhookEvent: eventType,
        webhookId: webhook.webhookId,
        scope,
        externalId: identifiers.externalId,
        orderId: orderDetails?.orderId,
        posOrderId: identifiers.orderNo,
        draftOrderNo: identifiers.draftOrderNo,
        orderStatus: incomingOrderStatus,
        shipmentStatus: incomingShipmentStatus,
        draftOrderStatus: incomingDraftStatus,
        previousStatus,
        mappedStatus,
        statusChanged,
        trackingNumber: identifiers.trackingNumber,
        customerName: webhook.customerName,
        customerPhone: webhook.customerPhone,
        reason: webhook.reason,
      }),
    }); */

    res.status(200).json({
      message: statusChanged
        ? "Order status updated successfully"
        : "Webhook processed; order status unchanged",
      status: true,
      result: {
        orderId: orderDetails?.orderId,
        posOrderId: orderDetails?.posOrderId,
        posOrderSerialNo: orderDetails?.posOrderSerialNo,
        orderStatus: orderDetails?.orderStatus,
        courierTracking: orderDetails?.courierTracking,
        webhookEvent: eventType,
      },
    });
  } catch (error) {
    console.error("Error syncing order status with POS:", error);
    res.status(500).json({
      message: "Failed to update order status",
      error: error instanceof Error ? error.message : error,
    });
  }
};
