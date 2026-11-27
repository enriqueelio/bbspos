-- Reapertura del cierre de caja: permite reabrir el cierre del día y volver a
-- cerrarlo (creando un nuevo registro acumulado). La reapertura queda auditada.
ALTER TABLE "CashClose" ADD COLUMN "reopenedAt" DATETIME;
ALTER TABLE "CashClose" ADD COLUMN "reopenedById" TEXT;
ALTER TABLE "CashClose" ADD COLUMN "reopenedByName" TEXT;
ALTER TABLE "CashClose" ADD COLUMN "reopenReason" TEXT;

-- CreateIndex
CREATE INDEX "CashClose_date_userId_idx" ON "CashClose"("date", "userId");
