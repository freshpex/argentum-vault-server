// src/config/database.ts
import { PrismaClient } from "@prisma/client";
import { logger } from "@utils/logger";

const prismaClientSingleton = () => {
  return new PrismaClient({
    log: [
      { emit: "event", level: "query" },
      { emit: "event", level: "error" },
      { emit: "event", level: "warn" },
    ],
  });
};

declare global {
  var prisma: undefined | ReturnType<typeof prismaClientSingleton>;
}

const prisma = globalThis.prisma ?? prismaClientSingleton();

if (process.env.NODE_ENV !== "production") globalThis.prisma = prisma;

// Event logging
prisma.$on("query" as never, (e: any) => {
  logger.debug({
    query: e.query,
    duration: `${e.duration}ms`,
    timestamp: e.timestamp,
  });
});

prisma.$on("error" as never, (e: any) => {
  logger.error({
    message: e.message,
    timestamp: e.timestamp,
  });
});

export default prisma;
