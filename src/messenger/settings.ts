import { randomBytes } from "crypto";
import MessengerSettings from "../AdminModels/MessengerSettingsModel";
import ShopSettings from "../AdminModels/ShopSettingsModel";
import { isEmail } from "../Utils/sendMail";
import { decryptSecret, encryptSecret } from "./secrets";

const ONLY = { key: "page" };

export interface MessengerConnection {
  appId: string;
  pageId: string;
  pageName: string;
  pageToken: string;
  appSecret: string;
  verifyToken: string;
  aiEnabled: boolean;
  shopFacts: string;
  alertEmails: string[];
  /** Null while customers are not told how their order moves. */
  orderUpdatesSince: Date | null;
  orderTemplates: string[];
}

/** Null until the app id, the Page id, its token and the app secret are all saved. */
export const loadConnection = async (): Promise<MessengerConnection | null> => {
  const saved = await MessengerSettings.findOne(ONLY).lean();
  if (!saved?.appId || !saved.pageId || !saved.encryptedPageToken || !saved.encryptedAppSecret) return null;
  return {
    appId: saved.appId,
    pageId: saved.pageId,
    pageName: saved.pageName ?? "",
    pageToken: decryptSecret(saved.encryptedPageToken),
    appSecret: decryptSecret(saved.encryptedAppSecret),
    verifyToken: saved.encryptedVerifyToken ? decryptSecret(saved.encryptedVerifyToken) : "",
    aiEnabled: Boolean(saved.aiEnabled),
    shopFacts: saved.shopFacts ?? "",
    alertEmails: saved.alertEmails ?? [],
    orderUpdatesSince: saved.orderUpdatesSince ?? null,
    orderTemplates: saved.orderTemplates ?? [],
  };
};

/** The saved addresses, else the shop's own from Shop settings. */
export const alertEmailsOr = async (saved: string[] | undefined): Promise<string[]> => {
  if (saved?.length) return saved;
  const shop: any = await ShopSettings.findOne().select("email").lean();
  return isEmail(shop?.email ?? "") ? [shop.email] : [];
};

/** Made once and kept, so Meta can check the webhook before a token is saved. */
export const loadVerifyToken = async (): Promise<string> => {
  const saved = await MessengerSettings.findOneAndUpdate(ONLY, {}, { upsert: true, new: true });
  if (saved.encryptedVerifyToken) return decryptSecret(saved.encryptedVerifyToken);
  await MessengerSettings.updateOne(
    { ...ONLY, encryptedVerifyToken: { $exists: false } },
    { $set: { encryptedVerifyToken: encryptSecret(randomBytes(16).toString("hex")) } },
  );
  // Read again: another request may have been first.
  const settled = await MessengerSettings.findOne(ONLY).lean();
  return decryptSecret(settled!.encryptedVerifyToken!);
};

export const saveConnection = async (
  patch: Partial<Omit<MessengerConnection, "verifyToken">>,
  updatedBy: unknown,
): Promise<void> => {
  const { pageToken, appSecret, ...plain } = patch;
  await MessengerSettings.updateOne(
    ONLY,
    {
      $set: {
        // Templates belong to one Page.
        ...(patch.pageId ? { orderTemplates: [] } : {}),
        ...plain,
        ...(pageToken ? { encryptedPageToken: encryptSecret(pageToken), tokenEnding: pageToken.slice(-4) } : {}),
        ...(appSecret ? { encryptedAppSecret: encryptSecret(appSecret) } : {}),
        updatedBy,
      },
      // A new Page or token starts clean. If the restriction still holds, the next message shows it.
      ...(patch.pageId || pageToken ? { $unset: { restrictedSince: "", nextTryAt: "", restrictedReason: "" } } : {}),
    },
    { upsert: true },
  );
};

/** What the settings dialog may know. Never the token or the app secret. */
export const connectionStatus = async () => {
  const verifyToken = await loadVerifyToken();
  const saved = await MessengerSettings.findOne(ONLY).lean();
  return {
    connected: Boolean(saved?.appId && saved.pageId && saved.encryptedPageToken && saved.encryptedAppSecret),
    appId: saved?.appId ?? "",
    pageId: saved?.pageId ?? "",
    pageName: saved?.pageName ?? "",
    tokenEnding: saved?.tokenEnding ?? "",
    hasAppSecret: Boolean(saved?.encryptedAppSecret),
    verifyToken,
    aiEnabled: Boolean(saved?.aiEnabled),
    shopFacts: saved?.shopFacts ?? "",
    alertEmails: saved?.alertEmails ?? [],
    orderUpdates: Boolean(saved?.orderUpdatesSince),
    lateUpdates: Boolean(saved?.orderTemplates?.length),
    /** Where alerts go. */
    alertsGoTo: await alertEmailsOr(saved?.alertEmails),
  };
};
