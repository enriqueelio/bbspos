import { createHash } from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./index";

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
const MAX_ATTEMPTS = 5;

export class IdempotencyConflictError extends Error {
  constructor(message = "La solicitud ya fue procesada con datos distintos.") {
    super(message);
    this.name = "IdempotencyConflictError";
  }
}

export function normalizeIdempotencyKey(raw: unknown): string {
  if (typeof raw !== "string" || !IDEMPOTENCY_KEY_PATTERN.test(raw.trim())) {
    throw new IdempotencyConflictError(
      "No se pudo confirmar la solicitud. Recarga la página e intenta de nuevo.",
    );
  }
  return raw.trim();
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const pairs = keys.map(
    (key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`,
  );
  return `{${pairs.join(",")}}`;
}

export function hashRequest(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

export async function replayIdempotent<T>(
  scope: string,
  userId: string,
  key: string,
  requestHash: string,
): Promise<T | null> {
  const row = await prisma.orderIdempotency.findUnique({
    where: { scope_userId_key: { scope, userId, key } },
  });
  if (!row) return null;
  if (row.requestHash !== requestHash) {
    throw new IdempotencyConflictError();
  }
  try {
    return JSON.parse(row.responseJson) as T;
  } catch {
    throw new IdempotencyConflictError(
      "La solicitud previa quedó incompleta. Revisa Pedidos antes de reintentar.",
    );
  }
}

function errorCode(error: unknown): string | null {
  if (error instanceof Prisma.PrismaClientKnownRequestError) return error.code;
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : null;
  }
  return null;
}

function isUniqueError(error: unknown): boolean {
  return errorCode(error) === "P2002";
}

function isRetryable(error: unknown): boolean {
  const code = errorCode(error);
  if (code === "P2034" || code === "P1008" || code === "P2028") return true;
  const message = error instanceof Error ? error.message : String(error);
  return /database is locked|SQLITE_BUSY|timed out/i.test(message);
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runIdempotent<T>(input: {
  scope: string;
  userId: string;
  key: string;
  requestHash: string;
  execute: (tx: Prisma.TransactionClient) => Promise<T>;
}): Promise<{ replay: boolean; response: T }> {
  const { scope, userId, requestHash, execute } = input;
  const key = normalizeIdempotencyKey(input.key);

  const existing = await replayIdempotent<T>(
    scope,
    userId,
    key,
    requestHash,
  );
  if (existing !== null) return { replay: true, response: existing };

  let lastError: unknown = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await prisma.$transaction(
        async (tx) => {
          await tx.orderIdempotency.create({
            data: {
              scope,
              key,
              userId,
              requestHash,
              responseJson: "{}",
            },
          });
          const result = await execute(tx);
          await tx.orderIdempotency.update({
            where: { scope_userId_key: { scope, userId, key } },
            data: { responseJson: JSON.stringify(result) },
          });
          return result;
        },
        { maxWait: 10_000, timeout: 20_000 },
      );
      return { replay: false, response };
    } catch (error) {
      lastError = error;
      if (isUniqueError(error)) {
        const replay = await replayIdempotent<T>(
          scope,
          userId,
          key,
          requestHash,
        );
        if (replay !== null) return { replay: true, response: replay };
      }
      if (isRetryable(error) && attempt < MAX_ATTEMPTS - 1) {
        await delay(50 * (attempt + 1) + Math.floor(Math.random() * 40));
        continue;
      }
      if (isUniqueError(error) && attempt < MAX_ATTEMPTS - 1) {
        await delay(30 * (attempt + 1));
        continue;
      }
      throw error;
    }
  }
  throw lastError ?? new Error("No se pudo completar la solicitud.");
}

export async function updateIdempotentResponse<T>(
  scope: string,
  userId: string,
  key: string,
  response: T,
): Promise<void> {
  await prisma.orderIdempotency.updateMany({
    where: { scope, userId, key: normalizeIdempotencyKey(key) },
    data: { responseJson: JSON.stringify(response) },
  });
}
