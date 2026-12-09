-- Fecha en que se borraron los datos del cliente en el producto (después de la baja, con aprobación)
ALTER TABLE "Subscription" ADD COLUMN "dataDeletedAt" TIMESTAMP(3);
