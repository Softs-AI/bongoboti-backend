import OfferSettings, {
  OfferDiscountType,
  OfferSchedule,
} from "../AdminModels/OfferSettingsModel";

/** Bangladesh has no daylight saving, so a fixed offset is exact. */
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const LAST_MINUTE = 23 * 60 + 59;

const toMinutes = (time?: string) => {
  const [hours, minutes] = String(time ?? "").split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  return hours * 60 + minutes;
};

export interface ScheduleWindow {
  status: "live" | "upcoming" | "none";
  /** Next start, for upcoming offers. */
  startsAt: Date | null;
  /** When the current (or next) run ends; null when it has no end. */
  endsAt: Date | null;
}

const NO_WINDOW: ScheduleWindow = { status: "none", startsAt: null, endsAt: null };

/** Whether a schedule is running now, and when it next starts or ends. */
export const getScheduleWindow = (
  schedule: Partial<OfferSchedule> | undefined,
  now = new Date()
): ScheduleWindow => {
  const mode = schedule?.mode ?? "always";

  if (mode === "dateRange") {
    const startAt = schedule?.startAt ? new Date(schedule.startAt) : null;
    const endAt = schedule?.endAt ? new Date(schedule.endAt) : null;
    if (endAt && now > endAt) return NO_WINDOW;
    if (startAt && now < startAt) {
      return { status: "upcoming", startsAt: startAt, endsAt: endAt };
    }
    return { status: "live", startsAt: null, endsAt: endAt };
  }

  if (mode === "weekly") {
    const weekDays = schedule?.weekDays ?? [];
    if (!weekDays.length) return NO_WINDOW;

    const dhakaNow = new Date(now.getTime() + DHAKA_OFFSET_MS);
    const today = dhakaNow.getUTCDay();
    const nowMinutes = dhakaNow.getUTCHours() * 60 + dhakaNow.getUTCMinutes();
    // Midnight today in Bangladesh, as a UTC instant.
    const midnight =
      Date.UTC(
        dhakaNow.getUTCFullYear(),
        dhakaNow.getUTCMonth(),
        dhakaNow.getUTCDate()
      ) - DHAKA_OFFSET_MS;
    const start = toMinutes(schedule?.startTime) ?? 0;
    const end = toMinutes(schedule?.endTime) ?? LAST_MINUTE;
    // Runs end at the end time; "23:59" means the end of the day.
    const endMinute = end >= LAST_MINUTE ? 24 * 60 : end;
    const runsOn = (dayOffset: number) =>
      weekDays.includes((today + dayOffset) % 7);
    const at = (dayOffset: number, minutes: number) =>
      new Date(midnight + dayOffset * DAY_MS + minutes * MINUTE_MS);

    // A whole-day run on back-to-back days is one continuous offer, so its
    // end is the end of the last day in the streak, not tonight.
    const endOfRun = (dayOffset: number) => {
      let last = dayOffset;
      if (start === 0 && end >= LAST_MINUTE) {
        while (last - dayOffset < 7 && runsOn(last + 1)) last += 1;
        if (last - dayOffset >= 7) return null; // every day, all day
      }
      return at(last, endMinute);
    };

    if (runsOn(0) && nowMinutes >= start && nowMinutes < endMinute) {
      return { status: "live", startsAt: null, endsAt: endOfRun(0) };
    }
    for (let dayOffset = 0; dayOffset <= 7; dayOffset += 1) {
      if (runsOn(dayOffset) && (dayOffset > 0 || nowMinutes < start)) {
        return {
          status: "upcoming",
          startsAt: at(dayOffset, start),
          endsAt: endOfRun(dayOffset),
        };
      }
    }
    return NO_WINDOW;
  }

  return { status: "live", startsAt: null, endsAt: null };
};

export const isScheduleActive = (
  schedule: Partial<OfferSchedule> | undefined,
  now = new Date()
) => getScheduleWindow(schedule, now).status === "live";

/** A discount or delivery offer that is running or still to come. */
export interface OfferTimelineEntry {
  type: "flatDiscount" | "cartDiscount" | "freeDelivery";
  status: "live" | "upcoming";
  label: string;
  discountType?: OfferDiscountType;
  value?: number;
  minCartAmount?: number;
  startsAt: Date | null;
  endsAt: Date | null;
}

export interface ActiveOffers {
  flatDiscount: {
    label: string;
    discountType: OfferDiscountType;
    value: number;
  } | null;
  freeDelivery: { label: string; minCartAmount: number } | null;
  cartDiscount: {
    label: string;
    minCartAmount: number;
    discountType: OfferDiscountType;
    value: number;
    maxDiscount: number;
  } | null;
  popupBanner: {
    imageUrl: string;
    redirectUrl: string;
    /** Changes whenever the offers are saved, so a new popup shows again. */
    version: string;
  } | null;
  /** Running offers and upcoming ones, with their start and end times. */
  timeline: OfferTimelineEntry[];
}

export const NO_ACTIVE_OFFERS: ActiveOffers = {
  flatDiscount: null,
  freeDelivery: null,
  cartDiscount: null,
  popupBanner: null,
  timeline: [],
};

