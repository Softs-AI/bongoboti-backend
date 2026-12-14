import { NextFunction, Request, Response } from "express";

interface RequestSample {
  /** Epoch ms when the response finished. */
  time: number;
  /** Duration in ms. */
  duration: number;
  status: number;
  route: string;
}

/** Longest window the UI can ask for; samples older than this are dropped. */
const MAX_WINDOW_MS = 10 * 60 * 1000;
const MAX_SAMPLES = 20000;

let samples: RequestSample[] = [];

let inFlight = 0;
let peakInFlight = 0;
let totalRequests = 0;
let totalServerErrors = 0;
let totalDuration = 0;
const startedAt = Date.now();

const prune = (now: number) => {
  const cutoff = now - MAX_WINDOW_MS;
  let index = 0;
  while (index < samples.length && samples[index].time < cutoff) index += 1;
  if (index) samples = samples.slice(index);
  if (samples.length > MAX_SAMPLES) samples = samples.slice(-MAX_SAMPLES);
};

/**
 * Express route template for the request, e.g. "/v1/products/single/:slug".
 * Falls back to the raw path so unmatched (404) requests still group sanely.
 */
const routeTemplate = (req: Request) => {
  const base = req.baseUrl ?? "";
  const path = (req.route as any)?.path;
  if (!path) return req.path || req.originalUrl?.split("?")[0] || "/";
  const suffix = path === "/" ? "" : path;
  return `${base}${suffix}` || "/";
};

const percentile = (sorted: number[], fraction: number) => {
  if (!sorted.length) return 0;
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(fraction * sorted.length) - 1)
  );
  return Math.round(sorted[index]);
};

export const requestMetricsMiddleware = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const start = Date.now();
  inFlight += 1;
  if (inFlight > peakInFlight) peakInFlight = inFlight;

  res.on("finish", () => {
    const now = Date.now();
    const duration = now - start;

    inFlight = Math.max(0, inFlight - 1);
    totalRequests += 1;
    totalDuration += duration;
    if (res.statusCode >= 500) totalServerErrors += 1;

    samples.push({
      time: now,
      duration,
      status: res.statusCode,
      route: `${req.method} ${routeTemplate(req)}`,
    });
    prune(now);
  });

  res.on("close", () => {
    // Aborted connections never fire "finish"; keep the gauge honest.
    if (!res.writableEnded) inFlight = Math.max(0, inFlight - 1);
  });

  next();
};

/** Per-second buckets so the chart can draw requests against errors. */
const buildTimeline = (windowSamples: RequestSample[], windowSeconds: number) => {
  const nowSecond = Math.floor(Date.now() / 1000);
  const requests = new Map<number, number>();
  const errors = new Map<number, number>();

  for (const sample of windowSamples) {
    const second = Math.floor(sample.time / 1000);
    requests.set(second, (requests.get(second) ?? 0) + 1);
    if (sample.status >= 400) errors.set(second, (errors.get(second) ?? 0) + 1);
  }

  const timeline = [];
  for (let offset = windowSeconds - 1; offset >= 0; offset -= 1) {
    const second = nowSecond - offset;
    timeline.push({
      time: new Date(second * 1000).toISOString(),
      requests: requests.get(second) ?? 0,
      errors: errors.get(second) ?? 0,
    });
  }
  return timeline;
};

export const getTrafficSnapshot = (windowSeconds = 120) => {
  const now = Date.now();
  prune(now);

  const boundedWindow = Math.min(Math.max(windowSeconds, 30), 600);
  const windowStart = now - boundedWindow * 1000;
  const windowSamples = samples.filter((sample) => sample.time >= windowStart);

  const durations = windowSamples
    .map((sample) => sample.duration)
    .sort((a, b) => a - b);

  const statusMix = { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0 };
  const endpoints = new Map<
    string,
    { count: number; totalDuration: number; errors: number }
  >();

  for (const sample of windowSamples) {
    const bucket =
      sample.status >= 500
        ? "5xx"
        : sample.status >= 400
          ? "4xx"
          : sample.status >= 300
            ? "3xx"
            : "2xx";
    statusMix[bucket as keyof typeof statusMix] += 1;

    const entry = endpoints.get(sample.route) ?? {
      count: 0,
      totalDuration: 0,
      errors: 0,
    };
    entry.count += 1;
    entry.totalDuration += sample.duration;
    if (sample.status >= 400) entry.errors += 1;
    endpoints.set(sample.route, entry);
  }

  const errorCount = statusMix["4xx"] + statusMix["5xx"];
  const total = windowSamples.length;
  const elapsedSeconds = Math.max(
    Math.min(boundedWindow, (now - startedAt) / 1000),
    1
  );

  return {
    windowSeconds: boundedWindow,
    throughputPerMinute: Math.round((total / elapsedSeconds) * 60),
    throughputPerSecond: Number((total / elapsedSeconds).toFixed(2)),
    inFlight,
    peakInFlight,
    errorRate: total ? Number(((errorCount / total) * 100).toFixed(2)) : 0,
    serverErrorRate: total
      ? Number(((statusMix["5xx"] / total) * 100).toFixed(2))
      : 0,
    latency: {
      p50: percentile(durations, 0.5),
      p95: percentile(durations, 0.95),
      p99: percentile(durations, 0.99),
      average: total
        ? Math.round(
            windowSamples.reduce((sum, sample) => sum + sample.duration, 0) /
              total
          )
        : 0,
    },
    sinceRestart: {
      requests: totalRequests,
      serverErrors: totalServerErrors,
      averageResponseTime: totalRequests
        ? Math.round(totalDuration / totalRequests)
        : 0,
      startedAt: new Date(startedAt).toISOString(),
    },
    statusMix,
    timeline: buildTimeline(windowSamples, boundedWindow),
    endpoints: Array.from(endpoints.entries())
      .map(([route, value]) => ({
        route,
        count: value.count,
        errors: value.errors,
        averageDuration: Math.round(value.totalDuration / value.count),
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12),
    sampleSize: total,
  };
};

/** Kept for the older health payload shape. */
export const getRequestMetrics = () => {
  const snapshot = getTrafficSnapshot(300);
  return {
    averageResponseTime: snapshot.latency.average,
    errorRate: snapshot.serverErrorRate,
    requestsPerMinute: snapshot.throughputPerMinute,
    sampleSize: snapshot.sampleSize,
  };
};
