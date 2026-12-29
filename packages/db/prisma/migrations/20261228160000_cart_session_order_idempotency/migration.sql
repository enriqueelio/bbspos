-- Identidad de carrito por usuario e idempotencia de pedidos/rondas del mesero.
CREATE TABLE "CartSession" (
    "cartId" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE INDEX "CartSession_userId_idx" ON "CartSession"("userId");

CREATE TABLE "OrderIdempotency" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scope" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "responseJson" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "OrderIdempotency_scope_userId_key_key" ON "OrderIdempotency"("scope", "userId", "key");
CREATE INDEX "OrderIdempotency_userId_idx" ON "OrderIdempotency"("userId");
