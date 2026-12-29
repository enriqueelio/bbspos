-- Reversión auditable de excedentes automáticos al reabrir un cierre:
-- cada movimiento de reversión guarda referencia única a su movimiento original.
ALTER TABLE "CashMovement" ADD COLUMN "reversalOfId" TEXT;

CREATE UNIQUE INDEX "CashMovement_reversalOfId_key" ON "CashMovement"("reversalOfId");
