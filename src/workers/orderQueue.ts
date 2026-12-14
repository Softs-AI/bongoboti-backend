import { Queue } from "bullmq";
import { bullRedisConnection } from "./redisConnection";

export const orderQueue = new Queue("order-processing", {
  connection: bullRedisConnection,
  defaultJobOptions: {
    removeOnComplete: 100,
    removeOnFail: false,
  },
});
