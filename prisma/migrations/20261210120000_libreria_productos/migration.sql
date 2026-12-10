-- Librería de productos: repositorio (1 a 1) y precio de lista mensual por país.

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "description" TEXT,
ADD COLUMN     "repoBranch" TEXT NOT NULL DEFAULT 'main',
ADD COLUMN     "repoUrl" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "ProductPrice" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "country" "Country" NOT NULL,
    "currency" "Currency" NOT NULL,
    "monthlyAmount" DECIMAL(12,2) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductPrice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProductPrice_productId_country_key" ON "ProductPrice"("productId", "country");

-- CreateIndex
CREATE UNIQUE INDEX "Product_repoUrl_key" ON "Product"("repoUrl");

-- AddForeignKey
ALTER TABLE "ProductPrice" ADD CONSTRAINT "ProductPrice_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Datos iniciales en bases que ya tienen los productos (las nuevas los toman de PRODUCT_DEFAULTS).
-- Los precios no se cargan: los carga el dueño desde Productos.
UPDATE "Product" SET "repoUrl" = 'https://github.com/maxidahn/al-dia',
  "description" = COALESCE("description", 'Gestión de alquileres para inmobiliarias. Una instalación compartida para todos los clientes.')
  WHERE "code" = 'ALDIA' AND "repoUrl" IS NULL;
UPDATE "Product" SET "repoUrl" = 'https://github.com/maxidahn/Payroll-base',
  "description" = COALESCE("description", 'Nómina y recursos humanos. Una instalación por cliente.')
  WHERE "code" = 'PAYROLL' AND "repoUrl" IS NULL;
