import { RequestHandler } from "express";
import OfferSettings from "../AdminModels/OfferSettingsModel";
import { getActiveOffers } from "../Utils/offerUtils";

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Returns an error message, or null when the schedule is usable. */
const validateSchedule = (name: string, schedule: any) => {
  if (!schedule) return null;
  if (schedule.mode === "dateRange") {
    if (
      schedule.startAt &&
      schedule.endAt &&
      new Date(schedule.startAt) >= new Date(schedule.endAt)
    ) {
      return `${name}: end time must be after start time`;
    }
  }
  if (schedule.mode === "weekly") {
    if (!schedule.weekDays?.length) {
      return `${name}: pick at least one day of the week`;
    }
    if (
      !TIME_PATTERN.test(schedule.startTime ?? "") ||
      !TIME_PATTERN.test(schedule.endTime ?? "")
    ) {
      return `${name}: times must be in HH:mm format`;
    }
    if (schedule.startTime >= schedule.endTime) {
      return `${name}: end time must be after start time`;
    }
  }
  return null;
};

const validateOffers = (body: any) => {
  const checks: [string, any][] = [
    ["Flat discount", body?.flatDiscount],
    ["Free delivery", body?.freeDelivery],
    ["Cart discount", body?.cartDiscount],
    ["Popup banner", body?.popupBanner],
  ];
  for (const [name, offer] of checks) {
    const error = validateSchedule(name, offer?.schedule);
    if (error) return error;
  }
  for (const [name, offer] of [
    ["Flat discount", body?.flatDiscount],
    ["Cart discount", body?.cartDiscount],
  ] as [string, any][]) {
    if (offer?.discountType === "PERCENT" && Number(offer?.value) > 100) {
      return `${name}: percentage can't be more than 100`;
    }
  }
  if (body?.popupBanner?.isActive && !body?.popupBanner?.imageUrl) {
    return "Popup banner: upload an image before turning it on";
  }
  return null;
};

export const getOfferSettings: RequestHandler = async (req, res) => {
  try {
    const settings =
      (await OfferSettings.findOne()) ?? (await OfferSettings.create({}));
    return res.status(200).json({
      status: true,
      message: "Offer settings fetched successfully",
      result: settings,
    });
  } catch (error) {
    console.error("Error fetching offer settings:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const updateOfferSettings: RequestHandler = async (req, res) => {
  const error = validateOffers(req.body);
  if (error) {
    return res.status(400).json({ status: false, message: error });
  }
  try {
    const { flatDiscount, freeDelivery, cartDiscount, popupBanner } = req.body;
    const settings = await OfferSettings.findOneAndUpdate(
      {},
      { flatDiscount, freeDelivery, cartDiscount, popupBanner },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );
    return res.status(200).json({
      status: true,
      message: "Offer settings updated successfully",
      result: settings,
    });
  } catch (error) {
    console.error("Error updating offer settings:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

/** Storefront: only the offers running right now, judged by server time. */
export const getActiveOfferSettings: RequestHandler = async (req, res) => {
  try {
    const offers = await getActiveOffers();
    return res.status(200).json({
      status: true,
      message: "Active offers fetched successfully",
      result: offers,
      serverTime: new Date(),
    });
  } catch (error) {
    console.error("Error fetching active offers:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
};
