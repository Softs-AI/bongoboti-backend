import axios from "axios";
import { POS_API_KEY, POS_BASE_URL, POS_SHOP_ID } from "../Config";
import Order from "../Models/OrderModel";

const RETAIL_PILOT_BASE_URL = POS_BASE_URL;
const RETAIL_PILOT_API_KEY = POS_API_KEY;
const RETAIL_PILOT_LOCATION_ID = POS_SHOP_ID;

export const createDraftOrderInRetailPilot = async ({
  userDetails,
  reqBody,
  products,
  deliveryCharge,
  discount,
  orderId,
  offerDiscount = 0,
}: {
  userDetails: any;
  reqBody: any;
  products: any[];
  deliveryCharge: number;
  discount: number;
  orderId: string;
  /** Storefront offer discount, sent with the coupon as one flat discount. */
  offerDiscount?: number;
}) => {
  if (!RETAIL_PILOT_API_KEY) {
    console.warn("RETAIL_PILOT_API_KEY missing. Skipping draft order sync.");
    return;
  }

  const buildPayload = (useVariantIds: boolean) => ({
    locationId: RETAIL_PILOT_LOCATION_ID ?? "string",
    customerPhone: reqBody?.phoneNumber ?? userDetails?.mobileNumber,
    customerName: reqBody?.name ?? userDetails?.name ?? "Guest",
    customerEmail: null,
    billingAddress: reqBody?.deliveryAddress ?? "string",
    shippingAddress: reqBody?.deliveryAddress ?? "string",
    discountType: "FLAT",
    discountValue:
      Number(reqBody?.couponDiscount ?? 0) + Number(offerDiscount ?? 0),
    externalId: orderId,
    source: "WEBSITE",
    shippingCost: Number(deliveryCharge ?? 0),
    notes: reqBody?.notes?.length ? reqBody?.notes[0]?.message : " ",
    tags: ["INNI"],
    gender: "MALE",
    items: (products ?? []).map((product: any) => {
      const quantity = Number(product?.quantity ?? 1);
      const hasVariant = Boolean(product?.variant);
      const variantName = product?.variant?.name;
      const basePrice = Number(
        hasVariant
          ? (product?.variant?.price ?? product?.price ?? 0)
          : (product?.price ?? 0),
      );
      const sellPrice = Number(
        hasVariant
          ? (product?.variant?.discountPrice ??
              product?.discountPrice ??
              basePrice)
          : (product?.discountPrice ?? basePrice),
      );
      return {
        variantId: useVariantIds ? (product?.posProductId ?? null) : null,
        name:
          hasVariant && variantName
            ? `${product?.name} - ${variantName}`
            : product?.name,
        unitPrice: sellPrice,
        unitId: null,
        quantity,
        discountType: "FLAT",
        discountValue: 0,
        externalId: product?.productId,
        notes: variantName ? `Variant: ${variantName}` : undefined,
      };
    }),
  });

  const postDraftOrder = async (useVariantIds: boolean) => {
    const payload = buildPayload(useVariantIds);
    return axios.post(`${RETAIL_PILOT_BASE_URL}/draft-orders`, payload, {
      headers: {
        "X-API-Key": RETAIL_PILOT_API_KEY,
        "Content-Type": "application/json",
      },
    });
  };

  const isInvalidVariantIdError = (error: any) => {
    const data = error?.response?.data;
    const messages = [
      data?.message,
      ...(Array.isArray(data?.message) ? data.message : []),
    ];
    return (
      error?.response?.status === 400 &&
      messages.some(
        (message: any) =>
          typeof message === "string" && /variantId/i.test(message),
      )
    );
  };

  let response;
  try {
    response = await postDraftOrder(true);
  } catch (error: any) {
    if (!isInvalidVariantIdError(error)) throw error;
    console.warn(
      "Retail Pilot rejected variantId, retrying draft order without variant ids:",
      error?.response?.data?.message,
    );
    response = await postDraftOrder(false);
  }
  await Order.updateOne(
    { orderId },
    {
      $set: {
        isSentToPos: true,
        posOrderSerialNo: response?.data?.draftOrderNo ?? null,
        posDraftOrderId: response?.data?.id ?? null,
      },
    },
  );
};
