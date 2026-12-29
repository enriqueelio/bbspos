import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

export * from "@prisma/client";
export * from "./daily-report";
export * from "./menu-day";
export * from "./lunch-holds";
export * from "./cart-ownership";
export * from "./comandas";
export * from "./idempotency";
export * from "./telegram-alert";
export * from "./day";
export * from "./printer";
export * from "./loyalty";
