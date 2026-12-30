import dotenv from "dotenv";
dotenv.config();

// Google OAuth web client id (same value as the storefront's GOOGLE_CLIENT_ID);
// Google ID tokens are only accepted when issued for this client.
export const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID ?? "";

export const PORT = process.env.PORT!;
export const DB = process.env.DATABASE!;
export const S3_ACCESS_KEY = process.env.S3_ACCESS_KEY!;
export const S3_SECRET_KEY = process.env.S3_SECRET_KEY!;
export const S3_BUCKET = process.env.S3_BUCKET_NAME!;
export const S3_REGION = process.env.S3_BUCKET_REGION!;
export const REDIS_ACCESS_KEY = process.env.REDIS_ACCESS_KEY!;
// Courier API hosts. Credentials are NOT here: they are saved per courier
// account from the admin panel (Integration page) in the database. The env vars
// below are optional and only exist to point at a sandbox.
const trimSlash = (url: string) => url.replace(/\/+$/, "");
// Sandbox: https://courier-api-sandbox.pathao.com
export const PATHAO_BASE_URL = trimSlash(
  process.env.PATHAO_BASE_URL || "https://api-hermes.pathao.com"
);
export const STEADFAST_BASE_URL = trimSlash(
  process.env.STEADFAST_BASE_URL || "https://portal.packzy.com/api/v1"
);
// Sandbox: https://sandbox.redx.com.bd/v1.0.0-beta
export const REDX_BASE_URL = trimSlash(
  process.env.REDX_BASE_URL || "https://openapi.redx.com.bd/v1.0.0-beta"
);
// Sandbox: https://sandbox.carrybee.com (needs the sandbox credentials).
export const CARRYBEE_BASE_URL = trimSlash(
  process.env.CARRYBEE_BASE_URL || "https://developers.carrybee.com"
);
export const SMS_PANEL_API_KEY = process.env.SMS_PANEL_API_KEY!;
export const SMS_PANEL_API_SECRET = process.env.SMS_PANEL_API_SECRET!;
export const SMS_PANEL_SENDER_ID = process.env.SMS_PANEL_SENDER_ID!;
export const POS_BASE_URL = process.env.POS_BASE_URL!;
export const POS_SHOP_ID = process.env.POS_SHOP_ID!;
export const POS_API_KEY = process.env.POS_API_KEY!;
// Dalal Chat (the agent in the admin panel). Server-side only.
export const GEMINI_API_KEY = (process.env.GEMINI_API_KEY ?? "").trim();
export const GEMINI_MODEL = (process.env.GEMINI_MODEL ?? "").trim() || "gemini-3.8-flash";
/** Our own Soft Coder gateway: a tunnel to the office Mac, so Soft AI answers only while that is on. */
export const SOFT_AI_BASE_URL = "https://vugijugi.softs.ai/v1";
