import { customSocketIo } from "..";
import { buildRealtimeTraffic } from "./RealtimeTraffic";
import { buildSystemHealthSnapshot } from "./SystemHealthSnapshot";

/** Room admin dashboards join to receive live system metrics. */
export const SYSTEM_HEALTH_ROOM = "system-health";

const HEALTH_INTERVAL_MS = 2000;
const VISITOR_INTERVAL_MS = 10000;

let healthTimer: NodeJS.Timeout | undefined;
let visitorTimer: NodeJS.Timeout | undefined;

const roomSize = () =>
  customSocketIo?.sockets?.adapter?.rooms?.get(SYSTEM_HEALTH_ROOM)?.size ?? 0;

/**
 * Pushes metrics to the dashboards watching them. Nothing is computed while
 * the room is empty, so an unwatched server does no extra work.
 */
export const startRealtimeTrafficBroadcast = () => {
  if (healthTimer) return;

  customSocketIo?.on("connection", (socket) => {
    socket.on("system-health:subscribe", async () => {
      socket.join(SYSTEM_HEALTH_ROOM);
      try {
        // Send one immediately so the page paints without waiting a tick.
        socket.emit("systemHealth", await buildSystemHealthSnapshot(120));
        socket.emit("realtimeTraffic", await buildRealtimeTraffic(30));
      } catch (error: any) {
        console.log("system health subscribe failed", error?.message);
      }
    });

    socket.on("system-health:unsubscribe", () => {
      socket.leave(SYSTEM_HEALTH_ROOM);
    });
  });

  healthTimer = setInterval(async () => {
    try {
      if (!roomSize()) return;
      const snapshot = await buildSystemHealthSnapshot(120);
      customSocketIo.to(SYSTEM_HEALTH_ROOM).emit("systemHealth", snapshot);
    } catch (error: any) {
      console.log("system health broadcast failed", error?.message);
    }
  }, HEALTH_INTERVAL_MS);

  visitorTimer = setInterval(async () => {
    try {
      if (!roomSize()) return;
      const snapshot = await buildRealtimeTraffic(30);
      customSocketIo.to(SYSTEM_HEALTH_ROOM).emit("realtimeTraffic", snapshot);
    } catch (error: any) {
      console.log("realtime traffic broadcast failed", error?.message);
    }
  }, VISITOR_INTERVAL_MS);
};

export const stopRealtimeTrafficBroadcast = () => {
  if (healthTimer) clearInterval(healthTimer);
  if (visitorTimer) clearInterval(visitorTimer);
  healthTimer = undefined;
  visitorTimer = undefined;
};
