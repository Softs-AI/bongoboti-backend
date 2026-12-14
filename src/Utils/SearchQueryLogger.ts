import { Request } from "express";
import mongoose from "mongoose";
import SearchQuery from "../Models/SearchQueryModel";
import { detectDevice, detectSource, getClientIp } from "./VisitorContext";

type MatchType = "exact" | "suggestion" | "none";

/** Lowercased, whitespace-collapsed form used to group identical searches. */
export const normalizeSearchQuery = (query: string) =>
  query.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Records a storefront search. Fire-and-forget on purpose: a logging failure
 * must never break or slow down the search response, so callers do not await
 * it and every error is swallowed here.
 */
export const logSearchQuery = (
  req: Request,
  {
    query,
    resultCount,
    matchType,
  }: { query: string; resultCount: number; matchType: MatchType },
) => {
  const rawQuery = String(query ?? "").trim();
  const normalizedQuery = normalizeSearchQuery(rawQuery);
  if (!normalizedQuery) return;

  const userAgent = String(req.headers["user-agent"] ?? "");
  const referrer =
    (req.headers.referer as string) ?? (req.headers.referrer as string) ?? "";
  const sessionId =
    (req.query?.sessionId as string) ??
    (req.headers["x-session-id"] as string) ??
    "";
  const userId = (req.query?.userId as string) ?? "";

  SearchQuery.create({
    query: rawQuery.slice(0, 200),
    normalizedQuery: normalizedQuery.slice(0, 200),
    resultCount,
    hasResults: resultCount > 0,
    matchType,
    sessionId: String(sessionId).slice(0, 100),
    userId: mongoose.Types.ObjectId.isValid(userId) ? userId : undefined,
    device: detectDevice(userAgent),
    source: detectSource(referrer, req.headers.host),
    userAgent: userAgent.slice(0, 300),
    ip: getClientIp(req),
  }).catch((error: any) =>
    console.log("search query log failed", error?.message),
  );
};
