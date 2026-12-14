import { RequestHandler } from "express";

import ShopSettings from "../AdminModels/ShopSettingsModel";
import MetaCatalogState, { STATE_KEY } from "../Models/MetaCatalogStateModel";
import Product from "../Models/ProductsModel";
import { AddNewHistory } from "../Utils/HistoryUtils";
import {
  checkBatchStatus,
  getMetaConnection,
  inspectAccessToken,
  mapProductToMetaItem,
  MetaApiError,
  testMetaConnection,
} from "../Utils/metaCatalog";
import {
  isFullSyncRunning,
  isSetsJobRunning,
  startFullMetaSync,
  startProductSetsJob,
} from "../Utils/metaCatalogQueue";

/**
 * Syncing the shop's products to its Meta catalog. The catalog id and access
 * token are saved with the shop settings; these routes report and run the sync.
 */

const NOT_CONNECTED = "Add your Meta Catalog ID and access token, and save the settings first.";

const sendError = (res: any, error: any, fallback: string) => {
  if (error instanceof MetaApiError) {
    return res.status(400).json({ success: false, message: error.message });
  }
  return res.status(500).json({ success: false, message: fallback, error: error?.message });
};

/** GET /meta-catalog — whether it is set up, and where the last sync stands. */
export const getMetaCatalog: RequestHandler = async (_req, res) => {
  try {
    const settings: any = await ShopSettings.findOne()
      .select(
        "+metaCatalogAccessToken metaCatalogId metaCatalogAutoSync",
      )
      .lean();
    const state: any = await MetaCatalogState.findOne(STATE_KEY).lean();
    const productCount = await Product.countDocuments({});
    const setsLost = state?.setsState === "running" && !isSetsJobRunning();

    const catalogId = String(settings?.metaCatalogId ?? "").trim();
    const hasToken = Boolean(String(settings?.metaCatalogAccessToken ?? "").trim());
    // "running" in the database but not in this process: the server restarted
    // mid-sync. Report it as failed so the page stops waiting.
    const lost = state?.syncState === "running" && !isFullSyncRunning();

    return res.status(200).json({
      success: true,
      message: "Meta catalog fetched successfully",
      result: {
        connected: Boolean(catalogId && hasToken),
        catalogId,
        hasToken,
        autoSync: settings?.metaCatalogAutoSync !== false,
        productCount,
        lastSyncGroupBy: state?.lastSyncGroupBy ?? "none",
        lastSyncGroupCount: state?.lastSyncGroupCount ?? 0,
        setsState: setsLost ? "failed" : (state?.setsState ?? "idle"),
        setsSummary: setsLost
          ? "The last job did not finish. Start it again."
          : (state?.setsSummary ?? ""),
        setsAt: state?.setsAt ?? null,
        syncState: lost ? "failed" : (state?.syncState ?? "idle"),
        lastSyncAt: state?.lastSyncAt ?? null,
        lastSyncItemCount: state?.lastSyncItemCount ?? null,
        lastSyncError: lost
          ? "The last sync did not finish. Start it again."
          : (state?.lastSyncError ?? ""),
        batchCount: Array.isArray(state?.lastBatchHandles) ? state.lastBatchHandles.length : 0,
      },
    });
  } catch (error: any) {
    return sendError(res, error, "Failed to fetch the Meta catalog status");
  }
};

/** POST /meta-catalog/test — checks the saved id and token with Meta. */
export const testMetaCatalog: RequestHandler = async (_req, res) => {
  try {
    const connection = await getMetaConnection();
    if (!connection) return res.status(400).json({ success: false, message: NOT_CONNECTED });

    const catalog = await testMetaConnection(connection.catalogId, connection.accessToken);

    // Reading worked, but sending products needs `catalog_management`, which a
    // token made for the Pixel or for ads often lacks. Say so now.
    const token = await inspectAccessToken(connection.accessToken);
    if (token) {
      if (!token.isValid) {
        return res.status(400).json({
          success: false,
          message: "Meta says this access token is no longer valid. Generate a new one and save it.",
        });
      }
      if (token.scopes.length && !token.scopes.includes("catalog_management")) {
        return res.status(400).json({
          success: false,
          message:
            `Found “${catalog.name ?? connection.catalogId}”, but this access token cannot update catalogs: ` +
            "it was not generated with the catalog_management permission. In Business Settings → " +
            "System users, generate a new token for a system user with “Manage catalog” access, " +
            "tick catalog_management, and save it here.",
        });
      }
    }

    return res.status(200).json({
      success: true,
      message: `Connected to “${catalog.name ?? connection.catalogId}”`,
      result: { name: catalog.name ?? "", productCount: catalog.product_count ?? null },
    });
  } catch (error: any) {
    return sendError(res, error, "Could not reach Meta");
  }
};

