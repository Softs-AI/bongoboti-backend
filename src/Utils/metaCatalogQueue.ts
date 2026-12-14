import MetaCatalogState, { STATE_KEY } from "../Models/MetaCatalogStateModel";
import Product from "../Models/ProductsModel";
import {
  createProductSets,
  deleteItemsFromMeta,
  GroupBy,
  ProductSetKind,
  getMetaConnection,
  MetaApiError,
  syncAllProductsToMeta,
  syncProductsToMeta,
} from "./metaCatalog";

/**
 * Background work for the Meta catalog, in this process.
 *
 * Product edits a few seconds apart are coalesced into one batch; throttling or
 * a Meta outage is retried with back-off. None of it is awaited by the caller
 * and none of it throws: a catalog hiccup must never fail a product save or an
 * order. Pending work lives in memory, so a restart drops it — "Sync all
 * products" in Settings brings the catalog fully up to date again.
 */

const COALESCE_MS = 5_000;
const RETRY_DELAYS_MS = [30_000, 120_000, 600_000];
const MAX_ERROR_LENGTH = 500;

const pendingSync = new Set<string>();
const pendingDelete = new Set<string>();
let timer: NodeJS.Timeout | null = null;
let fullSyncRunning = false;

const recordError = (error: unknown, state?: "failed") =>
  MetaCatalogState.updateOne(
    STATE_KEY,
    {
      $set: {
        lastSyncError: (error instanceof Error ? error.message : String(error)).slice(
          0,
          MAX_ERROR_LENGTH,
        ),
        ...(state ? { syncState: state } : {}),
      },
    },
    { upsert: true },
  ).catch(() => undefined);

const schedule = (delay = COALESCE_MS) => {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    void flush(0);
  }, delay);
};

const flush = async (attempt: number): Promise<void> => {
  const productIds = [...pendingSync];
  const deleteIds = [...pendingDelete];
  pendingSync.clear();
  pendingDelete.clear();
  if (!productIds.length && !deleteIds.length) return;

  try {
    const connection = await getMetaConnection();
    if (!connection || !connection.autoSync) return;

    if (deleteIds.length) await deleteItemsFromMeta(connection, deleteIds);
    if (productIds.length) {
      const products = await Product.find({ _id: { $in: productIds } })
        .select("-buyingPrice")
        .lean();
      const result = await syncProductsToMeta(connection, products);
      if (result.skipped.length) {
        await recordError(
          `${result.skipped.length} product(s) not sent: ${result.skipped
            .slice(0, 3)
            .map((s) => `${s.id} (${s.reason})`)
            .join("; ")}`,
        );
      }
    }
  } catch (error) {
    if (error instanceof MetaApiError && error.retryable && attempt < RETRY_DELAYS_MS.length) {
      productIds.forEach((id) => pendingSync.add(id));
      deleteIds.forEach((id) => pendingDelete.add(id));
      setTimeout(() => void flush(attempt + 1), RETRY_DELAYS_MS[attempt]);
      return;
    }
    console.error("Meta catalog update failed:", (error as Error)?.message);
    await recordError(error);
  }
};

/** After a product is added, edited or its stock changes. */
export const queueMetaProductSync = (productMongoId: unknown) => {
  try {
    if (!productMongoId) return;
    pendingSync.add(String(productMongoId));
    schedule();
  } catch {
    /* never let catalog work break the caller */
  }
};

/** For a product that is gone: the catalog id it was sent under (its public id). */
export const queueMetaProductDelete = (catalogItemId: unknown) => {
  try {
    if (!catalogItemId) return;
    pendingDelete.add(String(catalogItemId));
    schedule();
  } catch {
    /* ignore */
  }
};

export const isFullSyncRunning = () => fullSyncRunning;

