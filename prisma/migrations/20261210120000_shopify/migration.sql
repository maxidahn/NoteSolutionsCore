-- CreateEnum
CREATE TYPE "BillingSource" AS ENUM ('HQ', 'SHOPIFY');

-- CreateEnum
CREATE TYPE "ShopifyEventStatus" AS ENUM ('RECIBIDO', 'PROCESADO', 'IGNORADO', 'ERROR');

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "shopifyCustomerId" TEXT;

-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN     "billingSource" "BillingSource" NOT NULL DEFAULT 'HQ';

-- CreateTable
CREATE TABLE "ShopifySku" (
    "id" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "productCode" "ProductCode" NOT NULL,
    "plan" TEXT NOT NULL,
    "months" INTEGER NOT NULL,
    "maxProperties" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopifySku_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopifyEvent" (
    "id" TEXT NOT NULL,
    "webhookId" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "shopDomain" TEXT NOT NULL,
    "orderId" TEXT,
    "orderName" TEXT,
    "status" "ShopifyEventStatus" NOT NULL DEFAULT 'RECIBIDO',
    "result" TEXT,
    "error" TEXT,
    "summary" JSONB,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "ShopifyEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopifyOrderLine" (
    "id" TEXT NOT NULL,
    "lineItemId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderName" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "invoiceId" TEXT,
    "months" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShopifyOrderLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ShopifySku_sku_key" ON "ShopifySku"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "ShopifyEvent_webhookId_key" ON "ShopifyEvent"("webhookId");

-- CreateIndex
CREATE INDEX "ShopifyEvent_receivedAt_idx" ON "ShopifyEvent"("receivedAt");

-- CreateIndex
CREATE INDEX "ShopifyEvent_status_receivedAt_idx" ON "ShopifyEvent"("status", "receivedAt");

-- CreateIndex
CREATE INDEX "ShopifyEvent_orderId_idx" ON "ShopifyEvent"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "ShopifyOrderLine_lineItemId_key" ON "ShopifyOrderLine"("lineItemId");

-- CreateIndex
CREATE INDEX "ShopifyOrderLine_orderId_idx" ON "ShopifyOrderLine"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_shopifyCustomerId_key" ON "Customer"("shopifyCustomerId");

-- AddForeignKey
ALTER TABLE "ShopifyOrderLine" ADD CONSTRAINT "ShopifyOrderLine_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

