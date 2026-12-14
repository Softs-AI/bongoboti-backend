// controllers/shopSettingsController.ts
import { Request, Response } from "express";
import ShopSettings from "../AdminModels/ShopSettingsModel";
import { clearMinRedeemPointsCache } from "../Utils/ReferralWallet";

// GET /api/shop-settings
export const getShopSettings = async (req: Request, res: Response) => {
  try {
    const settings = await ShopSettings.findOne();
    if (!settings) {
      return res.status(404).json({ message: "Shop settings not found" });
    }
    res.status(200).json({
      status: "success",
      result: settings,
      message: "Shop settings fetched successfully",
    });
  } catch (error) {
    console.error("Error fetching shop settings:", error);
    res.status(500).json({ message: "Internal server error" });
  }
};

/** Whether a Meta catalog token is saved — the token itself never leaves the server. */
const hasCatalogToken = async () =>
  Boolean(
    await ShopSettings.exists({ metaCatalogAccessToken: { $nin: ["", null] } }),
  );

// GET admin settings: the public fields plus whether a catalog token is saved.
export const getAdminShopSettings = async (req: Request, res: Response) => {
  try {
    const settings = await ShopSettings.findOne();
    if (!settings) {
      return res.status(404).json({ message: "Shop settings not found" });
    }
    res.status(200).json({
      status: "success",
      result: { ...settings.toObject(), hasMetaCatalogToken: await hasCatalogToken() },
      message: "Shop settings fetched successfully",
    });
  } catch (error) {
    console.error("Error fetching shop settings:", error);
    res.status(500).json({ message: "Internal server error" });
  }
};

// PUT /api/shop-settings
export const updateShopSettings = async (req: Request, res: Response) => {
  try {
    const {
      tokenPayload: _token,
      user: _user,
      hasMetaCatalogToken: _hasToken,
      ...body
    } = req.body ?? {};

    // Meta catalog ids are long numbers; anything else would only fail later,
    // on the first sync, with a less helpful message.
    if (body.metaCatalogId !== undefined) {
      const catalogId = String(body.metaCatalogId ?? "").replace(/\s/g, "");
      if (catalogId && !/^\d{5,25}$/.test(catalogId)) {
        return res.status(400).json({
          message:
            "Meta Catalog ID must be a number (Commerce Manager → your catalog → Settings)",
        });
      }
      body.metaCatalogId = catalogId;
    }
    if (
      body.metaCatalogAutoSync !== undefined &&
      typeof body.metaCatalogAutoSync !== "boolean"
    ) {
      body.metaCatalogAutoSync = body.metaCatalogAutoSync === "true";
    }
    // The token is write-only: an empty value keeps the saved one; clearing
    // it is an explicit request.
    const newToken = String(body.metaCatalogAccessToken ?? "").trim();
    delete body.metaCatalogAccessToken;
    if (newToken) body.metaCatalogAccessToken = newToken;
    if (body.clearMetaCatalogAccessToken === true)
      body.metaCatalogAccessToken = "";
    delete body.clearMetaCatalogAccessToken;

    let settings = await ShopSettings.findOne();
    if (!settings) {
      settings = new ShopSettings(body);
      await settings.save();
    } else {
      await ShopSettings.updateOne({}, body, { runValidators: true });
      settings = await ShopSettings.findOne();
    }
    clearMinRedeemPointsCache();

    res.status(200).json({
      ...(settings?.toObject?.() ?? settings),
      hasMetaCatalogToken: await hasCatalogToken(),
    });
  } catch (error) {
    console.error("Error updating shop settings:", error);
    res.status(500).json({ message: "Internal server error" });
  }
};