/** Starts a full sync in the background; resolves once it is under way. */
export const startFullMetaSync = async ({
  groupBy = "none",
  createSets = false,
}: { groupBy?: GroupBy; createSets?: boolean } = {}) => {
  if (fullSyncRunning) return false;
  fullSyncRunning = true;
  await MetaCatalogState.updateOne(
    STATE_KEY,
    { $set: { syncState: "running" }, $unset: { lastSyncError: "" } },
    { upsert: true },
  );

  void (async () => {
    try {
      const connection = await getMetaConnection();
      if (!connection) {
        await recordError(
          "The Catalog ID or access token is missing. Add them and save the settings.",
          "failed",
        );
        return;
      }
      const result = await syncAllProductsToMeta(connection, groupBy);
      const skippedNote = result.skipped.length
        ? `${result.skipped.length} product(s) skipped: ${result.skipped
            .slice(0, 3)
            .map((s) => `${s.id} (${s.reason})`)
            .join("; ")}`
        : "";
      await MetaCatalogState.updateOne(
        STATE_KEY,
        {
          $set: {
            syncState: "submitted",
            lastSyncAt: new Date(),
            lastSyncItemCount: result.items,
            lastBatchHandles: result.handles.slice(-300),
            lastSyncGroupBy: groupBy,
            lastSyncGroupCount: result.groups.length,
            ...(skippedNote ? { lastSyncError: skippedNote } : {}),
          },
        },
        { upsert: true },
      );
      // Grouped sync: also make the matching product sets, so each brand /
      // category is a ready-to-use group in Meta.
      if (createSets && groupBy !== "none") {
        await runProductSets(connection, groupBy);
      }
    } catch (error) {
      console.error("Meta catalog full sync failed:", (error as Error)?.message);
      await recordError(error, "failed");
    } finally {
      fullSyncRunning = false;
    }
  })();
  return true;
};

let setsRunning = false;
export const isSetsJobRunning = () => setsRunning;

/** Makes the product sets and records how it went in the sync state. */
const runProductSets = async (
  connection: Awaited<ReturnType<typeof getMetaConnection>> & object,
  kind: ProductSetKind,
) => {
  try {
    const result = await createProductSets(connection, kind);
    const parts = [
      `${result.created} ${kind} set(s) created`,
      result.alreadyThere ? `${result.alreadyThere} already existed` : "",
      result.failed.length
        ? `${result.failed.length} failed: ${result.failed
            .slice(0, 3)
            .map((item) => `${item.name} (${item.reason})`)
            .join("; ")}`
        : "",
    ].filter(Boolean);
    await MetaCatalogState.updateOne(
      STATE_KEY,
      {
        $set: {
          setsState: result.failed.length && !result.created ? "failed" : "done",
          setsSummary: parts.join(" · ").slice(0, 600),
          setsAt: new Date(),
        },
      },
      { upsert: true },
    );
  } catch (error) {
    console.error("Meta product sets failed:", (error as Error)?.message);
    await MetaCatalogState.updateOne(
      STATE_KEY,
      {
        $set: {
          setsState: "failed",
          setsSummary: (error instanceof Error ? error.message : String(error)).slice(0, 500),
        },
      },
      { upsert: true },
    );
  }
};

/** Makes the brand or category product sets in the background. */
export const startProductSetsJob = async (kind: ProductSetKind) => {
  if (setsRunning) return false;
  setsRunning = true;
  await MetaCatalogState.updateOne(
    STATE_KEY,
    { $set: { setsState: "running" }, $unset: { setsSummary: "" } },
    { upsert: true },
  );

  void (async () => {
    try {
      const connection = await getMetaConnection();
      if (!connection) {
        await MetaCatalogState.updateOne(
          STATE_KEY,
          {
            $set: {
              setsState: "failed",
              setsSummary: "The Catalog ID or access token is missing.",
            },
          },
          { upsert: true },
        );
        return;
      }
      await runProductSets(connection, kind);
    } finally {
      setsRunning = false;
    }
  })();
  return true;
};
