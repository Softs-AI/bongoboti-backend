import { bulkTools } from "./bulk";
import { catalogTools } from "./catalog";
import { editTools } from "./edits";
import { orderTools, reviewTools } from "./orders";
import { productTools } from "./products";
import { settingsTools } from "./settings";

/** Every write-tier tool, in one list for the registry. */
export const writeTools = [
  ...productTools,
  ...catalogTools,
  ...editTools,
  ...bulkTools,
  ...orderTools,
  ...reviewTools,
  ...settingsTools,
];
