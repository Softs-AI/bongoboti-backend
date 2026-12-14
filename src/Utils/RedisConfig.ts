import { Redis } from "ioredis";
import { REDIS_ACCESS_KEY } from "../Config";

export const RedisClient = new Redis(REDIS_ACCESS_KEY);
