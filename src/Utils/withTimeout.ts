/** ioredis and BullMQ wait forever for a server that is down; callers can't. */
export const withTimeout = <T>(work: Promise<T>, message: string, ms = 2000): Promise<T> => {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
};
