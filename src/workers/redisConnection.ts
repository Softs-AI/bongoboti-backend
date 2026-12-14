import { REDIS_ACCESS_KEY } from "../Config";

const buildRedisConnectionOptions = () => {
  console.log("redis connection call");

  if (!REDIS_ACCESS_KEY) {
    throw new Error("REDIS_ACCESS_KEY is missing");
  }

  const redisUrl = new URL(REDIS_ACCESS_KEY);
  const database = redisUrl.pathname?.replace("/", "");

  return {
    host: redisUrl.hostname,
    port: Number(redisUrl.port || 6379),
    username: redisUrl.username
      ? decodeURIComponent(redisUrl.username)
      : undefined,
    password: redisUrl.password
      ? decodeURIComponent(redisUrl.password)
      : undefined,
    db: database ? Number(database) : undefined,
    tls: redisUrl.protocol === "rediss:" ? {} : undefined,
    maxRetriesPerRequest: null as null,
    enableReadyCheck: true,
  };
};

export const bullRedisConnection = buildRedisConnectionOptions();
