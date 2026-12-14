import { customSocketIo } from "..";
import {
  readMongoHealth,
  readProcessHealth,
  readQueueHealth,
  readRedisHealth,
  readSocketHealth,
  worstState,
} from "./ProcessHealth";
import { getTrafficSnapshot } from "./RequestMetrics";

/**
 * One payload for the whole System Health page: component cards plus the
 * live request-traffic figures. Shared by the REST endpoint and the socket
 * broadcast so both always agree.
 */
export const buildSystemHealthSnapshot = async (windowSeconds = 120) => {
  const [mongo, redis, queue] = await Promise.all([
    readMongoHealth(),
    readRedisHealth(),
    readQueueHealth(),
  ]);

  const api = readProcessHealth();
  const socket = readSocketHealth(
    customSocketIo?.engine?.clientsCount ?? 0,
    Boolean(customSocketIo)
  );
  const traffic = getTrafficSnapshot(windowSeconds);

  const components = [api, mongo, redis, queue, socket];

  return {
    status: worstState(components.map((component) => component.state)),
    environment: process.env.NODE_ENV ?? "development",
    version: process.env.npm_package_version ?? "1.0.0",
    components,
    api,
    mongo,
    redis,
    queue,
    socket,
    traffic,
    checkedAt: new Date().toISOString(),
  };
};
