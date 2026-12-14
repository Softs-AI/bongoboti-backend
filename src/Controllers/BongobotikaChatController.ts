import crypto from "crypto";
import { RequestHandler } from "express";
import mongoose from "mongoose";
import { BongobotikaChatSession, BongobotikaChatTurn } from "../Models/BongobotikaChatModel";
import { verifyToken } from "../Utils/JWT";
import { detectDevice } from "../Utils/VisitorContext";

/*
|------------------------------------------------------------------------------
| POST /v1/bongobotika/chat-turns
|------------------------------------------------------------------------------
| Records one Bongobotika exchange. Called by the storefront's Next server — the
| `/api/assistant` route — after a reply has finished, not by browsers: it is
| the only party that holds the real reply, the products shown and the
| searches run, so it is the only one allowed to write. It proves that with the
| shared server key in `x-bongoboti-ssr-key` (GUARD_KEY_SSR_WEB on both sides).
| Without the key configured here, every write is refused rather than left open.
*/

export const SERVER_KEY_HEADER = "x-bongoboti-ssr-key";

const LIMITS = {
  id: 100,
  message: 4000,
  reply: 8000,
  url: 500,
  userAgent: 300,
  products: 12,
  toolCalls: 20,
};

export const isServerRequest = (provided: unknown) => {
  const expected = process.env.GUARD_KEY_SSR_WEB;
  if (!expected || typeof provided !== "string") return false;

  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

const num = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
};

/** Bangla script, Latin script, or both — Banglish counts as "mixed" only
 * when it actually contains Bangla characters, otherwise it reads as "en". */
const detectLanguage = (message: string) => {
  const hasBangla = /[ঀ-৿]/.test(message);
  const hasLatin = /[A-Za-z]/.test(message);
  if (hasBangla && hasLatin) return "mixed";
  if (hasBangla) return "bn";
  if (hasLatin) return "en";
  return "";
};

/** A signed-in customer's id, read from their own token. Never trusted from
 * the request body; an invalid or expired token just means a guest chat. */
const userIdFromToken = async (token: unknown) => {
  if (typeof token !== "string" || !token) return undefined;
  try {
    const payload = await verifyToken(token);
    return mongoose.Types.ObjectId.isValid(payload?._id)
      ? payload._id
      : undefined;
  } catch {
    return undefined;
  }
};

const toProduct = (product: any) => ({
  productId: mongoose.Types.ObjectId.isValid(product?._id)
    ? product._id
    : undefined,
  code: text(product?.id, LIMITS.id),
  slug: text(product?.slug, 200),
  name: text(product?.name, 300),
  brand: text(product?.brand, 100),
  productCategory: text(product?.productCategory, 100),
  price: num(product?.price),
  discountPrice: num(product?.discountPrice),
  isAvailable:
    typeof product?.isAvailable === "boolean" ? product.isAvailable : undefined,
});

const toToolCall = (call: any) => ({
  name: text(call?.name, 50),
  query: text(call?.query, 200),
  slug: text(call?.slug, 200),
  isError: Boolean(call?.isError),
});

const STATUSES = ["completed", "refused", "error", "aborted"];

/**
 * Stores one Bongobotika exchange and updates its session. Used by the HTTP
 * endpoint below and directly by the assistant itself.
 */
export const saveBongobotikaChatTurn = async (
  body: any,
): Promise<{ status: number; payload: Record<string, unknown> }> => {
    const sessionId = text(body.sessionId, LIMITS.id);
    const turnIndex = Number(body.turnIndex);
    const userMessage = text(body.userMessage, LIMITS.message);

    if (!sessionId || !Number.isInteger(turnIndex) || turnIndex < 0) {
      return { status: 400, payload: { success: false, message: "sessionId and turnIndex required" } };
    }
    if (!userMessage) {
      return { status: 400, payload: { success: false, message: "userMessage required" } };
    }

    const status = STATUSES.includes(body.status) ? body.status : "completed";
    const products = (Array.isArray(body.products) ? body.products : [])
      .slice(0, LIMITS.products)
      .map(toProduct);
    const toolCalls = (Array.isArray(body.toolCalls) ? body.toolCalls : [])
      .slice(0, LIMITS.toolCalls)
      .map(toToolCall);
    const pageUrl = text(body.pageUrl, LIMITS.url);
    const userAgent = text(body.userAgent, LIMITS.userAgent);
    const isFailure = status === "error";

    try {
      await BongobotikaChatTurn.create({
        sessionId,
        turnIndex,
        userMessage,
        assistantMessage: text(body.assistantMessage, LIMITS.reply),
        products,
        toolCalls,
        status,
        errorMessage: text(body.errorMessage, 500),
        model: text(body.model, 50),
        latencyMs: Math.max(0, Math.round(num(body.latencyMs) ?? 0)),
        pageUrl,
      });
    } catch (error: any) {
      // Same session and turn already stored — a retried log. Counting it
      // again would inflate the session, so it is acknowledged and dropped.
      if (error?.code === 11000) {
        return { status: 200, payload: { success: true, duplicate: true } };
      }
      throw error;
    }

    const userId = await userIdFromToken(body.accessToken);
    const now = new Date();

    await BongobotikaChatSession.updateOne(
      { sessionId },
      {
        $setOnInsert: {
          sessionId,
          // The earliest message we have — turn 0, unless logging began
          // partway through the conversation.
          firstMessage: userMessage.slice(0, 300),
          language: detectLanguage(userMessage),
          landingPage: pageUrl,
          device: detectDevice(userAgent),
          userAgent,
          ip: text(body.ip, 64),
          startedAt: now,
        },
        $set: {
          lastMessage: userMessage.slice(0, 300),
          lastPage: pageUrl,
          lastMessageAt: now,
          ...(text(body.visitorId, LIMITS.id)
            ? { visitorId: text(body.visitorId, LIMITS.id) }
            : {}),
          // A guest who signs in mid-conversation is attributed from then on.
          ...(userId ? { userId } : {}),
        },
        $inc: {
          turnCount: 1,
          productsShownCount: products.length,
          errorCount: isFailure ? 1 : 0,
        },
      },
      { upsert: true },
    );

    return { status: 201, payload: { success: true } };
};

export const logBongobotikaChatTurn: RequestHandler = async (req, res) => {
  if (!isServerRequest(req.headers[SERVER_KEY_HEADER])) {
    return res.status(401).json({ success: false, message: "Unauthorized" });
  }

  try {
    const { status, payload } = await saveBongobotikaChatTurn(req.body ?? {});
    return res.status(status).json(payload);
  } catch (error: any) {
    console.log("Bongobotika chat log failed", error?.message);
    return res
      .status(500)
      .json({ success: false, message: "Failed to record chat turn" });
  }
};
