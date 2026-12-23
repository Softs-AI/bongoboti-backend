import axios from "axios";
import { PORT } from "../Config";
import type { AdminApiClient } from "./types";

export class AdminApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
    Object.setPrototypeOf(this, AdminApiError.prototype);
  }
}

export class ForbiddenPathError extends Error {
  constructor(path: string) {
    super(`Path is not allowed for the assistant: ${path}`);
    this.name = "ForbiddenPathError";
    Object.setPrototypeOf(this, ForbiddenPathError.prototype);
  }
}

const FORBIDDEN_PATH = /delete|permanent-delete|restore/i;
/**
 * The only routes `remove` may call: one record, by the id its route takes.
 * Products go by code (BB-P0001), coupons by _id, categories and brands by
 * number. None of these have a trash, so a delete here is final.
 */
const REMOVABLE_PATH =
  /^\/(?:products\/delete\/[A-Za-z0-9_-]{1,40}|coupons\/delete\/[0-9a-fA-F]{24}|(?:categories|brands)\/delete\/\d{1,10})$/;
/** Banners are the exception: removed with a POST that names the image. */
const REMOVE_BANNER_PATH = "/banners/delete";
const NEVER_PATH = /permanent-delete|restore/i;
const REQUEST_TIMEOUT_MS = 30_000;

// Only unreserved characters, "/" and well-formed %XX escapes. No whitespace
// or control characters (the WHATWG URL parser silently strips tab/CR/LF, which
// would let "dele\tte" through the check below and reach /delete), no "?" or
// "#" (send the query through `params`), and no malformed "%" (the URL parser
// still treats e.g. "%2e%2e" as a dot segment next to a bad escape).
const SAFE_PATH = /^\/(?:[A-Za-z0-9\-._~/]|%[0-9A-Fa-f]{2})*$/;
// eslint-disable-next-line no-control-regex
const CONTROL_OR_SPACE = /[\u0000-\u0020\u007f]/;

/**
 * Runs before any network call. Allow-lists the path characters, then also
 * checks the percent-decoded form (twice) for destructive routes, `..`
 * segments and control characters. Fails closed: anything that cannot be
 * decoded is rejected. Absolute URLs, `//` and paths that do not start with
 * "/" are rejected.
 */
const assertAllowedPath = (path: string, removing = false) => {
  if (typeof path !== "string") throw new ForbiddenPathError(String(path));
  const reject = () => new ForbiddenPathError(JSON.stringify(path));

  if (!SAFE_PATH.test(path) || path.startsWith("//")) throw reject();
  // A delete names exactly one allow-listed record and nothing else.
  if (removing) {
    if (!REMOVABLE_PATH.test(path) || NEVER_PATH.test(path)) throw reject();
    return;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(decodeURIComponent(path));
  } catch {
    throw reject();
  }
  if (
    CONTROL_OR_SPACE.test(decoded) ||
    decoded.includes("\\") ||
    decoded.split("/").includes("..") ||
    FORBIDDEN_PATH.test(path) ||
    FORBIDDEN_PATH.test(decoded)
  ) {
    throw reject();
  }
};

/**
 * Last line of defence: re-check what the URL parser (the one axios uses)
 * actually resolves. The request must stay on the same origin, under
 * /v1/admin/, and must not hit a destructive route however it is decoded.
 */
const assertFinalUrl = (url: string, base: string, removing = false) => {
  let parsed: URL;
  let baseOrigin: string;
  try {
    parsed = new URL(url);
    baseOrigin = new URL(base).origin;
  } catch {
    throw new ForbiddenPathError("unparsable URL");
  }
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(decodeURIComponent(parsed.pathname));
  } catch {
    throw new ForbiddenPathError(JSON.stringify(parsed.pathname));
  }
  if (
    parsed.origin !== baseOrigin ||
    !parsed.pathname.startsWith("/v1/admin/") ||
    decodedPath.split("/").includes("..") ||
    (removing
      ? !REMOVABLE_PATH.test(parsed.pathname.slice("/v1/admin".length)) ||
        NEVER_PATH.test(decodedPath)
      : FORBIDDEN_PATH.test(parsed.pathname) || FORBIDDEN_PATH.test(decodedPath))
  ) {
    throw new ForbiddenPathError(JSON.stringify(parsed.pathname));
  }
};

const buildQuery = (params?: Record<string, unknown>): string => {
  if (!params) return "";
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      value.forEach((v) => search.append(key, String(v)));
    } else {
      search.append(key, String(value));
    }
  }
  const text = search.toString();
  return text ? `?${text}` : "";
};

export const createAdminApiClient = (opts: {
  baseUrl?: string;
  token: string;
}): AdminApiClient => {
  const base = (opts.baseUrl || `http://127.0.0.1:${PORT}`).replace(/\/+$/, "");

  const send = async <T>(
    method: "get" | "post" | "patch" | "put" | "delete",
    path: string,
    params?: Record<string, unknown>,
    body?: unknown,
    removingBanner = false,
  ): Promise<T> => {
    const removing = method === "delete";
    // Fixed path, set only by removeBanner below; nothing in it comes from a tool.
    if (!removingBanner) assertAllowedPath(path, removing);
    const url = `${base}/v1/admin${path}${buildQuery(params)}`;
    if (!removingBanner) assertFinalUrl(url, base, removing);
    try {
      const response = await axios.request({
        method,
        url,
        data: body,
        timeout: REQUEST_TIMEOUT_MS,
        headers: {
          Authorization: `Bearer ${opts.token}`,
          "Content-Type": "application/json",
        },
      });
      return response.data as T;
    } catch (error: any) {
      if (axios.isAxiosError(error)) {
        const data: any = error.response?.data;
        const message =
          (data && typeof data.message === "string" && data.message) ||
          error.message ||
          "Request failed";
        throw new AdminApiError(error.response?.status ?? 0, message);
      }
      throw new AdminApiError(
        0,
        error instanceof Error ? error.message : "Request failed",
      );
    }
  };

  return {
    get: (path, params) => send("get", path, params),
    post: (path, body) => send("post", path, undefined, body),
    patch: (path, body) => send("patch", path, undefined, body),
    put: (path, body) => send("put", path, undefined, body),
    remove: (path) => send("delete", path),
    removeBanner: (imageUrl) =>
      send("post", REMOVE_BANNER_PATH, undefined, { imageUrl }, true),
  };
};