/** Offers that are switched on, configured and inside their schedule now. */
export const getActiveOffers = async (
  now = new Date()
): Promise<ActiveOffers> => {
  const settings: any = await OfferSettings.findOne().lean();
  if (!settings) return NO_ACTIVE_OFFERS;

  const { flatDiscount, freeDelivery, cartDiscount, popupBanner } = settings;
  const isLive = (offer: any) =>
    Boolean(offer?.isActive) && isScheduleActive(offer?.schedule, now);

  const timeline: OfferTimelineEntry[] = [];
  const addToTimeline = (
    type: OfferTimelineEntry["type"],
    offer: any,
    isConfigured: boolean
  ) => {
    if (!offer?.isActive || !isConfigured) return;
    const window = getScheduleWindow(offer.schedule, now);
    if (window.status === "none") return;
    timeline.push({
      type,
      status: window.status,
      label: offer.label ?? "",
      discountType: offer.discountType,
      value: offer.value,
      minCartAmount: offer.minCartAmount,
      startsAt: window.startsAt,
      endsAt: window.endsAt,
    });
  };
  addToTimeline("flatDiscount", flatDiscount, flatDiscount?.value > 0);
  addToTimeline("cartDiscount", cartDiscount, cartDiscount?.value > 0);
  addToTimeline("freeDelivery", freeDelivery, true);

  return {
    flatDiscount:
      isLive(flatDiscount) && flatDiscount.value > 0
        ? {
            label: flatDiscount.label ?? "",
            discountType: flatDiscount.discountType,
            value: flatDiscount.value,
          }
        : null,
    freeDelivery: isLive(freeDelivery)
      ? {
          label: freeDelivery.label ?? "",
          minCartAmount: freeDelivery.minCartAmount ?? 0,
        }
      : null,
    cartDiscount:
      isLive(cartDiscount) && cartDiscount.value > 0
        ? {
            label: cartDiscount.label ?? "",
            minCartAmount: cartDiscount.minCartAmount ?? 0,
            discountType: cartDiscount.discountType,
            value: cartDiscount.value,
            maxDiscount: cartDiscount.maxDiscount ?? 0,
          }
        : null,
    popupBanner:
      isLive(popupBanner) && popupBanner.imageUrl
        ? {
            imageUrl: popupBanner.imageUrl,
            redirectUrl: popupBanner.redirectUrl ?? "",
            version: new Date(settings.updatedAt ?? 0).getTime().toString(),
          }
        : null,
    timeline,
  };
};

const clamp = (value: number, max: number) =>
  Math.max(0, Math.min(Math.round(value), max));

/** Taka taken off one unit by the flat offer. Keep in sync with the storefront. */
export const getFlatOfferUnitDiscount = (
  discountPrice: number,
  flatDiscount: ActiveOffers["flatDiscount"]
) => {
  const unitPrice = Number(discountPrice) || 0;
  if (!flatDiscount) return 0;
  return clamp(
    flatDiscount.discountType === "PERCENT"
      ? (unitPrice * flatDiscount.value) / 100
      : flatDiscount.value,
    unitPrice
  );
};

/**
 * Offer discounts and delivery for a basket. "Cart amount" for the
 * thresholds is the product total after the flat offer.
 * Keep in sync with the storefront's copy (utils/offerPricing.ts).
 */
export const computeOfferTotals = (
  items: { discountPrice: number; quantity: number }[],
  offers: ActiveOffers,
  baseDeliveryCharge: number
) => {
  let subTotal = 0;
  let flatOfferDiscount = 0;
  for (const item of items) {
    const quantity = Number(item.quantity) || 0;
    subTotal += (Number(item.discountPrice) || 0) * quantity;
    flatOfferDiscount +=
      getFlatOfferUnitDiscount(item.discountPrice, offers.flatDiscount) *
      quantity;
  }
  const cartAmount = subTotal - flatOfferDiscount;

  const { cartDiscount, freeDelivery } = offers;
  let cartOfferDiscount = 0;
  if (cartDiscount && cartAmount > 0 && cartAmount >= cartDiscount.minCartAmount) {
    let amount =
      cartDiscount.discountType === "PERCENT"
        ? (cartAmount * cartDiscount.value) / 100
        : cartDiscount.value;
    if (cartDiscount.discountType === "PERCENT" && cartDiscount.maxDiscount > 0) {
      amount = Math.min(amount, cartDiscount.maxDiscount);
    }
    cartOfferDiscount = clamp(amount, cartAmount);
  }

  const isFreeDelivery = Boolean(
    freeDelivery && cartAmount > 0 && cartAmount >= freeDelivery.minCartAmount
  );

  return {
    flatOfferDiscount,
    cartOfferDiscount,
    offerDiscount: flatOfferDiscount + cartOfferDiscount,
    isFreeDelivery,
    deliveryCharge: isFreeDelivery ? 0 : baseDeliveryCharge,
    offerLabel: [
      flatOfferDiscount > 0 ? offers.flatDiscount?.label : "",
      cartOfferDiscount > 0 ? offers.cartDiscount?.label : "",
      isFreeDelivery ? offers.freeDelivery?.label : "",
    ]
      .filter(Boolean)
      .join(", "),
  };
};
