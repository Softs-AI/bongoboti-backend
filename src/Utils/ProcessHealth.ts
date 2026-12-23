import mongoose from "mongoose";
import os from "os";

export type ComponentState = "operational" | "degraded" | "down" | "unknown";

const MB = 1024 * 1024;

/* ------------------------------ event loop ------------------------------ */

let eventLoopLag = 0;

/** Measures how late a 500ms timer fires; that delay is event loop lag. */
export const startEventLoopMonitor = () => {
  const interval = 500;
  let expected = Date.now() + interval;

  setInterval(() => {
    const now = Date.now();
    eventLoopLag = Math.max(0, now - expected);
    expected = now + interval;
  }, interval).unref();
};

/* -------------------------------- process ------------------------------- */

export const readProcessHealth = () => {
  const memory = process.memoryUsage();
  const heapUsed = memory.heapUsed / MB;
  const heapTotal = memory.heapTotal / MB;
  const heapPercent = heapTotal ? (heapUsed / heapTotal) * 100 : 0;
  const cores = os.cpus()?.length || 1;
  const load = os.loadavg()[0];

  const state: ComponentState =
    heapPercent >= 90 || eventLoopLag > 500
      ? "degraded"
      : heapPercent >= 97 || eventLoopLag > 2000
        ? "down"
        : "operational";

  return {
    key: "api",
    name: "API process",
    state,
    note:
      heapPercent >= 90
        ? `Heap is nearly full (${heapPercent.toFixed(0)}%)`
        : eventLoopLag > 500
          ? `Event loop lag is ${Math.round(eventLoopLag)} ms`
          : "Running normally",
    heapUsed: Number(heapUsed.toFixed(1)),
    heapTotal: Number(heapTotal.toFixed(2)),
    heapPercent: Number(heapPercent.toFixed(0)),
    rss: Number((memory.rss / MB).toFixed(1)),
    eventLoopLag: Math.round(eventLoopLag),
    load: Number(load.toFixed(2)),
    cores,
    uptime: Math.round(process.uptime()),
    nodeVersion: process.version,
    pid: process.pid,
  };
};

/* -------------------------------- mongodb ------------------------------- */

export const readMongoHealth = async () => {
  const base = {
    key: "mongo",
    name: "MongoDB",
    state: "unknown" as ComponentState,
    note: "Not connected",
    host: "",
    database: "",
    version: "",
    connectionsInUse: 0,
    connectionsAvailable: 0,
    responseTime: 0,
  };

  if (mongoose.connection.readyState !== 1) {
    return { ...base, state: "down" as ComponentState };
  }

  const startedAt = Date.now();
  try {
    const admin = mongoose.connection.db.admin();
    await admin.ping();
    const responseTime = Date.now() - startedAt;

    let version = "";
    let connectionsInUse = 0;
    let connectionsAvailable = 0;
    try {
      // Not every hosted tier grants serverStatus; the ping above still stands.
      const status: any = await admin.serverStatus();
      version = status?.version ?? "";
      connectionsInUse = status?.connections?.current ?? 0;
      connectionsAvailable = status?.connections?.available ?? 0;
    } catch {
      // ignored on purpose
    }

    return {
      ...base,
      state: (responseTime > 500 ? "degraded" : "operational") as ComponentState,
      note:
        responseTime > 500
          ? `Responding slowly (${responseTime} ms)`
          : "Connected and responding",
      host: mongoose.connection.host ?? "",
      database: mongoose.connection.name ?? "",
      version,
      connectionsInUse,
      connectionsAvailable,
      responseTime,
    };
  } catch (error: any) {
    return {
      ...base,
      state: "down" as ComponentState,
      note: error?.message ?? "Ping failed",
    };
  }
};

/* --------------------------------- redis -------------------------------- */

/** ioredis and BullMQ wait forever for a server that is down; the page can't. */
const PROBE_TIMEOUT_MS = 2000;

const withTimeout = <T>(work: Promise<T>, message: string): Promise<T> => {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), PROBE_TIMEOUT_MS);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
};

export const readRedisHealth = async () => {
  const base = {
    key: "redis",
    name: "Redis cache",
    state: "unknown" as ComponentState,
    note: "Not configured",
    responseTime: 0,
    memoryUsed: "",
    peakMemory: "",
  };

  try {
    // Required lazily so a missing REDIS_ACCESS_KEY cannot break boot.
    const { RedisClient } = require("./RedisConfig");
    if (!RedisClient) return base;

    const startedAt = Date.now();
    await withTimeout(RedisClient.ping(), "Redis is not reachable");
    const responseTime = Date.now() - startedAt;

    let memoryUsed = "";
    let peakMemory = "";
    try {
      const info: string = await withTimeout(
        RedisClient.info("memory"),
        "Redis is not reachable"
      );
      memoryUsed = /used_memory_human:(.*)/.exec(info)?.[1]?.trim() ?? "";
      peakMemory = /used_memory_peak_human:(.*)/.exec(info)?.[1]?.trim() ?? "";
    } catch {
      // ignored on purpose
    }

    return {
      ...base,
      state: (responseTime > 300 ? "degraded" : "operational") as ComponentState,
      note:
        responseTime > 300
          ? `Responding slowly (${responseTime} ms)`
          : "Connected and responding",
      responseTime,
      memoryUsed,
      peakMemory,
    };
  } catch (error: any) {
    return {
      ...base,
      state: "down" as ComponentState,
      note: error?.message ?? "Connection failed",
    };
  }
};

/* --------------------------------- queue -------------------------------- */

export const readQueueHealth = async () => {
  const base = {
    key: "queue",
    name: "Order queue",
    state: "unknown" as ComponentState,
    note: "Queue not available",
    waiting: 0,
    active: 0,
    failed: 0,
    delayed: 0,
    completed: 0,
  };

  try {
    const { orderQueue } = require("../workers/orderQueue");
    if (!orderQueue) return base;

    const counts = await withTimeout<Record<string, number>>(
      orderQueue.getJobCounts(
        "waiting",
        "active",
        "failed",
        "delayed",
        "completed"
      ),
      "Queue is not reachable, check Redis"
    );

    const failed = counts.failed ?? 0;
    const waiting = counts.waiting ?? 0;

    return {
      ...base,
      state: (failed > 0 || waiting > 50
        ? "degraded"
        : "operational") as ComponentState,
      note:
        failed > 0
          ? `${failed} failed job${failed === 1 ? "" : "s"}`
          : waiting > 50
            ? `${waiting} jobs waiting`
            : "Processing normally",
      waiting,
      active: counts.active ?? 0,
      failed,
      delayed: counts.delayed ?? 0,
      completed: counts.completed ?? 0,
    };
  } catch (error: any) {
    return {
      ...base,
      state: "down" as ComponentState,
      note: error?.message ?? "Queue unreachable",
    };
  }
};

/* -------------------------------- socket -------------------------------- */

export const readSocketHealth = (clients: number, online: boolean) => ({
  key: "socket",
  name: "Realtime (Socket.IO)",
  state: (online ? "operational" : "down") as ComponentState,
  note: `${clients} client${clients === 1 ? "" : "s"} connected`,
  clients,
});

export const worstState = (states: ComponentState[]): ComponentState => {
  if (states.includes("down")) return "down";
  if (states.includes("degraded")) return "degraded";
  if (states.every((state) => state === "unknown")) return "unknown";
  return "operational";
};
