-- Cantidad de porciones del extra en la línea del pedido.
-- Los pedidos existentes no traen cantidad: equivalen a una porción.
ALTER TABLE "OrderItemTopping" ADD COLUMN "qty" INTEGER NOT NULL DEFAULT 1;