/** POST /meta-catalog/sync — starts a full sync in the background; answers at once. */
export const syncMetaCatalog: RequestHandler = async (req, res) => {
  try {
    const connection = await getMetaConnection();
    if (!connection) return res.status(400).json({ success: false, message: NOT_CONNECTED });

    const productCount = await Product.countDocuments({});
    if (!productCount) {
      return res.status(400).json({ success: false, message: "There are no products to sync." });
    }

    // How to send them: all in one run, or group by group.
    const groupBy = req.body?.groupBy ?? "none";
    if (!["none", "brand", "category"].includes(groupBy)) {
      return res
        .status(400)
        .json({ success: false, message: "groupBy must be none, brand or category." });
    }
    const createSets = groupBy !== "none" && req.body?.createSets !== false;

    const started = await startFullMetaSync({ groupBy, createSets });
    if (!started) {
      return res
        .status(409)
        .json({ success: false, message: "A sync is already running. Wait for it to finish." });
    }

    await AddNewHistory({
      userId: req.body?.tokenPayload?._id,
      title: "Meta Catalog Sync Started",
      descriptions: `Syncing <strong>${productCount}</strong> products to Meta catalog ${connection.catalogId}${
        groupBy === "none" ? "" : ` (grouped by ${groupBy})`
      }`,
    });

    return res.status(202).json({
      success: true,
      message:
        groupBy === "none"
          ? `Syncing ${productCount} products to Meta. This runs in the background.`
          : `Syncing ${productCount} products to Meta, grouped by ${groupBy}${
              createSets ? ", then creating the product sets" : ""
            }. This runs in the background.`,
      result: { productCount },
    });
  } catch (error: any) {
    return sendError(res, error, "Failed to start the sync");
  }
};

/** GET /meta-catalog/status — what Meta made of the last sync's batches. */
export const getMetaCatalogBatchStatus: RequestHandler = async (_req, res) => {
  try {
    const connection = await getMetaConnection();
    if (!connection) return res.status(400).json({ success: false, message: NOT_CONNECTED });

    const state: any = await MetaCatalogState.findOne(STATE_KEY).lean();
    const handles: string[] = (state?.lastBatchHandles ?? []).slice(-60);
    const statuses = await Promise.all(
      handles.map((handle) => checkBatchStatus(connection.catalogId, connection.accessToken, handle)),
    );

    return res.status(200).json({
      success: true,
      message: "Batch status fetched",
      result: {
        batches: statuses,
        errorsTotal: statuses.reduce((sum, item) => sum + item.errorsTotal, 0),
        warningsTotal: statuses.reduce((sum, item) => sum + item.warningsTotal, 0),
        inProgress: statuses.some((item) => /progress|running|queued/i.test(item.status)),
      },
    });
  } catch (error: any) {
    return sendError(res, error, "Could not read the sync result from Meta");
  }
};

const CSV_COLUMNS = [
  "id",
  "title",
  "description",
  "availability",
  "condition",
  "price",
  "sale_price",
  "link",
  "image_link",
  "additional_image_link",
  "brand",
  "product_type",
  "item_group_id",
  "size",
  "custom_label_0",
  "custom_label_1",
] as const;

const csvCell = (value: unknown) => {
  const text = Array.isArray(value) ? value.join(",") : String(value ?? "");
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/**
 * GET /meta-catalog/export — every product as a CSV in Meta's data-feed format
 * (Commerce Manager → Catalog → Data sources → Data feed). Built with the same
 * mapping as the API sync, so a feed upload and a sync produce the same items.
 */
export const exportMetaCatalogCsv: RequestHandler = async (_req, res) => {
  try {
    const products: any[] = await Product.find({ isDeleted: { $ne: true } })
      .select("-buyingPrice")
      .sort({ _id: 1 })
      .lean();
    const rows: string[] = [CSV_COLUMNS.join(",")];
    let skipped = 0;
    products.forEach((product) => {
      const { item } = mapProductToMetaItem(product);
      if (!item) {
        skipped += 1;
        return;
      }
      rows.push(CSV_COLUMNS.map((key) => csvCell(item[key])).join(","));
    });

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("X-Exported-Count", String(rows.length - 1));
    res.setHeader("X-Skipped-Count", String(skipped));
    res.setHeader("Access-Control-Expose-Headers", "X-Exported-Count, X-Skipped-Count");
    // The BOM makes Excel read Bangla text as UTF-8.
    return res.status(200).send(`﻿${rows.join("\n")}`);
  } catch (error: any) {
    return res
      .status(500)
      .json({ success: false, message: "Could not export the catalog", error: error?.message });
  }
};

/**
 * POST /meta-catalog/product-sets — { kind: "brand" | "category" }. Makes one
 * Meta product set per brand or category, in the background.
 */
export const createMetaProductSets: RequestHandler = async (req, res) => {
  try {
    const kind = req.body?.kind;
    if (kind !== "brand" && kind !== "category") {
      return res
        .status(400)
        .json({ success: false, message: "kind must be \"brand\" or \"category\"." });
    }
    const connection = await getMetaConnection();
    if (!connection) return res.status(400).json({ success: false, message: NOT_CONNECTED });

    const started = await startProductSetsJob(kind);
    if (!started) {
      return res
        .status(409)
        .json({ success: false, message: "Product sets are already being created. Wait for it to finish." });
    }

    await AddNewHistory({
      userId: req.body?.tokenPayload?._id,
      title: "Meta Product Sets Started",
      descriptions: `Creating ${kind} product sets in Meta catalog ${connection.catalogId}`,
    });

    return res.status(202).json({
      success: true,
      message: `Creating ${kind} product sets in Meta. This runs in the background.`,
      result: { kind },
    });
  } catch (error: any) {
    return sendError(res, error, "Failed to start creating product sets");
  }
};
